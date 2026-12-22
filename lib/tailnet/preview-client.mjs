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
  globalThis.__nudgePreview = {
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
