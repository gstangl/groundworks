import { existsSync, readFileSync } from 'node:fs'
import { BRIDGE } from '../sandbox-orders.mjs'
import { localLogin } from './preview-transport.mjs'
import { nudge } from './sandbox-nudge.mjs'
import { recoverPrivateT3Bridge } from './t3-portal.mjs'

const extension = existsSync(new URL('../../extension/manifest.json', import.meta.url))
  ? '../../extension/' : '../../nudge/extension/'
const assets = new Set(['styles.js', 'vendor/finder.js', 'content.js',
  'fonts/rn-sans.woff2', 'fonts/rn-sans-italic.woff2', 'fonts/rn-mono.woff2'])

export function serveAsset(req, res) {
  const name = req.url.slice('/_groundworks-nudge/'.length)
  if (req.method !== 'GET' || !(assets.has(name) || name === 'preview-client.mjs'))
    return res.writeHead(404).end()
  const file = new URL(name === 'preview-client.mjs' ? './' + name : extension + name, import.meta.url)
  res.writeHead(200, {
    'content-type': name.endsWith('.woff2') ? 'font/woff2' : 'text/javascript; charset=utf-8',
    'cache-control': 'no-store', 'cross-origin-resource-policy': 'same-origin',
  }).end(readFileSync(file))
}

// Called only at the identity-aware HTTPS entrance. App ports use TLS TCP
// forwarding and cannot supply authoritative identity headers.
export async function previewNudge(req, res, login, lookup, bridge = BRIDGE, recover = recoverPrivateT3Bridge) {
  res.setHeader('cache-control', 'no-store')
  const deny = code => res.writeHead(code).end()
  const origin = req.headers.origin
  const site = URL.parse(origin)
  if (!login || req.headers['tailscale-user-login'] !== login || !site || site.origin !== origin ||
      site.protocol !== 'https:' || site.hostname !== req.headers.host.split(':')[0]) return deny(403)
  const target = lookup(Number(site.port))
  if (!target) return deny(403)
  const sandbox = target.hostname.split('.').includes('sandbox')
  if (req.url !== (sandbox ? '/_sandbox-nudge' : '/_app-nudge')) return deny(403)
  res.setHeader('access-control-allow-origin', origin)
  res.setHeader('vary', 'Origin')
  if (req.method === 'OPTIONS') {
    res.setHeader('access-control-allow-methods', 'POST')
    res.setHeader('access-control-allow-headers', 'content-type')
    return deny(204)
  }
  if (sandbox) return nudge(req, res, login, target, bridge, origin)
  if (req.method !== 'POST' || req.headers['content-type'] !== 'application/json') return deny(403)
  let data = '', input
  req.setEncoding('utf8')
  for await (const chunk of req) {
    data += chunk
    if (data.length > 256 * 1024) return deny(413)
  }
  try { input = JSON.parse(data) } catch { return deny(400) }
  const path = input?.path
  if (typeof path !== 'string' || !/^\/(?!\/)/.test(path) || /[\\\x00-\x1f]/.test(path)) return deny(400)
  const base = new URL('https://' + target.hostname + ':' + target.port)
  const url = new URL(path, base)
  if (url.origin !== base.origin || localLogin(url) || url.href.length > 2000) return deny(400)
  const { action, recipient, visible, id, text, payload } = input
  if (!['status', 'send', 'withdraw', 'amend'].includes(action)) return deny(400)
  const forward = () => fetch(bridge + '/preview', {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(3500),
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action, url: url.href, recipient, visible, id, text, payload }),
  })
  let result
  try { result = await forward() } catch (error) {
    if (action !== 'status' || error.cause?.code !== 'ECONNREFUSED' || !await recover(bridge).catch(() => false)) return deny(503)
    result = await forward().catch(() => null)
    if (!result) return deny(503)
  }
  if (!result.ok) return deny(result.status)
  const reply = await result.json()
  res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(reply))
}
