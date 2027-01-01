import fs from 'node:fs'
import path from 'node:path'
import { timingSafeEqual } from 'node:crypto'
import { createT3Client } from '../agent/t3-client.mjs'
import { createT3Directory } from '../agent/t3-directory.mjs'
import { previewT3Binding } from '../agent/t3-preview-binding.mjs'
import { previewHost } from '../agent/preview-hosts.mjs'
import { matchesThread, threadKey } from '../agent/t3-status.mjs'
import { T3_EXTENSION_ORIGIN } from './http-boundary.mjs'
import { createT3Outbox } from './t3-outbox.mjs'

const CONTROL_NAME = 't3-connection.json'
const safeId = /^[a-zA-Z0-9_-]{1,96}$/
const secretToken = /^[a-zA-Z0-9_-]{32,128}$/

function readConnection(storeDir) {
  let fd
  try {
    fd = fs.openSync(path.join(storeDir, CONTROL_NAME), fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW)
    const stat = fs.fstatSync(fd)
    if (!stat.isFile() || (stat.mode & 0o077) || stat.uid !== process.getuid() || stat.size > 8192) return null
    const saved = JSON.parse(fs.readFileSync(fd, 'utf8'))
    if (!safeId.test(saved.grantId ?? '') || !secretToken.test(saved.controlSecret ?? '')) return null
    return saved
  } catch {
    return null
  } finally {
    if (fd !== undefined) fs.closeSync(fd)
  }
}

export const t3ControlSecret = storeDir => readConnection(storeDir)?.controlSecret ?? null

function authorized(header, secret) {
  if (!secret || typeof header !== 'string' || !header.startsWith('Bearer ')) return false
  const actual = Buffer.from(header.slice(7))
  const expected = Buffer.from(secret)
  return actual.length === expected.length && timingSafeEqual(actual, expected)
}

export function createT3Control({ store, json, readBody, matchingThread = () => null }) {
  let active
  function connection() {
    // Opt-out and grant replacement take effect without restarting the bridge.
    const saved = readConnection(store.STORE_DIR)
    if (!saved) { active = null; return null }
    if (active && saved.grantId === active.grantId && saved.endpoint === active.endpoint &&
      saved.credential === active.credential && saved.controlSecret === active.controlSecret) return active
    try {
      const client = createT3Client(saved)
      const directory = createT3Directory(client)
      const instance = { ...saved, directory }
      instance.outbox = createT3Outbox({ client, grantId: saved.grantId, store, grantActive: () => connection() === instance })
      active = instance
      return active
    } catch { active = null; return null }
  }

  let draining = false
  // Resume pending orders whenever this bridge runs, regardless of which
  // browser or agent initially caused it to start. One writer owns recovery.
  const resume = async () => {
    if (draining) return
    const configured = connection()
    if (!configured) return
    draining = true
    try {
      const queued = store.getPins().filter(pin => pin.status === 'open' &&
        pin.t3Order?.grantId === configured.grantId && pin.t3Order.state !== 'accepted')
      for (const pin of queued) {
        if (connection() !== configured) break
        const result = await configured.outbox.deliver(pin.id)
        if (['authorization', 'thread_unavailable', 'delivery_unconfirmed'].includes(result.reason)) break
      }
    } finally { draining = false }
  }
  setInterval(() => { void resume().catch(() => {}) }, 5000).unref()

  function control(req, res, url) {
    res.setHeader('cache-control', 'no-store')
    const extension = T3_EXTENSION_ORIGIN.test(req.headers.origin ?? '')
    if (extension) res.cors = {
      'Access-Control-Allow-Origin': req.headers.origin,
      'Access-Control-Allow-Headers': 'Authorization, Content-Type',
      'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
      Vary: 'Origin',
    }
    if (extension && req.method === 'OPTIONS') return res.writeHead(204, res.cors).end()
    const agent = /^\/t3\/agent\/(nudge_\d+)\/(picked-up|resolve)$/.exec(url.pathname)
    if (agent && req.method === 'POST' && !req.headers.origin) {
      const pin = store.getPin(agent[1])
      if (!pin?.t3Order || !authorized(req.headers.authorization, pin.t3Order.agentAccess ?? '')) {
        return json(res, 404, { error: 'not_found' })
      }
      return readBody(req, res, body => {
        if (!matchesThread(pin, body?.threadKey)) return json(res, 404, { error: 'not_found' })
        if (pin.status !== 'open') return json(res, 409, { error: 'already_resolved' })
        if (agent[2] === 'resolve') {
          return json(res, 200, { ok: !!store.resolvePin(pin.id, null) })
        }
        const pickup = store.markPickedUp(pin.id, pin.owner.session, { ...pin.owner, threadKey: body.threadKey })
        return json(res, pickup.error ? 409 : 200, { ok: !pickup.error, pickedUpAt: pickup.pin?.pickedUpAt })
      })
    }
    const configured = connection()
    if (!configured || (req.headers.origin && !extension) || !authorized(req.headers.authorization, configured.controlSecret)) {
      return json(res, 404, { error: 'not_found' })
    }
    function run(action) {
      void action().catch(() => {
        if (!res.headersSent) json(res, 503, { error: 't3_unavailable' })
      })
    }
    async function refreshDirectory() {
      const status = configured.directory.snapshot()
      if (status.state === 'ready' && Date.now() - status.observedAt < 5000) return status
      return configured.directory.refresh()
    }
    if (req.method === 'GET' && url.pathname === '/t3/directory') {
      return run(async () => {
        const directory = await refreshDirectory()
        const binding = previewT3Binding(store.STORE_DIR, url.searchParams.get('preview'))
        let fallback
        if (!binding) {
          try { fallback = matchingThread(previewHost(url.searchParams.get('preview'))) } catch { /* no verified route */ }
        }
        const preferred = directory.recipients.find(row => row.canReceive && (binding
          ? row.threadId === binding.threadId : fallback && threadKey(row.threadId) === fallback))
        return json(res, 200, { ...directory, expiresAt:configured.expiresAt, bindingId: binding?.bindingId ?? null, defaultThreadId: preferred?.threadId ?? null })
      })
    }
    const orderRoute = /^\/t3\/orders\/(nudge_\d+)$/.exec(url.pathname)
    if (orderRoute && ['GET', 'DELETE'].includes(req.method)) {
      const pin = store.getPin(orderRoute[1])
      if (pin?.t3Order?.grantId !== configured.grantId || (url.searchParams.has('preview') && pin.url !== url.searchParams.get('preview'))) return json(res, 404, { error: 'not_found' })
      if (req.method === 'DELETE') {
        const withdrawn = store.withdrawT3Pin(pin.id, configured.grantId)
        if (withdrawn.error) return json(res, 409, { error: withdrawn.error })
        return json(res, 200, { id: pin.id, withdrawn: true })
      }
      return json(res, 200, { id: pin.id, status: pin.status, delivery: pin.t3Order.state,
        pickedUpAt: pin.pickedUpAt ?? null, reason: pin.t3Order.reason ?? null })
    }
    // A trusted client supplies a verified local preview and explicit recipient
    // selection. This API has no browser CORS access and does not elect owners.
    if (req.method === 'POST' && url.pathname === '/t3/submit') {
      return readBody(req, res, input => run(async () => {
        const { threadId, payload, bindingId, replaces } = input ?? {}
        let page
        try {
          page = new URL(payload?.url)
          if (page.href.length > 2000) throw new Error('URL too long')
          previewHost(page.href)
        } catch { return json(res, 400, { error: 'invalid_preview' }) }
        if (!/^[a-f0-9]{32}$/.test(payload?.submissionId) || !payload?.target ||
            typeof payload.text !== 'string' || !payload.text.trim() || payload.text.length > 4000) {
          return json(res, 400, { error: 'invalid_order' })
        }
        const currentBinding = previewT3Binding(store.STORE_DIR, page.href)
        if ((currentBinding?.bindingId ?? null) !== (bindingId ?? null)) return json(res, 409, { error: 'preview_binding_changed' })
        const key = threadKey(threadId)
        const status = await refreshDirectory()
        const recipient = status.recipients.find(row => row.threadId === threadId)
        if (!key || status.state !== 'ready' || !recipient?.canReceive || connection() !== configured) {
          return json(res, 412, { error: recipient?.reason ?? 't3_unavailable' })
        }
        if (replaces !== undefined && !/^nudge_\d+$/.test(replaces)) return json(res, 400, { error: 'invalid_replacement' })
        const result = store.submitPin({ ...payload, url: page.href, submissionId: 't3_' + payload.submissionId },
          { session: 't3:' + threadId, label: 'T3 Code', threadKey: key, t3Order: { threadId, grantId: configured.grantId, replaces } })
        if (result.error) return json(res, result.error === 'submission_conflict' ? 409 : 400, { error: result.error })
        if (result.withdrawn) return json(res, 200, { id: result.id, withdrawn: true })
        if (connection() !== configured) return json(res, 200, { id: result.id, state: 'blocked', reason: 'grant_changed' })
        const delivery = await configured.outbox.deliver(result.id)
        return json(res, result.replay ? 200 : 201, { id: result.id, state: delivery.state, reason: delivery.reason })
      }))
    }
    return json(res, 404, { error: 'not_found' })
  }
  control.readiness = () => {
    const configured = connection()
    if (!configured) return { state: 'disabled' }
    const snapshot = configured.directory.snapshot()
    const expiresAt = Number.isFinite(configured.expiresAt) ? configured.expiresAt : null
    if (snapshot.reason === 'authorization' || (expiresAt !== null && expiresAt <= Date.now())) {
      return { state: 'authorization_required', expiresAt }
    }
    const fresh = snapshot.state === 'ready' && Date.now() - snapshot.observedAt <= 15_000
    return { state: fresh ? 'connected' : 'unverified', expiresAt, observedAt: snapshot.observedAt }
  }
  return control
}
