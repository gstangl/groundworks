import fs from 'node:fs'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { threadKey } from './t3-status.mjs'

const pidStart = pid => execFileSync('ps', ['-p', String(pid), '-o', 'lstart='], {
  encoding: 'utf8', timeout: 500, stdio: ['ignore', 'pipe', 'ignore'],
}).trim()
const bindingFile = (store, origin) => path.join(store, 't3-previews', createHash('sha256').update(origin).digest('hex') + '.json')

function validBinding(record) {
  const page = URL.parse(record?.origin)
  return page && page.origin === record.origin && ['http:', 'https:'].includes(page.protocol) &&
    page.hostname.endsWith('.localhost') && Number.isInteger(record.pid) && record.pid > 1 &&
    Number.isInteger(record.appPort) && record.appPort > 0 && record.appPort <= 65535 &&
    path.isAbsolute(record.proxyState) && !!threadKey(record.threadId)
}

// Called only after Groundworks verifies the serving process and its worktree.
export function registerT3Preview(store, { url, proxyState, pid, appPort, threadId }) {
  const record = { origin: new URL(url).origin, proxyState, pid, appPort, threadId, bindingId: randomUUID() }
  if (!validBinding(record)) return null
  record.startedAt = pidStart(pid)
  if (!record.startedAt) return null
  const file = bindingFile(store, record.origin)
  const draft = file + '.' + record.bindingId
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
  try {
    fs.writeFileSync(draft, JSON.stringify(record), { flag: 'wx', mode: 0o600 })
    fs.renameSync(draft, file)
  } finally { fs.rmSync(draft, { force: true }) }
  return record.bindingId
}

export function previewT3Binding(store, url) {
  try {
    const page = new URL(url)
    const record = JSON.parse(fs.readFileSync(bindingFile(store, page.origin), 'utf8'))
    if (!validBinding(record) || record.origin !== page.origin || !record.startedAt ||
      pidStart(record.pid) !== record.startedAt) return null
    const routes = JSON.parse(fs.readFileSync(path.join(record.proxyState, 'routes.json'), 'utf8'))
    const route = routes.find(item => item.hostname === page.hostname)
    const proxyPort = Number(fs.readFileSync(path.join(record.proxyState, 'proxy.port'), 'utf8'))
    if (Number(page.port || (page.protocol === 'https:' ? 443 : 80)) !== proxyPort ||
      route?.pid !== record.pid || route.port !== record.appPort) return null
    return { bindingId: record.bindingId, threadId: record.threadId }
  } catch { return null }
}
