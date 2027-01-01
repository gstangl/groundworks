import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { BRIDGE } from '../sandbox-orders.mjs'
import { localLogin } from './preview-transport.mjs'

const root = existsSync(new URL('../../extension/manifest.json', import.meta.url)) ? '../../' : '../../nudge/'
const prefix = '/_groundworks-t3/'
const assets = new Map([
  ['t3-picker.html', 'text/html; charset=utf-8'],
  ['t3-picker.js', 'text/javascript; charset=utf-8'],
  ['t3-picker.css', 'text/css; charset=utf-8'],
  ['private.js', 'text/javascript; charset=utf-8'],
])

let runtime
function portalRuntime() {
  const load = name => import(new URL(root + name, import.meta.url))
  return runtime ??= Promise.all([
    load('bridge/t3-control.mjs'), load('agent/runtime.mjs'), load('bridge/lifecycle.mjs'),
  ]).then(([control, agent, lifecycle]) => ({ ...control, ...agent, ...lifecycle }))
}

const starting = new Map()
export async function recoverPrivateT3Bridge(bridge = BRIDGE, getRuntime = portalRuntime) {
  const runtime = await getRuntime()
  const store = runtime.resolveStoreDir()
  if (!runtime.t3ControlSecret(store)) return false
  let pending = starting.get(bridge)
  if (!pending) {
    pending = runtime.ensureBridge({ port: Number(new URL(bridge).port), store,
      bridge: fileURLToPath(new URL(root + 'bridge/bridge.mjs', import.meta.url)) })
      .finally(() => starting.delete(bridge))
    starting.set(bridge, pending)
  }
  await pending
  return true
}

function canonicalPage(value, origin, lookup) {
  const remote = URL.parse(value)
  if (!remote || remote.protocol !== 'https:' || remote.hostname !== origin.hostname ||
      remote.username || remote.password || remote.href.length > 2000) return null
  const target = lookup(Number(remote.port))
  if (!target || target.hostname.split('.').includes('sandbox')) return null
  const local = URL.parse('https://' + target.hostname + ':' + target.port)
  if (!local?.hostname.endsWith('.localhost')) return null
  local.pathname = remote.pathname
  local.search = remote.search
  local.hash = remote.hash
  return localLogin(local) ? null : local
}

// The entrance has its own origin, distinct from every app port. The app can
// present a draft to the picker window but cannot read the chooser or its API.
export async function t3Portal(req, res, login, lookup, {
  bridge = BRIDGE, getRuntime = portalRuntime,
} = {}) {
  const deny = status => res.writeHead(status).end()
  res.setHeader('cache-control', 'no-store')
  res.setHeader('referrer-policy', 'no-referrer')
  res.setHeader('x-content-type-options', 'nosniff')
  res.setHeader('content-security-policy', "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'; form-action 'none'; base-uri 'none'")
  if (!login || req.headers['tailscale-user-login'] !== login) return deny(403)
  const origin = URL.parse('https://' + req.headers.host)
  const url = URL.parse(req.url, origin?.href)
  if (!origin || !url || url.origin !== origin.origin || !url.pathname.startsWith(prefix)) return deny(403)
  const name = url.pathname.slice(prefix.length)
  if (req.method === 'GET' && assets.has(name)) {
    const isPrivateAdapter = name === 'private.js'
    const file = isPrivateAdapter ? new URL('./t3-portal-client.mjs', import.meta.url) : new URL(root + 'extension/' + name, import.meta.url)
    let bytes = readFileSync(file)
    if (name === 't3-picker.html') bytes = bytes.toString().replace('<script src="t3-picker.js"', '<script src="private.js"></script>\n  <script src="t3-picker.js"')
    return res.writeHead(200, { 'content-type': assets.get(name) }).end(bytes)
  }
  if (req.method !== 'POST' || name !== 'action' || req.headers.origin !== origin.origin ||
      req.headers['sec-fetch-site'] !== 'same-origin' || req.headers['content-type'] !== 'application/json') return deny(403)
  let length = 0
  const chunks = []
  for await (const chunk of req) {
    length += chunk.length
    if (length > 256 * 1024) return deny(413)
    chunks.push(chunk)
  }
  let input
  try { input = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))) } catch { return deny(400) }
  const page = canonicalPage(input?.preview, origin, lookup)
  if (!page) return deny(403)
  const runtime = await getRuntime()
  const store = runtime.resolveStoreDir()
  const secret = runtime.t3ControlSecret(store)
  if (!secret) return res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({
    error: 'T3 connection is unavailable. Connect Groundworks Nudge from its CLI.',
  }))
  const order = /^nudge_\d+$/.test(input.id ?? '') ? '/t3/orders/' + input.id + '?preview=' + encodeURIComponent(page.href) : null
  const routes = { list: '/t3/directory?preview=' + encodeURIComponent(page.href), send: '/t3/submit', status: order, withdraw: order }
  if (!Object.hasOwn(routes, input.action) || !routes[input.action]) return deny(400)
  const forward = () => fetch(bridge + routes[input.action], {
    method: input.action === 'send' ? 'POST' : input.action === 'withdraw' ? 'DELETE' : 'GET', redirect: 'error', signal: AbortSignal.timeout(12_000),
    headers: { authorization: 'Bearer ' + secret, 'content-type': 'application/json' },
    ...(input.action === 'send' && { body: JSON.stringify({ threadId: input.threadId, bindingId: input.bindingId, replaces: input.replaces,
      payload: { ...input.payload, browserSource: null, screenshot: null, screenshotFull: null, url: page.href } }) }),
  })
  let result
  try {
    result = await forward()
  } catch (error) {
    // A lost send reply is uncertain. Only a read may invoke recovery and repeat.
    if (['send', 'withdraw'].includes(input.action) || error.cause?.code !== 'ECONNREFUSED') return deny(503)
    if (!await recoverPrivateT3Bridge(bridge, getRuntime)) return deny(503)
    result = await forward()
  }
  const body = await result.text()
  res.writeHead(result.status, { 'content-type': 'application/json' }).end(body)
}
