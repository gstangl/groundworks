import { existsSync, readFileSync, writeFileSync, mkdirSync, renameSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { execFile, execFileSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import { sandboxPortal } from './t3-sandbox.mjs'
import { recoverPrivateT3Bridge } from './t3-portal.mjs'
import { BRIDGE } from '../sandbox-orders.mjs'

const root = existsSync(new URL('../../extension/manifest.json', import.meta.url)) ? '../../' : '../../nudge/'
const load = name => import(new URL(root+name,import.meta.url))
const storeDir = () => process.env.NUDGE_STORE || join(homedir(),'.nudge')
const proxy = () => process.env.PORTLESS_STATE_DIR || join(homedir(),'.portless')
export const localOrigin = () => 'http://127.0.0.1:' + (process.env.NUDGE_T3_PORT || 14701)
const read = file => JSON.parse(readFileSync(file,'utf8'))
const started = pid => execFileSync('ps',['-p',String(pid),'-o','lstart='],{ encoding:'utf8',timeout:800,stdio:['ignore','pipe','ignore'] }).trim()
const direct = (store,port) => join(store,'t3-local',port+'.json')
export function enabled() {
  return existsSync(join(storeDir(),'t3-connection.json')) && existsSync(join(storeDir(),'t3-sandbox-enabled'))
}

export function registerLocal(server) {
  if (!enabled()) return
  server.once('listening', () => {
    try {
      if (server.address().address !== '127.0.0.1') return
      const port = server.address().port
      const identity = randomUUID()
      const file = direct(storeDir(),port)
      mkdirSync(join(storeDir(),'t3-local'),{recursive:true, mode:0o700})
      writeFileSync(file+'.'+identity, JSON.stringify({ identity, pid:process.pid, start:started(process.pid), thread:process.env.T3CODE_THREAD_ID }),{flag:'wx',mode:0o600})
      renameSync(file+'.'+identity,file)
      server.once('close',()=>{ try { if(read(file).identity===identity) unlinkSync(file) } catch { /* expired */ } })
    } catch { console.warn('Groundworks local Nudge registration unavailable') }
  })
}

export function sandboxRoute(url) {
  try {
    if (url.protocol==='http:' && ['localhost','127.0.0.1'].includes(url.hostname) && url.port) {
      const row = read(direct(storeDir(),url.port))
      if (row.start && started(row.pid)===row.start) return {origin:url.origin,identity:row.identity,thread:row.thread}
      return
    }
    if (url.protocol!=='https:' || !url.hostname.endsWith('.localhost') || !url.hostname.split('.').includes('sandbox') ||
        Number(url.port||443)!==Number(readFileSync(join(proxy(),'proxy.port'),'utf8'))) return
    const route = read(join(proxy(),'routes.json')).find(r=>r.hostname===url.hostname)
    if (!Number.isInteger(route?.pid) || route.pid < 2 || !Number.isInteger(route.port)) return
    process.kill(route.pid,0)
    if (route.childPgid) process.kill(route.childPgid,0)
    // Portless 0.15 records only hostname, app port and PID.
    const incarnation = route.registeredAt || started(route.pid)
    if (!incarnation) return
    const directRoute = sandboxRoute(new URL('http://127.0.0.1:'+route.port))
    return {origin:url.origin,thread:directRoute?.thread,
      identity:JSON.stringify([url.origin,route.port,route.pid,incarnation,directRoute?.identity])}
  } catch { /* no active registration */ }
}

// Older launchers do not record a T3 binding. A verified link requested from
// the serving checkout can establish it once, never replace an active binding.
export async function bindLink(value) {
  if (!enabled() || !process.env.T3CODE_THREAD_ID) return
  const url = new URL(value)
  if (!sandboxRoute(url)) return
  const { previewT3Binding, registerT3Preview } = await load('agent/t3-preview-binding.mjs')
  const store = storeDir()
  if (previewT3Binding(store,url)) return
  const route = read(join(proxy(),'routes.json')).find(r=>r.hostname===url.hostname)
  const cwd = execFileSync('lsof',['-a','-p',String(route.pid),'-d','cwd','-Fn'],{encoding:'utf8',timeout:2500}).split('\n').find(l=>l.startsWith('n/'))?.slice(1)
  if (!cwd) return
  const checkout = dir => execFileSync('git',['rev-parse','--show-toplevel'],{cwd:dir,encoding:'utf8',timeout:1500,stdio:['ignore','pipe','ignore']}).trim()
  if (checkout(cwd)===checkout(process.cwd())) registerT3Preview(store,{url,proxyState:proxy(),pid:route.pid,appPort:route.port,threadId:process.env.T3CODE_THREAD_ID})
}

export async function createPortal(origin, lookup = sandboxRoute, getRuntime) {
  const { t3ControlSecret } = await load('bridge/t3-control.mjs')
  const bridge = process.env.NUDGE_PORT ? 'http://127.0.0.1:'+Number(process.env.NUDGE_PORT) : BRIDGE
  const store = storeDir()
  return sandboxPortal({ origin, lookup, store, bridge, secret:()=>t3ControlSecret(store),
    recover:()=>recoverPrivateT3Bridge(bridge, getRuntime) })
}

async function start() {
  const origin = localOrigin()
  const portal = await createPortal(origin)
  const server = createServer((req,res)=>{
    if (!enabled() || req.headers.host !== new URL(origin).host || req.headersDistinct.host?.length !== 1) return res.writeHead(403).end()
    portal(req,res).catch(()=>res.headersSent ? res.destroy() : res.writeHead(503).end())
  })
  server.listen(Number(new URL(origin).port),'127.0.0.1')
  let pending = false, lastReminder = 0
  async function maintain() {
    if (pending || !enabled()) return
    pending = true
    try {
      const port = Number(process.env.NUDGE_PORT || 4700)
      await recoverPrivateT3Bridge('http://127.0.0.1:'+port)
      const info = await (await fetch('http://127.0.0.1:'+port+'/.identity',{signal:AbortSignal.timeout(2000)})).json()
      if (process.platform==='darwin' && !process.env.NUDGE_STORE && info.t3?.expiresAt &&
          (info.t3.state==='authorization_required' || info.t3.expiresAt-Date.now() < 3*86400000) &&
          Date.now()-lastReminder > 86400000) {
        lastReminder = Date.now()
        execFile('/usr/bin/osascript',['-e','display notification "Run groundworks nudge t3-connect to renew T3 Code access." with title "Groundworks Nudge"'])
      }
    } catch { /* retry on next tick, never replace an unknown listener */ }
    finally { pending = false }
  }
  setInterval(maintain,5000)
  void maintain()
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href===import.meta.url) await start()
