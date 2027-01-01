/** Opt-in companion for private Portless app and sandbox previews on macOS. */
import { previewNudge, serveAsset } from './app-nudge.mjs'
import { t3Portal } from './t3-portal.mjs'
import { sandboxT3Client } from './t3-sandbox-client.mjs'
import { bindLink, createPortal, enabled, sandboxRoute } from './t3-local.mjs'
import { sandboxClient } from './sandbox-nudge.mjs'
import { execFileSync, spawn } from 'node:child_process'
import { mkdirSync, existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { forwardPreview, localLogin, upgradePreview } from './preview-transport.mjs'

const root = join(homedir(), '.portless')
const directory = join(homedir(), '.local/share/groundworks/portless-tailnet')
const entrance = 8443
const firstPort = 24000
const lastPort = 31999
const label = '[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?'
const validHost = new RegExp('^(?:' + label + '[.])+localhost$')
const isPreview = host => typeof host === 'string' && host.length <= 253 && validHost.test(host)

function tailscale(...args) {
  return JSON.parse(execFileSync('tailscale', args, { timeout: 5000, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }))
}

function deviceName() {
  const state = tailscale('status', '--json')
  const host = state.Self?.DNSName?.replace(/[.]$/, '').toLowerCase()
  if (state.BackendState !== 'Running' || !/^[a-z0-9.-]+[.]ts[.]net$/.test(host)) throw Error('Tailscale is not ready')
  return host
}

export function deviceRenamed(previous, readName = deviceName) {
  try { return readName() !== previous } catch { return false }
}

// A user's Portless registry can also contain unrelated projects. Check the
// launch directory without reading any supervisor credentials or command lines.
export function projectDirectory(path) {
  if (!path?.startsWith('/')) return false
  for (let dir = path; dir !== '/' && dir !== homedir(); dir = dirname(dir)) {
    if (existsSync(join(dir, '.groundworks/evidence/previews'))) return true
    if (existsSync(join(dir, '.git'))) {
      return existsSync(join(dir, 'groundworks/development.json')) || existsSync(join(dir, '.groundworks/evidence'))
    }
  }
  return false
}

function directories(pids) {
  const paths = new Map()
  if (!pids.length) return paths
  const lines = execFileSync('/usr/sbin/lsof', ['-a', '-p', pids.join(','), '-d', 'cwd', '-Fn'],
    { timeout: 5000, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
  let pid
  for (const line of lines.split('\n')) {
    if (line.startsWith('p')) pid = Number(line.slice(1))
    if (line.startsWith('n')) paths.set(pid, line.slice(1))
  }
  return paths
}

let cache
// Read the live registry for each request. Cache only the directory lookup,
// never liveness. An app port is never a forwarding destination.
export function portless(dir = root, lookup = directories) {
  if (!existsSync(join(dir, 'proxy.tls')) || existsSync(join(dir, 'proxy.lan'))) throw Error('Private Portless HTTPS is required')
  const port = Number(readFileSync(join(dir, 'proxy.port'), 'utf8'))
  if (!(Number.isInteger(port) && port > 0 && port <= 65535)) throw Error('Invalid Portless port')
  const data = readFileSync(join(dir, 'routes.json'), 'utf8')
  const alive = pid => {
    if (!Number.isSafeInteger(pid) || pid <= 0) return false
    try { process.kill(pid, 0); return true } catch { return false }
  }
  const routes = JSON.parse(data).filter(r => isPreview(r.hostname) && alive(r.pid) && (!r.childPgid || alive(r.childPgid)))
  if (cache?.dir !== dir || cache.data !== data || cache.expires < Date.now()) {
    const paths = lookup(routes.map(r => r.pid))
    const allowed = new Set(routes.filter(r => projectDirectory(paths.get(r.pid))).map(r => r.pid))
    cache = { dir, data, allowed, expires: Date.now() + 15000 }
  }
  const names = new Set(routes.filter(r => cache.allowed.has(r.pid)).map(r => r.hostname))
  return { names, port, ca: readFileSync(join(dir, 'ca.pem')) }
}

export function previewLink(input, device, registry) {
  const url = new URL(input)
  if (url.protocol !== 'https:' || url.username || url.password || Number(url.port || 443) !== registry.port ||
      !registry.names.has(url.hostname) || url.pathname.startsWith('//') || localLogin(url)) throw Error('Expected an active Portless HTTPS address')
  return `https://${device}:${entrance}/${url.hostname}${url.pathname}${url.search}${url.hash}`
}

export async function verifiedPreviewLink(input, device, registry, fetchHead = fetch) {
  const link = previewLink(input, device, registry)
  const requested = new URL(input)
  const head = async (url, stage) => {
    try {
      return await fetchHead(url, { method: 'HEAD', redirect: 'manual', signal: AbortSignal.timeout(10000) })
    } catch (error) {
      throw Error(`Private preview ${stage} failed: ${error.cause?.code ?? error.message}`)
    }
  }
  const entry = await head(link, 'entry')
  if (entry.status !== 307) throw Error(`Private preview entry returned HTTP ${entry.status}`)
  const target = URL.parse(entry.headers.get('location') ?? '')
  const port = Number(target?.port)
  if (target?.protocol !== 'https:' || target.hostname !== device || target.username || target.password ||
      port < firstPort || port > lastPort || target.pathname !== requested.pathname ||
      target.search !== requested.search || (target.hash && target.hash !== requested.hash)) {
    throw Error('Private preview returned an unexpected destination')
  }
  const page = await head(target.href, 'destination')
  if (!page.ok) throw Error(`Private preview destination returned HTTP ${page.status}`)
  return link
}

export function destination(target, names) {
  const match = /^\/([a-z0-9.-]+)(\/[^\s\\#]*)$/.exec(target)
  if (!match || match[2].startsWith('//') || !isPreview(match[1]) || !names.has(match[1]) ||
      localLogin(new URL(target, 'https://localhost'))) return null
  return { hostname: match[1], path: match[2] }
}

// Local storage, permissions and service workers belong to an origin. Never
// recycle a port for a different preview, including after a logout or reboot.
export function originBook(file) {
  const origins = new Map(existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : [])
  const used = new Set()
  for (const [hostname, port] of origins) {
    if (!isPreview(hostname) || !Number.isInteger(port) || port < firstPort || port > lastPort || used.has(port)) throw Error('Invalid origin ledger')
    used.add(port)
  }
  return {
    entries: () => origins.entries(),
    reserve(hostname, busy) {
      if (!isPreview(hostname)) throw Error('Invalid preview name')
      if (origins.has(hostname)) return origins.get(hostname)
      let port = firstPort
      while (used.has(port) || busy.has(port)) port++
      if (port > lastPort) throw Error('No preview ports available')
      writeFileSync(file + '.new', JSON.stringify([...origins, [hostname, port]]) + '\n', { mode: 0o600 })
      renameSync(file + '.new', file)
      origins.set(hostname, port)
      used.add(port)
      return port
    },
  }
}

function configurations() {
  const base = tailscale('serve', 'status', '--json')
  return [base, ...Object.values(base.Foreground ?? {})]
}

function busyPorts() {
  return new Set(configurations().flatMap(c => [
    ...Object.keys(c.TCP ?? {}).map(Number),
    ...Object.keys(c.AllowFunnel ?? {}).map(host => Number(host.split(':').at(-1))),
  ]))
}

function refuse(res, code) {
  res.writeHead(code, { 'cache-control': 'no-store', 'content-type': 'text/plain; charset=utf-8' })
  res.end(code === 404 ? 'Preview not running.' : 'Preview unavailable.')
}

// Each HTTPS address belongs to a foreground Serve session. No change to
// existing services, local trust or sharing permissions. No persistent proxy
// can outlive its local listener and forward to a recycled loopback port.
async function serve(device, port, handle, upgrade, stopped) {
  if (busyPorts().has(port)) throw Error('Tailscale port already in use')
  const authority = device + ':' + port
  const allowed = req => req.headers.host === authority && req.headersDistinct.host?.length === 1
  const server = createServer((req, res) => {
    if (!allowed(req)) return refuse(res, 403)
    Promise.resolve().then(() => handle(req, res, authority)).catch(() => res.headersSent ? res.destroy() : refuse(res, 503))
  })
  const sockets = new Set()
  server.on('connection', socket => {
    sockets.add(socket)
    socket.once('close', () => sockets.delete(socket))
  })
  server.on('upgrade', (req, socket, head) => {
    if (!upgrade || !allowed(req)) return socket.destroy()
    Promise.resolve().then(() => upgrade(req, socket, head, authority)).catch(() => socket.destroy())
  })
  await new Promise((ok, fail) => server.once('error', fail).listen(0, '127.0.0.1', ok))
  // Keep the browser's HTTP/1.1 connections through TLS termination. A second
  // HTTP proxy can exhaust local sockets on parallel Vite module requests.
  const target = '127.0.0.1:' + server.address().port
  const proc = spawn('tailscale', ['serve', (port === entrance ? '--https=' : '--tls-terminated-tcp=') + port, target], { stdio: 'ignore' })
  let ended = false
  let ready = false
  const finish = () => {
    if (ended) return
    ended = true
    server.close()
    for (const socket of sockets) socket.destroy()
    if (ready) stopped()
  }
  proc.once('error', finish)
  proc.once('exit', finish)
  const close = () => { if (!ended) proc.kill('SIGINT') }
  try {
    for (let i = 0; i < 30 && !ended; i++) {
      await delay(150)
      const configs = configurations()
      if (configs.some(c => c.AllowFunnel?.[authority])) throw Error('Public forwarding refused')
      if (!ended && configs.slice(1).some(c => port === entrance
          ? c.Web?.[authority]?.Handlers?.['/']?.Proxy === 'http://' + target
          : c.TCP?.[port]?.TCPForward === target && c.TCP[port].TerminateTLS === device)) {
        ready = true
        return close
      }
    }
    throw Error('Could not establish private HTTPS port ' + port)
  } catch (error) {
    close()
    throw error
  }
}

async function start({ cacheHeader } = {}) {
  const device = deviceName()
  const state = tailscale('status','--json')
  const login = state.User?.[state.Self.UserID]?.LoginName
  mkdirSync(directory, { recursive: true, mode: 0o700 })
  const book = originBook(join(directory, 'origins.json'))
  const active = new Map()
  // Serve updates share one device configuration. Serialize registrations
  // after login, even if a bookmark is opened while they are being restored.
  let registration = Promise.resolve()
  let stopping = false
  function open(hostname) {
    if (stopping) throw Error('Shutting down')
    if (active.has(hostname)) return active.get(hostname)
    const options = authority => {
      const current = portless()
      if (!current.names.has(hostname)) throw Error('Preview stopped')
      return { hostname, authority, appRequests: true, cacheHeader, port: current.port, ca: current.ca,
        client: hostname.split('.').includes('sandbox') ? (enabled()
          ? '\n;(' + sandboxT3Client + ')("https://' + device + ':' + entrance + '");\n'
          : '\n;(' + sandboxClient + ')(' + entrance + ');\n') :
          "\n;import('/_groundworks-nudge/preview-client.mjs').then(m => m.activate(" + entrance + ")).catch(() => {});\n" }
    }
    const pending = registration.then(async () => {
      if (stopping || !portless().names.has(hostname)) throw Error('Preview stopped')
      const port = book.reserve(hostname, busyPorts())
      const close = await serve(device, port,
        (req, res, authority) => {
          const target = options(authority)
          if (req.url.startsWith('/_groundworks-nudge/')) return serveAsset(req, res)
          return forwardPreview(req, res, target)
        },
        (req, socket, head, authority) => upgradePreview(req, socket, head, options(authority)),
        () => active.delete(hostname))
      return { port, close }
    })
    registration = pending.then(() => {}, () => { active.delete(hostname) })
    active.set(hostname, pending)
    return pending
  }
  let main, timer
  const stop = () => {
    if (stopping) return
    stopping = true
    clearInterval(timer)
    for (const pending of active.values()) pending.then(({ close }) => close(), () => {})
    main?.()
  }
  const lookup = port => {
    for (const [hostname, assigned] of book.entries()) {
      if (assigned !== port || !active.has(hostname)) continue
      const current = portless()
      if (current.names.has(hostname)) return { hostname, port: current.port }
    }
  }
  const picker = await createPortal('https://'+device+':'+entrance, url => {
    if (url.protocol !== 'https:' || url.hostname !== device) return
    const target = lookup(Number(url.port))
    if (target) return sandboxRoute(new URL('https://'+target.hostname+':'+target.port))
  })
  main = await serve(device, entrance, async (req, res) => {
    if (req.url.startsWith('/_groundworks-t3/sandbox/')) {
      if (!enabled() || !login || req.headers['tailscale-user-login'] !== login) return refuse(res,403)
      return picker(req,res)
    }
    if (req.url.startsWith('/_groundworks-t3/')) return t3Portal(req, res, login, lookup)
    if (req.url === '/_sandbox-nudge' || req.url === '/_app-nudge') return previewNudge(req, res, login, lookup)
    if (!['GET', 'HEAD'].includes(req.method)) return refuse(res, 405)
    const route = destination(req.url, portless().names)
    if (!route) return refuse(res, 404)
    const { port } = await open(route.hostname)
    res.writeHead(307, { location: `https://${device}:${port}${route.path}`, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' })
    res.end()
  }, null, () => { if (!stopping) { process.exitCode = 1; stop() } })
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
  // Reopen previously used bookmarks after login and retire stopped routes.
  function reconcile() {
    if (deviceRenamed(device)) {
      console.error('The Tailscale device name changed. Restarting the private preview bridge.')
      process.exitCode = 1
      stop()
      return
    }
    let names
    try { names = portless().names } catch { names = new Set() }
    for (const [hostname, pending] of active) {
      if (!names.has(hostname)) pending.then(({ close }) => close(), () => {})
    }
    for (const [hostname] of book.entries()) {
      if (names.has(hostname) && !active.has(hostname)) Promise.resolve().then(() => open(hostname)).catch(() => {})
    }
  }
  timer = setInterval(reconcile, 15000)
  reconcile()
}

export async function run(options) {
  if (process.argv[2] === 'start') return start(options)
  if (process.argv[2] !== 'link') throw Error('Use start or link <Portless URL>')
  const link = await verifiedPreviewLink(process.argv[3], deviceName(), portless())
  await bindLink(process.argv[3]).catch(()=>console.error('No verified T3 launch binding. Select a recipient in Nudge.'))
  console.log(link)
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  run().catch(error => { console.error(error.message); process.exitCode = 1 })
}
