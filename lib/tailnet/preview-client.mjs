// Private pages load this module from their own preview. The HTTPS entrance
// authenticates the device user and maps the Origin port to a live worktree.
export async function activate(port) {
  if (window !== top || globalThis.__nudgePreview) return
  const endpoint = 'https://' + location.hostname + ':' + port + '/_app-nudge'
  let recipient = null
  const request = (action, fields = {}) => fetch(endpoint, {
    method: 'POST', credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(4500),
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action, recipient, path: location.pathname + location.search + location.hash, ...fields }),
  })
  // Keep the extension's storage and screenshot identity out of the page.
  const key = name => 'groundworks.preview.' + name
  const storage = {
    async get(name, callback) {
      const result = name ? { [name]: JSON.parse(sessionStorage.getItem(key(name)) ?? 'null') ?? undefined } : {}
      callback?.(result)
      return result
    },
    async set(values) {
      for (const [name, value] of Object.entries(values)) sessionStorage.setItem(key(name), JSON.stringify(value))
    },
    async remove(name) { sessionStorage.removeItem(key(name)) },
  }
  let update, pending = false, previous
  async function refresh() {
    if (pending || document.hidden) return
    pending = true
    try {
      const url = location.href
      const toolbar = document.querySelector('#__groundworks-nudge-host')?.shadowRoot?.querySelector('.pill')
      const response = await request('status', { visible: !!toolbar?.getClientRects().length })
      if (!response.ok) throw Error('Preview unavailable')
      const status = await response.json()
      if (url !== location.href) return
      recipient = status.recipient
      if (!update) {
        await Promise.all(['styles.js', 'vendor/finder.js'].map(file => import('./' + file)))
        await import('./content.js')
      }
      const signature = JSON.stringify([url, status])
      if (update && previous !== signature) {
        update({ ...status, pins: status.pins.map(pin => ({ ...pin, url })) })
        previous = signature
      }
    } catch {
      recipient = null
      previous = null
      update?.(null)
    } finally { pending = false }
  }
  function openT3() {
    const ref = crypto.randomUUID().replaceAll('-', '')
    const portal = new URL('/_groundworks-t3/t3-picker.html', endpoint)
    portal.search = new URLSearchParams({ draft: ref, previewOrigin: location.origin })
    const popup = window.open(portal.href, '_blank', 'popup,width=540,height=640')
    if (!popup) return null
    let acknowledged = false
    let payload
    const deliver = () => {
      if (!acknowledged || !payload || popup.closed) return
      popup.postMessage({ type: 'nudge-t3-draft', ref, payload }, portal.origin)
      cleanup()
    }
    const receive = event => {
      if (event.source !== popup || event.origin !== portal.origin ||
          event.data?.type !== 'nudge-t3-ready' || event.data.ref !== ref) return
      acknowledged = true
      deliver()
    }
    const cleanup = () => { clearTimeout(timer); window.removeEventListener('message', receive) }
    const timer = setTimeout(cleanup, 15_000)
    window.addEventListener('message', receive)
    return {
      submit(draft) { payload = draft; deliver() },
      close() { cleanup(); popup.close() },
    }
  }
  globalThis.__nudgePreview = {
    openT3,
    get recipient() { return recipient },
    storage, request, subscribe(listener) { update = listener },
    async submit(payload) {
      if (!recipient || payload.recipient !== recipient || payload.url !== location.href) return { ok: false, error: 'preview_unavailable' }
      const response = await request('send', { payload })
      if (!response.ok) return { ok: false, error: response.status === 412 ? 'preview_unavailable' : 'delivery_pending' }
      const receipt = await response.json()
      void refresh()
      return receipt
    },
  }
  document.addEventListener('visibilitychange', refresh)
  window.addEventListener('focus', refresh)
  setInterval(refresh, 2500)
  await refresh()
}
