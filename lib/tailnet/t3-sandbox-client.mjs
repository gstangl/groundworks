// Serialized into the preview. No grant, conversation list or send API lives here.
export function sandboxT3Client(entrance, options = {}) {
  if (window !== top || window.__groundworksSandboxT3 || (navigator.webdriver && !window.__allowWebdriverT3Sandbox)) return
  const sessionOf = () => options.sandbox ||
    /(?:^|\/)sandbox\/([a-z0-9_-]+)(?:\/|$)/i.exec(location.pathname)?.[1]?.toLowerCase() ||
    document.querySelector('[data-nudge-unit-id^="sbx:"]')?.dataset.nudgeUnitId?.slice(4).split('/')[0]?.toLowerCase() || null
  if (!sessionOf() && !options.probeOnce) return
  const root = document.documentElement
  const attr = 'data-nudge-send-ready'
  if (root.hasAttribute(attr)) return // an extension already owns this document
  window.__groundworksSandboxT3 = true
  let active = false, polling = false, busy = false, route = null, timer = 0
  const endpoint = new URL('/_groundworks-t3/sandbox/', entrance)
  const emit = (node, kind, value) => node.dispatchEvent(new CustomEvent('groundworks-nudge:' + kind,
    { bubbles: true, detail: JSON.stringify(value) }))
  async function request(name, fields = {}) {
    const sandbox = sessionOf()
    if (!sandbox) throw Error('Sandbox session unavailable')
    const response = await fetch(new URL(name, endpoint), {
      method: 'POST', credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(12000),
      headers: { 'content-type': 'application/json' }, body: JSON.stringify({ preview: location.href, sandbox, ...fields }),
    })
    if (!response.ok) throw Error('Nudge unavailable')
    return response.json()
  }
  const key = () => 'gw-sandbox:' + (sessionOf() || location.pathname)
  function last() {
    try { return JSON.parse(sessionStorage.getItem(key())) } catch { return null }
  }
  function report(ok, nudges = []) {
    if (!active && root.hasAttribute(attr)) return
    active = true
    if (!timer) timer = setInterval(refresh, 5000)
    root.setAttribute(attr, '')
    emit(document, 'status', { ready: true, bridge: ok, source: ok ? 'ready' : 'failed',
      agent: ok ? 'T3 / Choose conversation' : null, wake: 'push', nudges })
  }
  async function refresh() {
    if (busy || document.hidden || polling) return
    polling = true
    try {
      const current = location.href
      const result = await request('health', { ref: last()?.ref })
      if (current !== location.href) return
      route = result.route
      const prior = last()
      const order = result.nudges?.[0]
      if (order && prior && !prior.acknowledged) {
        const button = document.querySelector('[data-nudge-send="' + order.intent.id + '"]')
        const scope = button?.closest('[data-nudge-scope]')
        if (scope) {
          const value = scope.querySelector('[data-nudge-text]').value.trim()
          const ids = [...scope.querySelectorAll('[data-nudge-unit-selected]')].map(el => el.dataset.nudgeUnitId)
          if (JSON.stringify(ids) === JSON.stringify(order.units.map(u => u.id)) && value === prior.text) {
            emit(button, 'sent', {state:'sent', id:order.id, label:order.label, recipient:'T3', wake:'push'})
            sessionStorage.setItem(key(), JSON.stringify({ ref:prior.ref, acknowledged:true }))
          }
        }
      }
      report(result.ready, result.nudges)
    } catch { if (active) report(false) }
    finally { polling = false }
  }
  const unit = el => ({ kind: el.dataset.nudgeUnit, id: el.dataset.nudgeUnitId, label: el.dataset.nudgeUnitLabel })
  async function choose(button, action) {
    if (busy) return
    busy = true
    const here = location.href
    try {
      const prior = last()
      const scope = button.closest('[data-nudge-scope]')
      const draft = action === 'mark' ? {
        intent: button.dataset.nudgeSend,
        units: [...scope.querySelectorAll('[data-nudge-unit-selected]')].map(unit),
        text: scope.querySelector('[data-nudge-text]').value.trim(),
      } : null
      const result = await request('stage', { draft, route,
        ref: action === 'review' ? prior?.ref : undefined, previous: prior?.ref })
      if (location.href !== here) throw Error('Preview changed')
      if (action === 'mark') sessionStorage.setItem(key(), JSON.stringify({ ref:result.ref, text:draft.text }))
      const picker = new URL('picker', endpoint)
      picker.hash = result.ref
      location.assign(picker)
    } catch {
      busy = false
      report(false)
      emit(button, 'sent', { state: 'failed', reason: 'bridge' })
      void refresh()
    }
  }
  window.addEventListener('click', event => {
    if (!event.isTrusted || !active) return
    const button = event.target.closest?.('[data-nudge-send],[data-nudge-withdraw],.svp__destination,.svp__reach')
    if (!button || button.disabled) return
    event.preventDefault()
    event.stopImmediatePropagation()
    void choose(button, button.hasAttribute('data-nudge-send') ? 'mark'
      : button.hasAttribute('data-nudge-withdraw') ? 'review' : 'choose')
  }, true)
  document.addEventListener('groundworks-nudge:status-request', refresh)
  document.addEventListener('visibilitychange', refresh)
  window.addEventListener('pageshow', () => { busy = false; void refresh() })
  if (!options.probeOnce) timer = setInterval(refresh, 5000)
  void refresh()
}
