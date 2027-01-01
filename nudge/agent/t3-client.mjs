const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]'])
const VERSIONS = new Set(['2025-03-26', '2025-06-18', '2025-11-25'])
const MAX_RESPONSE_BYTES = 4 * 1024 * 1024

export class T3ClientError extends Error {
  constructor(code, message) {
    super(message)
    this.name = 'T3ClientError'
    this.code = code
  }
}

function endpointUrl(input) {
  const url = URL.parse(input)
  if (!url || !['http:', 'https:'].includes(url.protocol) || !LOOPBACK.has(url.hostname) ||
    url.username || url.password || url.pathname !== '/mcp' || url.search || url.hash) {
    throw new TypeError('Expected a loopback MCP endpoint')
  }
  return url.href
}

async function readReply(response, id) {
  const reader = response.body?.getReader()
  if (!reader) throw new T3ClientError('protocol', 'T3 returned an empty reply')
  const sse = response.headers.get('content-type')?.includes('text/event-stream')
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let buffer = ''
  let bytes = 0
  try {
    for (;;) {
      const { value, done } = await reader.read()
      bytes += value?.length ?? 0
      if (bytes > MAX_RESPONSE_BYTES) throw new T3ClientError('protocol', 'T3 reply exceeded its size limit')
      buffer += decoder.decode(value, { stream: !done })
      if (sse) {
        for (;;) {
          const boundary = /\r?\n\r?\n/.exec(buffer)
          if (!boundary) break
          const data = buffer.slice(0, boundary.index).split(/\r?\n/)
            .filter(line => line.startsWith('data:')).map(line => line.slice(5).replace(/^ /, '')).join('\n')
          buffer = buffer.slice(boundary.index + boundary[0].length)
          if (!data) continue
          const message = JSON.parse(data)
          if (message.id === id) return message
        }
      }
      if (done) return sse ? null : JSON.parse(buffer)
    }
  } catch (error) {
    if (error instanceof T3ClientError) throw error
    throw new T3ClientError('protocol', 'T3 returned an incomplete or invalid reply')
  } finally {
    void reader.cancel().catch(() => {})
  }
}

export function createT3Client({ endpoint, credential, fetchImpl = fetch, timeout = 5000 }) {
  const url = endpointUrl(endpoint)
  if (typeof credential !== 'string' || !credential.trim() || /\s/.test(credential)) throw new TypeError('Expected a T3 credential')
  if (!Number.isInteger(timeout) || timeout <= 0) throw new TypeError('Expected a positive T3 request timeout')
  let rpcId = 0
  let connection = null

  async function request(method, params, session = {}, notify = false) {
    const id = notify ? undefined : ++rpcId
    let response
    try {
      response = await fetchImpl(url, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(timeout),
        headers: {
          Authorization: 'Bearer ' + credential,
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
          ...(session.version ? { 'Mcp-Protocol-Version': session.version } : {}),
          ...(session.id ? { 'Mcp-Session-Id': session.id } : {}),
        },
        body: JSON.stringify({ jsonrpc: '2.0', method, params, ...(notify ? {} : { id }) }),
      })
    } catch {
      throw new T3ClientError('transport', 'T3 MCP transport did not respond')
    }
    if (!response.ok) {
      void response.body?.cancel().catch(() => {})
      if (response.status === 401 || response.status === 403) throw new T3ClientError('authorization', 'T3 authorization is missing or expired')
      if (response.status === 404 && session.id) throw new T3ClientError('session', 'T3 MCP session expired')
      throw new T3ClientError('transport', 'T3 MCP request failed with HTTP ' + response.status)
    }
    if (notify) {
      void response.body?.cancel().catch(() => {})
      return null
    }
    const reply = await readReply(response, id)
    if (reply?.id !== id || reply.jsonrpc !== '2.0') throw new T3ClientError('protocol', 'T3 reply did not match the request')
    if (reply.error || reply.result == null) throw new T3ClientError('protocol', 'T3 rejected the MCP request')
    return { result: reply.result, sessionId: response.headers.get('mcp-session-id') }
  }

  async function initialize() {
    const { result, sessionId } = await request('initialize', {
      protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'Groundworks Nudge', version: '1' },
    })
    if (!VERSIONS.has(result.protocolVersion)) throw new T3ClientError('protocol', 'T3 negotiated an unsupported MCP protocol version')
    const session = { version: result.protocolVersion, id: sessionId }
    await request('notifications/initialized', {}, session, true)
    return session
  }

  return {
    async call(name, args = {}) {
      const pending = connection ??= initialize()
      try {
        const session = await pending
        const { result } = await request('tools/call', { name, arguments: args }, session)
        if (result.isError) throw new T3ClientError('rejected', 'T3 refused the operation')
        if (result.structuredContent && typeof result.structuredContent === 'object') return result.structuredContent
        try {
          const value = JSON.parse(result.content?.[0]?.text)
          if (value && typeof value === 'object') return value
        } catch { /* Report the transport shape without disclosing T3 content. */ }
        throw new T3ClientError('protocol', 'T3 tool returned no structured result')
      } catch (error) {
        // A later poll can reinitialize. A failed send is never retried here.
        if (connection === pending && error.code !== 'rejected') connection = null
        throw error
      }
    },
  }
}
