// A mark carries its location in the comment itself so copy, retry and withdrawal use the same draft.
function selectorFor(element) {
  const doc = element.ownerDocument
  const parts = []
  for (let node = element; node && node !== doc.body; node = node.parentElement) {
    if (node.id) {
      const id = `#${CSS.escape(node.id)}`
      if (doc.querySelectorAll(id).length === 1) { parts.unshift(id); break }
    }
    const tag = CSS.escape(node.localName)
    const siblings = Array.from(node.parentElement.children).filter(other => other.localName === node.localName)
    parts.unshift(siblings.length > 1 ? `${tag}:nth-of-type(${siblings.indexOf(node) + 1})` : tag)
  }
  return parts[0]?.startsWith('#') ? parts.join(' > ') : ['body', ...parts].join(' > ')
}

const compact = (value, limit) => (value ?? '').replace(/\s+/g, ' ').trim().slice(0, limit)

export function elementReference(element) {
  const tag = element.localName
  const visible = element.closest('input, textarea, select, [contenteditable]') ? '' : element.innerText
  const label = compact(element.getAttribute('aria-label') || element.getAttribute('alt') || visible, 70)
  const view = element.ownerDocument.defaultView
  const style = view.getComputedStyle(element)
  const details = [`display ${style.display}`, `font ${style.fontSize}`]
  if (style.gap !== 'normal') details.push(`gap ${style.gap}`)
  return {
    label: label ? `${tag} “${label}”` : tag,
    location: `${view.location.pathname} · ${selectorFor(element).slice(0, 500)} · ${details.join(', ')}`,
  }
}

function overlay(doc, style) {
  const node = doc.createElement('span')
  node.setAttribute('aria-hidden', 'true')
  Object.assign(node.style, { position: 'fixed', pointerEvents: 'none', zIndex: '2147483647' }, style)
  node.hidden = true
  doc.body.append(node)
  return node
}

export function showElementNumber(element, number) {
  const doc = element.ownerDocument
  const view = doc.defaultView
  const badge = overlay(doc, {
    borderRadius: '50%', minWidth: '22px', height: '22px', padding: '0 4px', boxSizing: 'border-box',
    textAlign: 'center', color: '#231800', background: '#ffba59', font: '700 13px/22px system-ui',
  })
  badge.textContent = number
  const sync = () => {
    const rect = element.getBoundingClientRect()
    badge.hidden = !element.isConnected || !rect.width || !rect.height || rect.bottom < 0 || rect.top >= view.innerHeight
      || rect.right < 0 || rect.left >= view.innerWidth
    if (!badge.hidden) {
      badge.style.left = `${Math.max(0, rect.left)}px`
      badge.style.top = `${Math.max(0, rect.top - 10)}px`
    }
  }
  view.addEventListener('scroll', sync, true)
  view.addEventListener('resize', sync)
  sync()
  return () => { view.removeEventListener('scroll', sync, true); view.removeEventListener('resize', sync); badge.remove() }
}

export function pickSandboxElement(doc, { ignore, mark, cancel }) {
  const view = doc.defaultView
  const listeners = new AbortController()
  const options = { capture: true, signal: listeners.signal }
  const outline = overlay(doc, { border: '2px solid #ffba59', borderRadius: '3px', boxSizing: 'border-box' })
  const stop = () => { listeners.abort(); outline.remove() }
  const target = event => {
    const node = event.composedPath().find(part => part instanceof view.Element)
    if (!node || ignore(node) || ['html', 'body', 'iframe'].includes(node.localName)) return null
    // Shadow internals are addressed by their host so the selector resolves in this document.
    const element = node.getRootNode() === doc ? node : event.target
    return element.closest('button, a[href], [role="button"]') ?? element
  }
  const hover = event => {
    const rect = target(event)?.getBoundingClientRect()
    outline.hidden = !rect
    if (rect) Object.assign(outline.style, {
      left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, height: `${rect.height}px`,
    })
  }
  const intercept = event => {
    if (!event.isTrusted || event.button !== 0) return
    const node = target(event)
    if (!node) return
    if (event.type !== 'pointerdown' || event.pointerType !== 'touch') event.preventDefault()
    event.stopImmediatePropagation()
    if (event.type === 'click') mark(node)
  }
  view.addEventListener('pointermove', hover, options)
  view.addEventListener('pointerout', () => { outline.hidden = true }, options)
  for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'])
    view.addEventListener(type, intercept, options)
  view.addEventListener('keydown', event => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopImmediatePropagation(); cancel(); return }
    if (event.key === 'Enter' && target(event)) { event.preventDefault(); event.stopImmediatePropagation(); mark(target(event)) }
  }, options)
  if (view !== window) view.addEventListener('pagehide', cancel, options)
  return stop
}
