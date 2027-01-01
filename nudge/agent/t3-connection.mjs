import { spawnSync } from 'node:child_process'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import fsSync from 'node:fs'
import fs from 'node:fs/promises'
import { createServer } from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { createT3Client } from './t3-client.mjs'

const connectionFile = 't3-connection.json'
const sandboxEnabledFile = 't3-sandbox-enabled'
const launchAgentLabel = 'local.groundworks.nudge-sandbox'

async function postJson(origin, route, body, contentType = 'application/json') {
  const response = await fetch(new URL(route, origin), {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(8000),
    headers: { 'Content-Type': contentType },
    body: contentType === 'application/json' ? JSON.stringify(body) : body.toString(),
  })
  if (!response.ok) throw new Error('T3 OAuth returned HTTP ' + response.status)
  return response.json()
}

function localResource(endpoint) {
  // Validate exactly as the production client does before any request.
  createT3Client({ endpoint, credential: 'configuration-check' })
  return new URL(endpoint)
}

export function discoverT3Endpoint({ endpoint, env = process.env, home = os.homedir() } = {}) {
  if (typeof endpoint === 'string' && endpoint.trim()) return endpoint.trim()
  const localPort = Number(env.T3CODE_PORT)
  if (Number.isInteger(localPort) && localPort > 0 && localPort <= 65535) {
    return `http://127.0.0.1:${localPort}/mcp`
  }
  try {
    const runtime = JSON.parse(fsSync.readFileSync(path.join(home, '.t3/userdata/server-runtime.json'), 'utf8'))
    const url = URL.parse(runtime?.origin)
    if (!url || url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || !url.port ||
        url.username || url.password || url.pathname !== '/') return null
    const port = Number(url.port)
    if (!Number.isInteger(port) || port < 1 || port > 65535) return null
    return new URL('/mcp', url).href
  } catch {
    return null
  }
}

export const t3SandboxPlistPath = (home = os.homedir()) =>
  path.join(home, 'Library/LaunchAgents', `${launchAgentLabel}.plist`)

function stableNodeBin(env = process.env) {
  for (const dir of (env.PATH || '').split(path.delimiter).filter(path.isAbsolute)) {
    const candidate = path.join(dir, 'node')
    try {
      if (fsSync.existsSync(candidate) && fsSync.realpathSync(candidate) === fsSync.realpathSync(process.execPath)) {
        return candidate
      }
    } catch { /* unreadable entry */ }
  }
  return process.execPath
}

function canControlLaunchd(home, store, env = process.env) {
  if (process.platform !== 'darwin' || env.NUDGE_NO_LAUNCHCTL || env.NUDGE_STORE) return false
  try {
    const realHome = fsSync.realpathSync(os.userInfo().homedir)
    return fsSync.realpathSync(home) === realHome && path.resolve(store) === path.join(realHome, '.nudge')
  } catch {
    return false
  }
}

const xmlEscape = value => String(value).replace(/[&<>"]/g, ch => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]
))

function renderSandboxPlist({ home, live, entry, nodeBin }) {
  const pathEntries = [...new Set([
    path.join(home, '.local/bin'),
    path.dirname(nodeBin),
    '/opt/homebrew/bin',
    '/usr/local/bin',
    '/usr/bin',
    '/bin',
    '/usr/sbin',
    '/sbin',
  ])].join(':')
  const logFile = path.join(home, '.local/state/groundworks-nudge/sandbox.log')
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>${launchAgentLabel}</string>
<key>ProgramArguments</key><array><string>${xmlEscape(nodeBin)}</string><string>${xmlEscape(entry)}</string></array>
<key>WorkingDirectory</key><string>${xmlEscape(live)}</string>
<key>EnvironmentVariables</key><dict><key>PATH</key><string>${xmlEscape(pathEntries)}</string></dict>
<key>StandardErrorPath</key><string>${xmlEscape(logFile)}</string>
<key>RunAtLoad</key><true/><key>KeepAlive</key><true/><key>ThrottleInterval</key><integer>5</integer><key>Umask</key><integer>63</integer>
</dict></plist>
`
}

export function syncT3SandboxService({
  home = os.homedir(),
  store = path.join(home, '.nudge'),
  live = path.join(home, '.local/share/groundworks-nudge'),
  platform = process.platform,
  nodeBin = stableNodeBin(),
  restart = false,
  runLaunchctl,
} = {}) {
  if (platform !== 'darwin') return { managed: false, active: false }
  const plist = t3SandboxPlistPath(home)
  const entry = path.join(live, 'lib/tailnet/t3-local.mjs')
  const active = fsSync.existsSync(path.join(store, connectionFile)) &&
    fsSync.existsSync(path.join(store, sandboxEnabledFile)) &&
    fsSync.existsSync(entry)
  const allowLaunchctl = canControlLaunchd(home, store)
  const launchctl = allowLaunchctl
    ? (runLaunchctl ?? ((...args) => spawnSync('/bin/launchctl', args, { stdio: 'ignore', timeout: 8000 })))
    : null
  const domain = typeof process.getuid === 'function' ? `gui/${process.getuid()}` : null

  if (!active) {
    if (fsSync.existsSync(plist)) {
      if (launchctl && domain) {
        launchctl('bootout', domain, plist)
        launchctl('bootout', `${domain}/${launchAgentLabel}`)
      }
      fsSync.rmSync(plist, { force: true })
    }
    return { managed: true, active: false, plist }
  }

  fsSync.mkdirSync(path.join(home, '.local/state/groundworks-nudge'), { recursive: true, mode: 0o700 })
  fsSync.mkdirSync(path.dirname(plist), { recursive: true })
  const xml = renderSandboxPlist({ home, live, entry, nodeBin })
  const previous = fsSync.existsSync(plist) ? fsSync.readFileSync(plist, 'utf8') : null
  const changed = previous !== xml
  if (changed) {
    const draft = `${plist}.${randomUUID()}`
    try {
      fsSync.writeFileSync(draft, xml, { mode: 0o644, flag: 'wx' })
      fsSync.renameSync(draft, plist)
    } finally {
      fsSync.rmSync(draft, { force: true })
    }
  }
  if (launchctl && domain) {
    const running = !runLaunchctl &&
      spawnSync('/bin/launchctl', ['print', `${domain}/${launchAgentLabel}`], { stdio: 'ignore', timeout: 4000 }).status === 0
    if (changed || restart || !running) {
      launchctl('bootout', domain, plist)
      launchctl('bootstrap', domain, plist)
      launchctl('kickstart', '-k', `${domain}/${launchAgentLabel}`)
    }
  }
  return { managed: true, active: true, changed, plist }
}

export async function checkT3Connection({
  endpoint,
  env = process.env,
  home = os.homedir(),
  store = path.join(home, '.nudge'),
} = {}) {
  let saved = null
  try { saved = JSON.parse(await fs.readFile(path.join(store, connectionFile), 'utf8')) } catch { /* unconfigured */ }
  const resolved = discoverT3Endpoint({ endpoint, env, home }) || saved?.endpoint || null
  const sandboxEnabled = fsSync.existsSync(path.join(store, sandboxEnabledFile))
  if (!resolved) return { reachable: false, authorized: false, endpoint: null, expiresAt: saved?.expiresAt ?? null, sandboxEnabled }
  const resource = localResource(resolved)
  let reachable = false
  try {
    const metadata = await fetch(new URL('/.well-known/oauth-protected-resource/mcp', resource.origin), {
      redirect: 'error', signal: AbortSignal.timeout(4000),
    })
    reachable = metadata.ok
  } catch { reachable = false }
  let authorized = false
  if (reachable && saved?.credential && saved?.endpoint === resource.href &&
      (!Number.isFinite(saved.expiresAt) || saved.expiresAt > Date.now())) {
    try {
      await createT3Client(saved).call('t3_project_list', { limit: 1 })
      authorized = true
    } catch { authorized = false }
  }
  return { reachable, authorized, endpoint: resource.href, expiresAt: saved?.expiresAt ?? null, sandboxEnabled }
}

export async function connectT3({
  endpoint,
  store,
  showAuthorization,
  timeout = 180_000,
  sandbox = true,
  home = os.homedir(),
  live = path.join(home, '.local/share/groundworks-nudge'),
  platform = process.platform,
  runLaunchctl,
}) {
  const resolved = discoverT3Endpoint({ endpoint, home })
  if (!resolved) throw new Error('Start T3 Code first or pass --endpoint http://127.0.0.1:<port>/mcp')
  const resource = localResource(resolved)
  const state = randomBytes(24).toString('base64url')
  const verifier = randomBytes(32).toString('base64url')
  let complete
  const result = new Promise(resolve => { complete = resolve })
  const callback = createServer((req, res) => {
    const reply = (code, text) => {
      res.writeHead(code, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' })
      res.end(text)
    }
    const redirect = new URL(req.url, 'http://127.0.0.1')
    if (req.method !== 'GET' || req.headers.host !== '127.0.0.1:' + callback.address().port ||
      redirect.pathname !== '/nudge-t3-callback' || redirect.searchParams.get('state') !== state ||
      redirect.searchParams.get('iss') !== resource.origin) return reply(400, 'Invalid Groundworks Nudge authorization callback.')
    const code = redirect.searchParams.get('code')
    if (!code) {
      complete({ error: 'Authorization was declined or expired.' })
      return reply(400, 'Authorization was declined or expired.')
    }
    complete({ code })
    reply(200, 'Response received. Return to Groundworks Nudge to see the connection status.')
  })
  callback.listen(0, '127.0.0.1')
  let timer
  try {
    await once(callback, 'listening')
    const redirectUri = 'http://127.0.0.1:' + callback.address().port + '/nudge-t3-callback'
    const registered = await postJson(resource.origin, '/oauth/mcp/register', {
      client_name: 'Groundworks Nudge', redirect_uris: [redirectUri], grant_types: ['authorization_code'],
      token_endpoint_auth_method: 'none',
    })
    if (typeof registered.client_id !== 'string' || !registered.client_id) throw new Error('T3 OAuth returned no client ID')
    const clientId = registered.client_id
    const authorization = new URL('/oauth/mcp/authorize', resource.origin)
    authorization.search = new URLSearchParams({
      response_type: 'code', client_id: clientId, redirect_uri: redirectUri, resource: resource.href, state,
      code_challenge_method: 'S256', code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    }).toString()
    timer = setTimeout(() => complete({ error: 'T3 authorization timed out.' }), timeout)
    await showAuthorization(authorization.href)
    const { code, error } = await result
    if (error) throw new Error(error)
    const token = await postJson(resource.origin, '/oauth/mcp/token', new URLSearchParams({
      grant_type: 'authorization_code', client_id: clientId, code, redirect_uri: redirectUri,
      code_verifier: verifier, resource: resource.href,
    }), 'application/x-www-form-urlencoded')
    const client = createT3Client({ endpoint: resource.href, credential: token.access_token })
    await client.call('t3_project_list', { limit: 1 })
    await fs.mkdir(store, { recursive: true, mode: 0o700 })
    const filename = path.join(store, connectionFile)
    const draft = filename + '.' + randomUUID()
    const expiresAt = Number.isFinite(token.expires_in) ? Date.now() + token.expires_in * 1000 : null
    try {
      await fs.writeFile(draft, JSON.stringify({
        endpoint: resource.href, credential: token.access_token, grantId: randomUUID(),
        controlSecret: randomBytes(32).toString('base64url'), expiresAt,
      }), { mode: 0o600, flag: 'wx' })
      await fs.rename(draft, filename)
    } finally { await fs.rm(draft, { force: true }) }
    if (sandbox !== false) {
      const enabledPath = path.join(store, sandboxEnabledFile)
      const enabledDraft = enabledPath + '.' + randomUUID()
      try {
        await fs.writeFile(enabledDraft, '1\n', { mode: 0o600, flag: 'wx' })
        await fs.rename(enabledDraft, enabledPath)
      } finally { await fs.rm(enabledDraft, { force: true }) }
    }
    syncT3SandboxService({ home, store, live, platform, restart: true, runLaunchctl })
    return { connected: true, endpoint: resource.href, expiresAt, sandbox: sandbox !== false }
  } finally {
    clearTimeout(timer)
    callback.close()
    callback.closeAllConnections()
  }
}

export async function disableT3(store, {
  home = os.homedir(),
  live = path.join(home, '.local/share/groundworks-nudge'),
  platform = process.platform,
  runLaunchctl,
} = {}) {
  await fs.rm(path.join(store, connectionFile), { force: true })
  await fs.rm(path.join(store, sandboxEnabledFile), { force: true })
  syncT3SandboxService({ home, store, live, platform, runLaunchctl })
  return { connected: false }
}
