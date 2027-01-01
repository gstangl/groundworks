import { createHash, randomUUID } from 'node:crypto'
import { existsSync, readFileSync, mkdirSync, renameSync, writeFileSync, readdirSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { INTENTS } from '../sandbox-orders.mjs'
import { localLogin } from './preview-transport.mjs'

const assets = existsSync(new URL('../../extension/manifest.json', import.meta.url)) ? '../../extension/' : '../../nudge/extension/'
const prefix = '/_groundworks-t3/sandbox/'
const digest = value => createHash('sha256').update(value).digest('hex')
const refPattern = /^[a-f0-9]{32}$/
const newId = () => randomUUID().replaceAll('-', '')
const lifetime = 24 * 3600_000
const actions = new Set(['list', 'send', 'status', 'withdraw'])
const validSession = value => typeof value === 'string' && /^[a-z0-9][a-z0-9_-]{0,119}$/i.test(value) ? value.toLowerCase() : null
const pathSession = pathname => /(?:^|\/)sandbox\/([a-z0-9_-]+)(?:\/|$)/i.exec(pathname)?.[1]?.toLowerCase() ?? null
const safePathname = pathname => typeof pathname === 'string' && pathname.startsWith('/') &&
  !/[\\\x00-\x1f\x7f]/.test(pathname) && !pathname.split('/').includes('..') &&
  pathname !== '/sandbox' && pathname !== '/sandbox/'
export function sandboxDraft(draft, page) {
  if (!draft || !INTENTS.has(draft.intent) || typeof draft.text !== 'string' || draft.text.length > 4000 ||
    !Array.isArray(draft.units) || !draft.units.length || draft.units.length > 12) return null
  const units = []
  for (const u of draft.units) {
    if (u?.kind !== 'sandbox-variant' || typeof u.id !== 'string' || !/^sbx:[\w.-]{1,120}\/[\w.-]{1,60}$/.test(u.id) ||
        typeof u.label !== 'string' || u.label.length > 200 || units.length && units[0].id.split('/')[0] !== u.id.split('/')[0]) return null
    units.push({ kind: u.kind, id: u.id, label: u.label })
  }
  const intent = { id: draft.intent, label: INTENTS.get(draft.intent) }
  const text = draft.text || intent.label + ' ' + units.map(u => u.id).join(', ')
  return { url: page.href, units, intent, text, target: { selector: '[data-nudge-unit-id="' + units[0].id + '"]' },
    submissionId: newId(), submissionCreatedAt: new Date().toISOString() }
}

// Only the draft and a coarse availability signal cross the preview boundary.
// The recipient directory, overrides and delivery actions stay on the picker origin.
export function sandboxPortal({ origin, lookup, store, bridge, secret, recover }) {
  const folder = join(store, 't3-sandbox-drafts')
  const locked = new Set()
  const file = ref => join(folder, ref + '.json')
  function read(ref) {
    if (typeof ref !== 'string' || !refPattern.test(ref)) return null
    try {
      const row = JSON.parse(readFileSync(file(ref), 'utf8'))
      if (row.until > Date.now()) return row
      unlinkSync(file(ref))
    } catch { /* missing, expired or invalid */ }
    return null
  }
  let sweep = 0
  function save(ref, row) {
    mkdirSync(folder, { recursive: true, mode: 0o700 })
    if (Date.now() > sweep) {
      sweep = Date.now() + 3600_000
      for (const name of readdirSync(folder)) if (name.endsWith('.json')) read(name.slice(0,-5))
    }
    const tmp = file(ref) + '.' + newId()
    writeFileSync(tmp, JSON.stringify(row), { mode: 0o600, flag: 'wx' })
    renameSync(tmp, file(ref))
  }
  function resolve(value, sandboxHint) {
    if (typeof value !== 'string' || /(?:^|[/?#])\.\.(?:[/?#]|$)|[\\\x00-\x1f\x7f]|%2e%2e|%2f|%5c/i.test(value)) return
    const remote = URL.parse(value)
    if (!remote || remote.href.length > 2000 || remote.username || remote.password ||
        !safePathname(remote.pathname) || localLogin(remote)) return
    const fromPath = pathSession(remote.pathname)
    const hinted = validSession(sandboxHint)
    if (fromPath && hinted && fromPath !== hinted) return
    const session = fromPath || hinted
    if (!session) return
    const route = lookup(remote)
    if (!route?.identity) return
    const page = new URL(remote.pathname + remote.search + remote.hash, route.origin)
    return { page, route: digest(route.identity), thread:route.thread, remote, session }
  }
  async function call(path, method = 'GET', body) {
    const run = () => fetch(bridge + path, { method, redirect: 'error', signal: AbortSignal.timeout(12000),
      headers: { authorization: 'Bearer ' + secret(), 'content-type': 'application/json' },
      body: body && JSON.stringify(body) })
    let response
    try { response = await run() } catch (error) {
      if (method !== 'GET' || error.cause?.code !== 'ECONNREFUSED' || !await recover()) throw error
      response = await run()
    }
    if (response.status >= 500) throw Error('Bridge unavailable')
    return response.json()
  }
  const orderPath = row => '/t3/orders/' + row.id + '?preview=' + encodeURIComponent(row.payload.url)
  return async (req, res) => {
    res.setHeader('cache-control','no-store')
    res.setHeader('referrer-policy','no-referrer')
    res.setHeader('x-content-type-options','nosniff')
    res.setHeader('content-security-policy',"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'; form-action 'none'; base-uri 'none'")
    const json = (body, code = 200) => res.writeHead(code, { 'content-type':'application/json' }).end(JSON.stringify(body))
    const deny = () => json({ error:'This sandbox changed or the draft expired. Return to your sandbox.' },403)
    if (req.headers.host !== new URL(origin).host || !req.url.startsWith(prefix)) return deny()
    const name = req.url.slice(prefix.length)
    if (req.method === 'GET') {
      const files = { picker:'t3-picker.html', 't3-picker.js':'t3-picker.js', 't3-picker.css':'t3-picker.css', 'adapter.js':null }
      if (!Object.hasOwn(files,name)) return deny()
      const path = files[name] ? assets + files[name] : './t3-sandbox-picker.mjs'
      const type = name === 'picker' ? 'text/html' : name.endsWith('.css') ? 'text/css' : 'text/javascript'
      let bytes = readFileSync(new URL(path,import.meta.url),'utf8')
      if (name === 'picker') bytes = bytes.replace('<script src="t3-picker.js"', '<script defer src="adapter.js"></script><script src="t3-picker.js"')
      return res.writeHead(200,{'content-type':type+'; charset=utf-8'}).end(bytes)
    }
    const source = req.headers.origin
    const preview = name === 'health' || name === 'stage'
    if (preview) {
      const site = URL.parse(source)
      if (!site || site.origin !== source || !lookup(site)) return deny()
      res.setHeader('access-control-allow-origin',source)
      res.setHeader('vary','Origin')
      if (req.method === 'OPTIONS') return res.writeHead(204,{'access-control-allow-methods':'POST','access-control-allow-headers':'content-type'}).end()
    } else if (name !== 'action' || source !== origin || req.headers['sec-fetch-site'] !== 'same-origin') return deny()
    if (req.method !== 'POST' || req.headers['content-type'] !== 'application/json') return deny()
    const chunks = []
    let size = 0, input
    for await (const chunk of req) {
      size += chunk.length
      if (size > 32000) return deny()
      chunks.push(chunk)
    }
    try { input = JSON.parse(Buffer.concat(chunks).toString()) } catch { return deny() }
    const ref = input?.ref
    const row = read(ref)
    const target = resolve(preview ? input?.preview : row?.preview, preview ? input?.sandbox : row?.session)
    if (!target || (preview && target.remote.origin !== source)) return deny()
    const { route,page,remote,session } = target
    const rowSession = row?.session ?? (row?.preview ? pathSession(new URL(row.preview).pathname) : null)
    const same = row && row.route === route && rowSession === session
    const directory = () => call('/t3/directory?preview=' + encodeURIComponent(page.href))
    if (name === 'health') {
      const d = await directory()
      const nudges = []
      if (same && row.id) {
        const s = await call(orderPath(row))
        if (s.id && s.status !== 'withdrawn') nudges.push({ id:s.id, label:Number(s.id.slice(6)), units:row.payload.units,
          text:row.payload.text, intent:row.payload.intent, createdAt:row.payload.submissionCreatedAt,
          state:s.status === 'resolved' ? 'done' : s.pickedUpAt ? 'working' : s.delivery === 'accepted' ? 'received' : 'waiting' })
      }
      return json({ ready:d.state === 'ready', route, nudges })
    }
    if (name === 'stage') {
      if (input.route !== route) return deny()
      if (ref) return same ? json({ref}) : deny()
      const payload = sandboxDraft(input.draft,page)
      if (input.draft !== null && !payload) return deny()
      if (payload && payload.units[0].id.slice(4).split('/')[0].toLowerCase() !== session) return deny()
      const prior = read(input.previous)
      if (payload && prior?.payload && prior.route===route && prior.preview===remote.href &&
          (prior.session ?? pathSession(new URL(prior.preview).pathname))===session &&
          prior.payload.text===payload.text && prior.payload.intent.id===payload.intent.id &&
          JSON.stringify(prior.payload.units)===JSON.stringify(payload.units)) return json({ref:input.previous})
      const id = newId()
      save(id,{ until:Date.now()+lifetime, preview:remote.href, route, session, payload })
      return json({ref:id})
    }
    if (!same || !actions.has(input.action)) return deny()
    const { action, fields } = input
    if (action === 'list') {
      const d = await directory()
      const p = row.payload
      return json({ ...d, defaultThreadId:d.defaultThreadId || d.recipients?.find(r=>r.threadId===target.thread && r.canReceive)?.threadId, url:page.href, returnTo:remote.href, orderId:row.id, orderThreadId:row.recipient,
        pendingThreadId:row.pending, choiceKey:route, prompt:p ? p.intent.label + ' · ' + p.units.map(u=>u.id).join(', ') + '\n' + p.text : '',
        renew:d.expiresAt && d.expiresAt < Date.now()+3*86400000 })
    }
    if (!row.payload || locked.has(ref)) return deny()
    locked.add(ref)
    try {
      if (action === 'send') {
        if (row.id) return json(await call(orderPath(row)))
        if (typeof fields?.threadId !== 'string' || row.pending && row.pending !== fields.threadId) return deny()
        row.pending = fields.threadId
        save(ref,row)
        const answer = await call('/t3/submit','POST',{ ...fields, payload:row.payload, replaces:row.replaces })
        if (answer.id) { row.id = answer.id; row.recipient = fields.threadId }
        if (answer.id || answer.error && answer.error !== 'submission_conflict') delete row.pending
        save(ref,row)
        return json(answer)
      }
      if (!row.id || fields?.id !== row.id) return deny()
      const answer = await call(orderPath(row),action === 'withdraw' ? 'DELETE' : 'GET')
      if (answer.withdrawn) {
        row.replaces = row.id
        delete row.id
        delete row.recipient
        row.payload.submissionId = newId()
        row.payload.submissionCreatedAt = new Date().toISOString()
        save(ref,row)
      }
      return json(answer)
    } finally { locked.delete(ref) }
  }
}
