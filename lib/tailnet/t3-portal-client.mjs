// Loaded only in the authenticated portal, never from a preview's own origin.
;(() => {
  const query = new URLSearchParams(location.search)
  const ref = query.get('draft')
  const source = URL.parse(query.get('previewOrigin'))
  const openingWindow = window.opener
  const key = 'groundworks-t3-draft:' + ref
  let payload = null
  try { payload = JSON.parse(sessionStorage.getItem(key) ?? 'null') } catch { /* wait for the originating page */ }
  let accept
  const draftReady = payload ? Promise.resolve(payload) : new Promise(resolve => { accept = resolve })
  if (!payload && openingWindow && source?.protocol === 'https:' && source.hostname === location.hostname && source.port !== location.port) {
    const receive = event => {
      if (event.source !== openingWindow || event.origin !== source.origin || event.data?.type !== 'nudge-t3-draft' ||
          event.data.ref !== ref || URL.parse(event.data.payload?.url)?.origin !== source.origin) return
      payload = event.data.payload
      sessionStorage.setItem(key, JSON.stringify(payload))
      window.removeEventListener('message', receive)
      window.opener = null
      accept(payload)
    }
    window.addEventListener('message', receive)
    openingWindow.postMessage({ type: 'nudge-t3-ready', ref }, source.origin)
  }
  globalThis.__nudgeT3Transport = async (action, fields) => {
    let timer
    try {
      const draft = await Promise.race([
        draftReady, new Promise(resolve => { timer = setTimeout(() => resolve(null), 5000) }),
      ])
      if (!draft) return { error: 'Open the T3 picker from your preview to send this mark.' }
      const response = await fetch('action', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, redirect: 'error',
        signal: AbortSignal.timeout(16_000), body: JSON.stringify({ action, preview: draft.url, ...fields, ...(action === 'send' && { payload: draft, replaces: draft.replaces }) }),
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) return { error: data.error ?? 'Private bridge request failed.' }
      if (action === 'withdraw' && data.withdrawn) {
        draft.submissionId = crypto.randomUUID().replaceAll('-', '')
        draft.replaces = fields.id
        sessionStorage.setItem(key, JSON.stringify(draft))
      }
      return { ...data, prompt: draft.text, url: draft.url }
    } finally { clearTimeout(timer) }
  }
})()
