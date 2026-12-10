/**
 * Print desk: a paged document (an HTML string with `@page` rules) shown as sheets on a desk at one scale.
 * Every sheet is labelled "Page n of m · A4, 210 × 297 mm" from its measured size; a sheet that differs
 * from the declared page size is flagged. A CSS selector can be brought into view enlarged.
 *
 *   import { mountPrintDesk, printDeskControls } from '/groundworks/sandbox/print-desk.mjs'
 *   const desk = mountPrintDesk({ html, target: document.querySelector('main') })
 *   mountVariantPicker({ ...fromSession(session), panel: key => ({ title, text, controls: printDeskControls(desk, { key }) }) })
 *
 * Options: `html` (required); `target` (default `document.body`); `zoom` ('fit' — two sheets abreast, at most
 * 100 % — or a number); `focus` (a selector; default the address's `focus` parameter, so a variant's `shot`
 * `?focus=.payment` captures that detail); `focusZoom` (1.25); `focusParam` ('focus'); `page` (the declared size
 * when the document declares none, 'A4'); `pagedjs` (URL of paged.js's polyfill); `timeout` (20000 ms).
 *
 * Pagination. Without `pagedjs` a dependency-free paginator moves whole blocks onto sheets of the declared
 * size, continues containers on the next sheet, honours `break-before`/`break-after: page` and named pages
 * (`page: wide` with `@page wide { size: A3 }`); it never splits a line, image or table row. A block taller
 * than its sheet stays and the sheet is flagged as overflowing. For text fragmentation, running heads and
 * margin boxes the project installs paged.js (MIT, not shipped with Groundworks) and passes its polyfill's URL;
 * it is loaded by URL into the desk's frame, never inlined, because its source contains `</script>`.
 *
 * Export. `print()` opens the frame's print dialog: the browser's "Save as PDF", labelled as such in the panel.
 * A PDF file: `node groundworks/sandbox/capture.mjs <url> <folder> --pdf` writes `<key>.pdf` from the paginated
 * sheets with Playwright, one PDF page per sheet at its own size.
 *
 * `ready` resolves to the report `{ engine, declared, sheets, focus, error }`, also `window.__printDesk.report`.
 * A failure (paged.js missing, timeout) is shown on the desk and in `error`; capture then writes nothing.
 * Browser support: tested in Chromium; a frame of the same origin, `ResizeObserver` and, for sheets of mixed sizes in
 * print, the CSS `page` property are required.
 */
const MM = 96 / 25.4
const TOLERANCE = 0.5
export const PAGE_SIZES = { A3: [297, 420], A4: [210, 297], A5: [148, 210], B4: [250, 353], B5: [176, 250], letter: [215.9, 279.4], legal: [215.9, 355.6], ledger: [279.4, 431.8] }
const UNITS = { mm: 1, cm: 10, q: 0.25, in: 25.4, pt: 25.4 / 72, pc: 25.4 / 6, px: 25.4 / 96 }
const round = (n) => Math.round(n * 10) / 10
const fmt = (n) => String(round(n))

/** A CSS `size` value ('A4', 'A4 landscape', '210mm 297mm', '8.5in 11in') in millimetres, or null for auto/unknown. */
export function parsePageSize(value) {
  let named = null, orientation = null
  const lengths = []
  for (const word of String(value ?? '').trim().split(/\s+/).filter(Boolean)) {
    const lower = word.toLowerCase()
    const key = Object.keys(PAGE_SIZES).find((k) => k.toLowerCase() === lower)
    const length = /^(\d*\.?\d+)(mm|cm|q|in|pt|pc|px)$/i.exec(word)
    if (lower === 'portrait' || lower === 'landscape') orientation = lower
    else if (key && !named) named = key
    else if (length) lengths.push(Number(length[1]) * UNITS[length[2].toLowerCase()])
    else return null
  }
  if (named ? lengths.length : !lengths.length || lengths.length > 2) return null
  let [width, height] = named ? PAGE_SIZES[named] : [lengths[0], lengths[1] ?? lengths[0]]
  if (orientation === 'landscape' && width < height || orientation === 'portrait' && width > height) [width, height] = [height, width]
  return { width: round(width), height: round(height) }
}
export const sameSize = (a, b) => Math.abs(a.width - b.width) <= TOLERANCE && Math.abs(a.height - b.height) <= TOLERANCE

/** The standard name of a measured size: 'A4', 'A3 landscape', or null. */
export function pageName(width, height) {
  for (const [name, [w, h]] of Object.entries(PAGE_SIZES)) {
    if (sameSize({ width, height }, { width: w, height: h })) return name
    if (sameSize({ width, height }, { width: h, height: w })) return `${name} landscape`
  }
  return null
}
const describe = ({ width, height }) => pageName(width, height) ?? `${fmt(width)} × ${fmt(height)} mm`

/** A sheet's label and whether it matches the declared page size. */
export function sheetLabel({ number, total, width, height }, declared) {
  const name = pageName(width, height)
  const matches = !declared || sameSize({ width, height }, declared)
  const text = `Page ${number} of ${total} · ${name ? `${name}, ` : ''}${fmt(width)} × ${fmt(height)} mm${matches ? '' : ` · not the declared ${describe(declared)}`}`
  return { text, matches }
}

/** The document's `@page` rules: its declared default and its named pages, read before anything paginates. */
function pageRules(doc) {
  const pages = {}
  const walk = (rules) => {
    for (const rule of rules) {
      if (rule.cssRules && rule.media && !/\bprint\b|\ball\b/.test(rule.media.mediaText) && rule.media.mediaText) continue
      if (rule.type === 6 /* CSSRule.PAGE_RULE */) {
        const name = rule.selectorText.trim()
        if (name && !/^[a-z_][\w-]*$/i.test(name)) continue
        const entry = pages[name] ??= {}
        const size = parsePageSize(rule.style.getPropertyValue('size') || /size\s*:\s*([^;}]+)/i.exec(rule.cssText)?.[1])
        if (size) entry.size = size
        for (const side of ['Top', 'Right', 'Bottom', 'Left']) if (rule.style[`margin${side}`]) entry[`margin${side}`] = rule.style[`margin${side}`]
      } else if (rule.cssRules) walk(rule.cssRules)
    }
  }
  for (const sheet of doc.styleSheets) { try { walk(sheet.cssRules) } catch { /* a cross-origin sheet declares nothing readable */ } }
  return pages
}

const DESK_CSS = `
@media screen {
  html, body { margin: 0 !important; padding: 0 !important; background: transparent !important; overflow: hidden !important; height: auto !important; min-height: 0 !important; }
  .pd-sheets { display: flex !important; flex-wrap: wrap; align-items: flex-start; justify-content: center;
    gap: calc(48px / var(--pd-zoom, 1)) calc(32px / var(--pd-zoom, 1)) !important; padding: calc(32px / var(--pd-zoom, 1)) calc(32px / var(--pd-zoom, 1)) calc(56px / var(--pd-zoom, 1)) !important;
    width: auto !important; transform: none !important; margin: 0 !important; }
  .pd-sheets > * { position: relative; flex: none !important; }
  .pd-sheet { background: white; box-shadow: 0 0 0 calc(1px / var(--pd-zoom, 1)) rgba(26, 31, 38, .14), 0 calc(6px / var(--pd-zoom, 1)) calc(20px / var(--pd-zoom, 1)) rgba(26, 31, 38, .14); margin: 0 !important; }
  .pagedjs_page.pd-sheet { position: relative; overflow: visible !important; }
  .pd-label { position: absolute; left: 0; top: 100%; margin-top: calc(8px / var(--pd-zoom, 1)); white-space: nowrap;
    font: 500 calc(12px / var(--pd-zoom, 1)) / 1.3 -apple-system, 'Helvetica Neue', sans-serif; letter-spacing: .01em; color: #4a5260; }
  .pd-label[data-mismatch], .pd-label[data-overflow] { color: #b3261e; font-weight: 650; }
}
.pd-sheet { box-sizing: border-box; overflow: hidden; }
.pd-area { height: 100%; overflow: hidden; display: flow-root; }
@media print {
  html, body { margin: 0 !important; padding: 0 !important; background: none !important; }
  .pd-sheets { display: block !important; padding: 0 !important; }
  .pd-label { display: none !important; }
  .pd-slot > .pd-sheet { box-shadow: none !important; break-after: page; }
  .pd-slot:last-child > .pd-sheet { break-after: auto; }
}`
const FORCED = /^(page|always|left|right|recto|verso)$/
const ATOMIC = /^(IMG|SVG|CANVAS|VIDEO|IFRAME|OBJECT|EMBED|TR|PICTURE|MATH)$/i

/** The dependency-free paginator: whole blocks onto sheets, containers continued, forced breaks and named pages honoured. */
function paginate(doc, pages, fallback) {
  const win = doc.defaultView
  const nodes = [...doc.body.childNodes].filter((n) => !(n.nodeType === 1 && /^(SCRIPT|STYLE|TEMPLATE|LINK|NOSCRIPT)$/.test(n.tagName)))
  const root = doc.createElement('div')
  root.className = 'pd-sheets'
  doc.body.append(root)
  const sizes = []
  const open = []
  let area, stack, placed = 0, current = null, forceNext = false, sheet
  const overflows = () => area.scrollHeight > area.clientHeight + 1
  const fresh = (name) => {
    const spec = { ...pages[''], ...(name ? pages[name] : {}) }
    const size = spec.size ?? pages['']?.size ?? fallback
    let index = sizes.findIndex((s) => sameSize(s, size))
    if (index < 0) index = sizes.push(size) - 1
    const slot = doc.createElement('div')
    slot.className = 'pd-slot'
    sheet = doc.createElement('div')
    sheet.className = 'pd-sheet'
    sheet.dataset.pdSize = index
    sheet.style.cssText = `width:${size.width}mm;height:${size.height}mm;padding:${['Top', 'Right', 'Bottom', 'Left'].map((s) => spec[`margin${s}`] ?? '0').join(' ')}`
    area = doc.createElement('div')
    area.className = 'pd-area'
    sheet.append(area)
    slot.append(sheet)
    root.append(slot)
    stack = [area]
    for (const original of open) {
      const shell = original.cloneNode(false)
      shell.removeAttribute('id')
      shell.dataset.pdContinued = ''
      stack.at(-1).append(shell)
      stack.push(shell)
    }
    placed = 0; current = name; forceNext = false
  }
  const place = (node, depth) => {
    const blank = node.nodeType !== 1 && !node.textContent.trim()
    if (blank) { stack.at(-1).append(node); return }
    const style = node.nodeType === 1 ? win.getComputedStyle(node) : null
    const named = style?.page && style.page !== 'auto' ? style.page : depth === 0 ? null : current
    if (named !== current && !placed && !open.length) { sheet.parentElement.remove(); fresh(named) }
    else if (named !== current || (forceNext || (style && FORCED.test(style.breakBefore))) && placed) fresh(named)
    forceNext = false
    const top = stack.at(-1)
    top.append(node)
    if (!overflows()) { placed++; forceNext = !!style && FORCED.test(style.breakAfter); return }
    node.remove()
    const splittable = style && !ATOMIC.test(node.tagName) && !/^inline|^table$/.test(style.display) && !/avoid/.test(style.breakInside)
      && node.children.length && ![...node.childNodes].some((c) => c.nodeType === 3 && c.textContent.trim())
    if (splittable) {
      const shell = node.cloneNode(false)
      top.append(shell)
      if (overflows() && placed) { shell.remove(); fresh(current); stack.at(-1).append(shell) }
      open.push(node); stack.push(shell)
      for (const child of [...node.childNodes]) place(child, depth + 1)
      open.pop(); stack.pop()
    } else {
      if (placed) fresh(current)
      stack.at(-1).append(node)
      placed++
      if (overflows()) sheet.dataset.overflow = ''
    }
    forceNext = !!style && FORCED.test(style.breakAfter)
  }
  fresh(null)
  for (const node of nodes) place(node, 0)
  const css = sizes.map((s, i) => `@page pd-${i} { size: ${s.width}mm ${s.height}mm; margin: 0 } .pd-sheet[data-pd-size="${i}"] { page: pd-${i} }`).join('\n')
  const print = doc.createElement('style')
  print.textContent = `@page { margin: 0 }\n${css}`
  doc.head.append(print)
  return [...root.querySelectorAll('.pd-sheet')]
}

function runPagedJs(win, url) {
  return new Promise((resolve, reject) => {
    win.PagedConfig = { auto: true, after: resolve }
    const script = win.document.createElement('script')
    script.src = new URL(url, document.baseURI).href
    script.onerror = () => reject(new Error(`paged.js did not load from ${url}`))
    win.document.head.append(script)
  })
}

/** Mount the desk. Returns `{ ready, report, zoom, setZoom, focus, print, printableHtml, destroy, frame }`. */
export function mountPrintDesk({ html, target = document.body, zoom = 'fit', focus, focusZoom = 1.25, focusParam = 'focus', page = 'A4', pagedjs, timeout = 20000 } = {}) {
  if (typeof html !== 'string') throw new Error('mountPrintDesk needs html')
  const desk = document.createElement('div')
  desk.className = 'pd-desk'
  desk.style.cssText = 'position:relative;overflow-x:auto;overflow-y:hidden;background:#e4e1dc;min-height:120px'
  const sizer = document.createElement('div')
  sizer.style.cssText = 'position:relative;overflow:hidden;margin:0 auto'
  const frame = document.createElement('iframe')
  frame.title = 'Print document'
  frame.setAttribute('scrolling', 'no')
  frame.style.cssText = 'display:block;border:0;transform-origin:0 0;background:transparent'
  const status = document.createElement('p')
  status.className = 'pd-status'
  status.setAttribute('role', 'status')
  status.style.cssText = 'margin:0;padding:10px 16px;font:500 13px/1.4 -apple-system,"Helvetica Neue",sans-serif;color:#4a5260'
  status.textContent = 'Paginating…'
  const marker = document.createElement('div')
  marker.style.cssText = 'position:absolute;height:1px;pointer-events:none'
  sizer.append(frame, marker)
  desk.append(status, sizer)
  target.append(desk)

  let sheets = [], observer, timer, scale = 1
  const api = { frame, zoom, report: null }
  const layout = () => {
    const doc = frame.contentDocument
    if (!doc?.body || !sheets.length) return
    const avail = desk.clientWidth || 800
    const widest = Math.max(...sheets.map((s) => s.getBoundingClientRect().width))
    scale = api.zoom === 'fit' ? Math.min(1, Math.max(0.1, (avail - 128) / (2 * widest))) : api.zoom
    doc.documentElement.style.setProperty('--pd-zoom', scale)
    const inner = Math.max(avail / scale, widest + 64 / scale)
    frame.style.width = `${inner}px`
    const height = Math.ceil(doc.body.getBoundingClientRect().height)
    frame.style.height = `${height}px`
    frame.style.transform = `scale(${scale})`
    sizer.style.width = `${inner * scale}px`
    sizer.style.height = `${height * scale}px`
  }
  api.setZoom = (value) => { api.zoom = value === 'fit' ? 'fit' : Number(value) || 'fit'; layout() }
  api.focus = (selector, value = focusZoom) => {
    const doc = frame.contentDocument
    let el = null
    try { el = selector ? doc.querySelector(selector) : null } catch { /* reported below */ }
    const result = { selector, found: !!el }
    if (api.report) api.report.focus = result
    if (!el) { status.textContent = `Focus: nothing matches ${selector}`; status.style.display = ''; return result }
    api.setZoom(value)
    const r = el.getBoundingClientRect()
    marker.style.top = `${Math.max(0, r.top * scale - 24)}px`
    marker.style.left = `${r.left * scale}px`
    marker.style.width = `${Math.max(1, r.width * scale)}px`
    marker.scrollIntoView({ block: 'start', inline: 'center' })
    return result
  }
  api.print = () => { frame.contentWindow.focus(); frame.contentWindow.print() }
  /** The paginated sheets as a standalone document, without labels and scripts: what `capture.mjs --pdf` prints. */
  api.printableHtml = () => {
    const clone = frame.contentDocument.documentElement.cloneNode(true)
    clone.querySelectorAll('script, .pd-label').forEach((e) => e.remove())
    const base = frame.contentDocument.createElement('base')
    base.href = document.baseURI
    clone.querySelector('head')?.prepend(base)
    return `<!doctype html>\n${clone.outerHTML}`
  }
  api.destroy = () => { observer?.disconnect(); clearTimeout(timer); desk.remove(); if (window.__printDesk === api) delete window.__printDesk }

  const run = async () => {
    await new Promise((resolve) => { frame.addEventListener('load', resolve, { once: true }); frame.srcdoc = html })
    const doc = frame.contentDocument, win = frame.contentWindow
    await doc.fonts?.ready
    await Promise.all([...doc.images].map((img) => img.decode?.().catch(() => {})))
    const pages = pageRules(doc)
    const declared = pages['']?.size ?? parsePageSize(page)
    let engine = 'built-in'
    const style = doc.createElement('style')
    style.textContent = DESK_CSS
    if (pagedjs) {
      engine = 'paged.js'
      await runPagedJs(win, pagedjs)
      sheets = [...doc.querySelectorAll('.pagedjs_page')]
      doc.querySelector('.pagedjs_pages')?.classList.add('pd-sheets')
      doc.head.append(style)
    } else {
      // Sheet and area boxes must stand before the paginator measures overflow.
      doc.head.append(style)
      sheets = paginate(doc, pages, declared)
    }
    if (!sheets.length) throw new Error('The document produced no sheets')
    const measured = sheets.map((sheet, i) => {
      sheet.classList.add('pd-sheet')
      const r = sheet.getBoundingClientRect()
      const width = round(r.width / MM), height = round(r.height / MM)
      const overflow = sheet.dataset.overflow !== undefined
      const { text, matches } = sheetLabel({ number: i + 1, total: sheets.length, width, height }, declared)
      const label = doc.createElement('div')
      label.className = 'pd-label'
      label.textContent = overflow ? `${text} · content overflows` : text
      if (!matches) label.dataset.mismatch = ''
      if (overflow) label.dataset.overflow = ''
      ;(engine === 'paged.js' ? sheet : sheet.parentElement).append(label)
      return { number: i + 1, width, height, name: pageName(width, height), matches, overflow, label: label.textContent }
    })
    return { engine, declared: { ...declared, name: pageName(declared.width, declared.height) }, sheets: measured, focus: null, error: null }
  }
  api.ready = Promise.race([run(), new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`Pagination did not finish within ${timeout} ms`)), timeout) })])
    .then((report) => {
      clearTimeout(timer)
      api.report = report
      const odd = report.sheets.filter((s) => !s.matches || s.overflow).length
      status.textContent = `${report.sheets.length} ${report.sheets.length === 1 ? 'sheet' : 'sheets'} · declared ${describe(report.declared)}${odd ? ` · ${odd} flagged` : ''}`
      status.style.display = odd ? '' : 'none'
      observer = new ResizeObserver(() => layout())
      observer.observe(desk)
      layout()
      const selector = focus ?? new URLSearchParams(location.search).get(focusParam)
      if (selector) api.focus(selector)
      return report
    }, (error) => {
      clearTimeout(timer)
      api.report = { engine: pagedjs ? 'paged.js' : 'built-in', declared: null, sheets: [], focus: null, error: error.message }
      status.textContent = `Print desk failed: ${error.message}`
      status.style.color = '#b3261e'
      return api.report
    })
  window.__printDesk = api
  return api
}

/** Panel controls for `mountVariantPicker`: scale, optional details to focus, the print dialog and the PDF export command. */
export function printDeskControls(desk, { focuses = [], key } = {}) {
  const controls = [{ kind: 'select', label: 'Scale', value: String(desk.zoom),
    options: [['fit', 'Two sheets abreast'], ['0.5', '50 %'], ['0.75', '75 %'], ['1', '100 %'], ['1.25', '125 %']].map(([value, label]) => ({ value, label })),
    onChange: (value) => desk.setZoom(value) }]
  if (focuses.length) controls.push({ kind: 'select', label: 'Detail', value: '',
    options: [{ value: '', label: 'Whole document' }, ...focuses.map((f) => ({ value: f.selector, label: f.label }))],
    onChange: (value) => value ? desk.focus(value) : desk.setZoom('fit') })
  controls.push({ kind: 'button', label: 'Print dialog (browser "Save as PDF")', onClick: () => desk.print() })
  controls.push({ kind: 'copy', label: 'Copy PDF export command', text: () => `node groundworks/sandbox/capture.mjs '${location.href}' <folder> --pdf${key ? ` --only ${key}` : ''}` })
  return controls
}
