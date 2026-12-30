// Marks on the result: a spot, what applies to it, and the words the agent reads. See docs/groundworks/sandbox.md.
// The comment's text is the only record of the marks, so copying, sending, reloading and pulling an order back all
// carry them. parseComment and commentText are that text; mountMarks is the toolbar, the marks and the bubble.
import { icon as lucideSvg } from './icons.mjs'

/** The words one order holds; the Nudge bridge keeps no more. */
export const COMMENT_LIMIT = 4000
export const VERDICTS = {
  keep: { label: 'Keep', word: 'KEEP', color: '#6fcf9f', icon: 'check', hint: 'Why? (optional)' },
  change: { label: 'Change', word: 'CHANGE', color: '#ffba59', icon: 'pencil', hint: 'What should be different here?' },
  move: { label: 'Move', word: 'MOVE', color: '#94c0ea', icon: 'arrow-right', hint: 'Anything else? (optional)' },
  remove: { label: 'Remove', word: 'REMOVE', color: '#f59282', icon: 'x', hint: 'Why? (optional)' },
}

// ── the text ──
const HEAD = /^\[([A-Z]+) #(\d{1,6})\] (?:(KEEP|CHANGE|MOVE|REMOVE) )?(.+)$/
const PLACE = /^ {2}(Element|Area): (.+)$/
const TARGET = /^ {2}To: (left of|right of|above|below) (.+) · (.+)$/
const FRAME = /^x (-?[\d.]+)% y (-?[\d.]+)% w ([\d.]+)% h ([\d.]+)%$/

/** The comment and its marks, read back from the text of an order. Text that is no complete reference stays a comment. */
export function parseComment(text = '') {
  const lines = text.split('\n'), words = [], marks = []
  for (let i = 0; i < lines.length; i++) {
    const head = HEAD.exec(lines[i])
    let at = i + 1
    while (head && at < lines.length && !PLACE.test(lines[at]) && !HEAD.test(lines[at])) at++
    const place = head && PLACE.exec(lines[at] ?? '')
    if (!place) { words.push(lines[i]); continue }
    const [, label, first = ''] = /^(.*?)(?: —(?: (.*))?)?$/.exec(head[4])
    // References from before the verdicts carry none: they asked for a change.
    const verdict = Object.keys(VERDICTS).find(id => VERDICTS[id].word === head[3]) ?? 'change'
    const mark = { key: head[1].toLowerCase(), n: Number(head[2]), verdict, label,
      note: [first, ...lines.slice(i + 1, at).map(line => line.replace(/^ {1,4}/, ''))].join('\n').trim(),
      kind: place[1].toLowerCase(), where: place[2] }
    const to = verdict === 'move' && TARGET.exec(lines[at + 1] ?? '')
    if (to) { mark.to = { side: to[1], label: to[2], selector: to[3] }; at++ }
    if (marks.some(other => other.n === mark.n)) mark.n = nextNumber(marks)
    marks.push(mark)
    i = at
  }
  return { words: marks.length ? words.join('\n').replace(/\n{3,}/g, '\n\n').trim() : text, marks }
}

/** The text of an order: the comment, then one block per mark. */
export function commentText(words, marks) {
  if (!marks.length) return words
  const blocks = marks.map(mark => {
    // Later lines of a note stand deeper than the lines that say where, so neither is taken for the other.
    const note = mark.note.trim().split('\n').map((line, i) => i && line.trim() ? `    ${line}` : line.trim()).join('\n')
    const to = mark.to ? `\n  To: ${mark.to.side} ${mark.to.label} · ${mark.to.selector}` : ''
    return `[${mark.key.toUpperCase()} #${mark.n}] ${VERDICTS[mark.verdict].word} ${mark.label}${note ? ` — ${note}` : ''}\n  ${mark.kind === 'area' ? 'Area' : 'Element'}: ${mark.where}${to}`
  })
  return [words.trim(), ...blocks].filter(Boolean).join('\n\n')
}
const nextNumber = marks => 1 + Math.max(0, ...marks.map(mark => mark.n))

/** An order in one line: its comment and how many spots it marks. */
export function briefly(text) {
  const { words, marks } = parseComment(text)
  return marks.length ? [words, `${marks.length} ${marks.length === 1 ? 'spot' : 'spots'} marked`].filter(Boolean).join(' · ') : text
}

// ── where a mark points ──
function selectorFor(element) {
  const doc = element.ownerDocument
  const parts = []
  for (let node = element; node && node !== doc.body; node = node.parentElement) {
    if (node.id) {
      const id = `#${CSS.escape(node.id)}`
      if (doc.querySelectorAll(id).length === 1) { parts.unshift(id); break }
    }
    const tag = CSS.escape(node.localName)
    const siblings = Array.from(node.parentElement?.children ?? [node]).filter(other => other.localName === node.localName)
    parts.unshift(siblings.length > 1 ? `${tag}:nth-of-type(${siblings.indexOf(node) + 1})` : tag)
  }
  return parts[0]?.startsWith('#') ? parts.join(' > ') : ['body', ...parts].join(' > ')
}

// The marks of the text's own grammar do not come from the page's words.
const compact = (value, limit) => (value ?? '').replace(/\s+/g, ' ').replace(/[“”]/g, '"').replace(/—/g, '–').trim().slice(0, limit)
export function labelOf(element, limit = 70) {
  const visible = element.closest('input, textarea, select, [contenteditable]') ? '' : element.innerText
  const label = compact(element.getAttribute('aria-label') || element.getAttribute('alt') || visible, limit)
  return label ? `${element.localName} “${label}”` : element.localName
}
const pagePath = path => path.replace(/index\.html$/, '')

export function elementReference(element) {
  const view = element.ownerDocument.defaultView
  const style = view.getComputedStyle(element)
  const details = [`display ${style.display}`, `font ${style.fontSize}`]
  if (style.gap !== 'normal') details.push(`gap ${style.gap}`)
  return { kind: 'element', label: labelOf(element), where: `${view.location.pathname} · ${selectorFor(element)} · ${details.join(', ')}` }
}

/** An element's box; a page root whose content is all taken out of the flow still has the window's height. */
function boxOf(element) {
  const box = element.getBoundingClientRect()
  if (box.width && box.height || element !== element.ownerDocument.body) return box
  const view = element.ownerDocument.defaultView
  return new DOMRect(box.left, box.top, box.width || view.innerWidth, box.height || view.innerHeight)
}

/** A dragged frame keeps its place in the smallest element around it, and names what lies inside. */
export function areaReference(rect, doc, ignore = () => false) {
  const children = node => [...node.children].filter(child => !ignore(child))
  // An element the frame was drawn around is what it marks, not where it lies.
  const within = box => rect.width * rect.height < .85 * box.width * box.height && box.left <= rect.left + 4 && box.right >= rect.right - 4 && box.top <= rect.top + 4 && box.bottom >= rect.bottom - 4
  let anchor = doc.body
  for (let next = anchor; next;) { anchor = next; next = next.localName !== 'svg' && children(next).find(child => within(child.getBoundingClientRect())) }
  const inside = []
  const collect = node => {
    for (const child of children(node)) {
      const box = child.getBoundingClientRect()
      const common = Math.max(0, Math.min(box.right, rect.right) - Math.max(box.left, rect.left)) * Math.max(0, Math.min(box.bottom, rect.bottom) - Math.max(box.top, rect.top))
      if (!common) continue
      if (common / (box.width * box.height) > .7) inside.push(child)
      else if (child.localName !== 'svg') collect(child)
    }
  }
  if (anchor.localName !== 'svg') collect(anchor)
  const box = boxOf(anchor), percent = value => `${Math.round(value * 1000) / 10}%`
  const root = selectorFor(anchor)
  const covers = inside.slice(0, 3).map(selectorFor).map(path => path.startsWith(`${root} > `) ? path.slice(root.length + 3) : path)
  return { kind: 'area',
    label: inside.length ? `area with ${inside.slice(0, 2).map(node => labelOf(node, 40)).join(', ')}${inside.length > 2 ? ` and ${inside.length - 2} more` : ''}` : `area in ${labelOf(anchor, 40)}`,
    where: `${doc.defaultView.location.pathname} · ${root} · x ${percent((rect.left - box.left) / box.width)} y ${percent((rect.top - box.top) / box.height)} w ${percent(rect.width / box.width)} h ${percent(rect.height / box.height)}${covers.length ? ` · covers ${covers.join(' | ')}` : ''}` }
}

const query = (doc, selector) => { try { return doc.querySelector(selector) } catch { return null } }
/** The element a mark points at and its box on the page, or null when it is not there. */
function locate(mark, doc) {
  const [path, selector, frame] = mark.where.split(' · ')
  if (pagePath(path) !== pagePath(doc.defaultView.location.pathname)) return null
  const element = query(doc, selector)
  if (!element) return null
  const box = boxOf(element), part = mark.kind === 'area' && FRAME.exec(frame ?? '')
  if (!box.width || !box.height) return null
  if (!part) return { element, box }
  const [x, y, w, h] = part.slice(1).map(value => Number(value) / 100)
  return { element, box: new DOMRect(box.left + x * box.width, box.top + y * box.height, w * box.width, h * box.height) }
}
/** Whether a scrolling part of the page has moved the box out of its sight. */
function scrolledAway(element, box) {
  const { body, defaultView } = element.ownerDocument
  for (let node = element.parentElement; node && node !== body; node = node.parentElement) {
    if (defaultView.getComputedStyle(node).overflow === 'visible') continue
    const clip = node.getBoundingClientRect()
    if (box.bottom <= clip.top || box.top >= clip.bottom || box.right <= clip.left || box.left >= clip.right) return true
  }
  return false
}

// ── what a person reads ──
const kinds = { a: 'link', h1: 'heading', h2: 'heading', h3: 'heading', h4: 'heading', h5: 'heading', h6: 'heading', img: 'image', svg: 'drawing', p: 'text', span: 'text',
  strong: 'text', b: 'text', em: 'text', small: 'text', article: 'card', section: 'section', aside: 'side area', nav: 'navigation', ul: 'list', ol: 'list', dl: 'list', li: 'list item',
  div: 'block', input: 'field', textarea: 'text field', select: 'selection' }
const inner = label => label.replace(/“.*?”|[a-z][a-z0-9-]*/g, part => Object.hasOwn(kinds, part) ? kinds[part] : part)
const spoken = label => inner(label).replace(/^./, first => first.toUpperCase())
const esc = value => String(value ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])
const icon = (name, size = 16) => lucideSvg(name).replace('<svg', `<svg width="${size}" height="${size}" aria-hidden="true" focusable="false"`)
const ALT_C = typeof navigator !== 'undefined' && /Mac|iP/.test(navigator.platform) ? '⌥C' : 'Alt+C'
const AWAY_KEY = 'sandbox-variant-picker:marks-away'

export const MARK_STYLE = `
.svp-mk { position: fixed; z-index: 1; top: var(--svp-h, 0px); left: var(--svp-w, 0px); right: 0; bottom: 0; overflow: hidden; pointer-events: none; font-size: 13px;
  --mk: #ffba59; --mk-dark: #1d1503; transition: left 260ms cubic-bezier(.2,0,0,1); }
html.svp-resizing .svp-mk { transition: none; }
.svp[data-phone][data-open] .svp-mk { display: none; }
.svp :is(.svp-mk, .svp-mk-list) [hidden] { display: none; }
.svp-mk :is(button, .svp-mk__bubble) { pointer-events: auto; }
.svp-mk p { margin: 0; }
.svp-mk__dock { position: absolute; left: 12px; right: 12px; bottom: calc(16px + env(safe-area-inset-bottom, 0px)); display: grid; justify-items: center; gap: 8px; }
.svp-mk__tip { padding: 5px 11px; border-radius: 8px; background: var(--svp-deep); color: var(--svp-ink); text-align: center; box-shadow: 0 2px 10px rgba(14,19,24,.3); }
.svp-mk__tip:empty { display: none; }
.svp-mk__bar { display: flex; max-width: 100%; background: var(--svp-bg); border-radius: 10px; box-shadow: 0 0 0 1px color-mix(in srgb, var(--svp-ink) 14%, transparent), 0 1px 2px rgba(14,19,24,.3), 0 8px 22px rgba(14,19,24,.32); }
.svp .svp-mk__tool { display: inline-flex; align-items: center; justify-content: center; gap: 8px; flex: none; min-width: 42px; height: 42px; padding: 0; font-weight: 500; white-space: nowrap; }
.svp .svp-mk__tool--named { padding: 0 14px 0 12px; }
.svp .svp-mk__tool + .svp-mk__tool { border-left: 1px solid var(--svp-rule); }
.svp .svp-mk__tool:first-child { border-radius: 10px 0 0 10px; }
.svp .svp-mk__tool:last-child { border-radius: 0 10px 10px 0; }
.svp .svp-mk__tool:hover { background: var(--svp-bg-2); }
.svp .svp-mk__tool[aria-pressed="true"] { background: var(--svp-ink); color: var(--svp-bg); }
.svp .svp-mk__tool:disabled { color: var(--svp-faint); cursor: default; background: none; }
.svp-mk__hover, .svp-mk__band, .svp-mk__spot { position: absolute; border-radius: 4px; }
.svp-mk__hover, .svp-mk__spot { box-shadow: 0 0 0 2px var(--mk), 0 0 0 3px rgba(29,21,3,.55); }
.svp-mk__hover span { position: absolute; left: -2px; bottom: calc(100% + 4px); max-width: 340px; overflow: hidden; text-overflow: ellipsis; padding: 2px 8px; border-radius: 6px; background: var(--mk-dark); color: #fff; font-size: 12px; white-space: nowrap; }
.svp-mk__hover[data-under] span { bottom: auto; top: calc(100% + 4px); }
.svp-mk__hover[data-aim] { box-shadow: 0 0 0 1px #35607f; }
.svp-mk__band { border: 2px dashed #b06a00; background: rgba(255,186,89,.2); }
.svp-mk__spot[data-kind="area"] { box-shadow: none; outline: 2px dashed #b06a00; background: color-mix(in srgb, var(--mk) 14%, transparent); }
.svp-mk__spot[data-verdict="remove"] { background: repeating-linear-gradient(135deg, rgba(200,60,40,.28) 0 2px, transparent 2px 9px); }
.svp .svp-mk__num { display: inline-flex; align-items: center; justify-content: center; gap: 3px; flex: none; min-width: 24px; height: 24px; padding: 0 6px; border-radius: 12px; background: var(--mk); color: var(--mk-dark, #1d1503); font-weight: 700; font-size: 13px; line-height: 1; font-variant-numeric: tabular-nums; }
.svp-mk__spot .svp-mk__num { position: absolute; box-shadow: 0 0 0 1.5px var(--mk-dark), 0 2px 6px rgba(14,19,24,.35); }
.svp-mk__arrows { position: absolute; inset: 0; width: 100%; height: 100%; fill: none; stroke: #24658f; stroke-width: 2.5; stroke-linecap: round; stroke-linejoin: round; }
.svp-mk__bubble { position: absolute; width: 320px; max-width: calc(100% - 16px); display: grid; gap: 9px; padding: 12px; border-radius: 12px; background: var(--svp-bg); box-shadow: 0 0 0 1px color-mix(in srgb, var(--svp-ink) 14%, transparent), 0 10px 30px rgba(14,19,24,.4); }
.svp-mk__what { min-width: 0; color: var(--svp-ink-2); overflow-wrap: anywhere; }
.svp-mk__what b { font-weight: 600; color: var(--svp-ink); }
.svp-mk__verdicts { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
.svp .svp-mk__verdicts button { display: flex; align-items: center; gap: 7px; height: 34px; padding: 0 10px; border-radius: 8px; box-shadow: inset 0 0 0 1px var(--svp-rule); }
.svp-mk__verdicts svg { color: var(--mk); }
.svp .svp-mk__verdicts button:hover { background: var(--svp-bg-2); }
.svp .svp-mk__verdicts button[aria-pressed="true"] { background: var(--mk); color: var(--mk-dark); font-weight: 600; box-shadow: none; }
.svp-mk__verdicts button[aria-pressed="true"] svg { color: inherit; }
.svp .svp-mk__bubble textarea { width: 100%; min-height: 58px; max-height: 180px; padding: 8px 10px; border-radius: 8px; border: 1px solid var(--svp-rule); background: var(--svp-deep); color: var(--svp-ink); font: inherit; font-size: 13px; line-height: 1.4; resize: none; field-sizing: content; }
.svp .svp-mk__bubble textarea:focus { outline: none; border-color: var(--svp-ink-3); }
.svp .svp-mk__bubble textarea::placeholder { color: var(--svp-ink-3); opacity: 1; }
.svp-mk__foot { display: flex; justify-content: space-between; align-items: center; }
.svp .svp-mk__quiet { display: inline-flex; align-items: center; gap: 6px; height: 32px; padding: 0 8px; margin-left: -8px; border-radius: 7px; color: var(--svp-ink-2); }
.svp .svp-mk__quiet:hover { background: var(--svp-bg-2); color: var(--svp-ink); }
.svp .svp-mk__done { height: 32px; padding: 0 14px; border-radius: 8px; background: var(--svp-ink); color: var(--svp-bg); font-weight: 600; }
/* the marks as a list, in the drawer that sends them */
.svp-mk-list { display: grid; gap: 6px; min-width: 0; font-size: 13px; }
.svp-mk-list[hidden] { display: none; }
.svp-mk-list ol { display: grid; gap: 2px; margin: 0; padding: 0; list-style: none; }
.svp-mk-list li { display: flex; align-items: flex-start; gap: 4px; min-width: 0; }
.svp .svp-mk-list__go { flex: 1; min-width: 0; display: flex; align-items: flex-start; gap: 9px; padding: 4px; margin-left: -4px; border-radius: 8px; text-align: left; }
.svp .svp-mk-list__go:hover { background: color-mix(in srgb, var(--svp-ink) 7%, transparent); }
.svp-mk-list .svp-mk__what { flex: 1; padding-top: 2px; }
.svp-mk-list q { display: block; color: var(--svp-ink); quotes: none; white-space: pre-wrap; }
.svp .svp-mk-list__x { flex: none; display: grid; place-items: center; width: 28px; height: 28px; margin-top: 2px; padding: 0; border-radius: 6px; color: var(--svp-ink-3); }
.svp .svp-mk-list__x:hover { background: color-mix(in srgb, var(--svp-ink) 10%, transparent); color: var(--svp-ink); }
.svp-mk-list summary { padding: 2px 0; cursor: pointer; color: var(--svp-ink-2); font-size: 12px; }
.svp-mk-list pre { max-height: 180px; margin: 6px 0 0; overflow: auto; padding: 9px 10px; border-radius: 8px; background: var(--svp-bg); color: var(--svp-ink-2); font: 11.5px/1.5 var(--svp-mono); white-space: pre-wrap; overflow-wrap: anywhere; }
.svp .svp-mk-list__clear { justify-self: start; padding: 2px 6px; margin-left: -6px; border-radius: 6px; font-size: 12px; color: var(--svp-ink-3); }
.svp .svp-mk-list__clear:hover { color: var(--svp-ink); background: color-mix(in srgb, var(--svp-ink) 8%, transparent); }
.svp[data-phone] .svp-mk__bubble textarea { font-size: 16px; }
.svp[data-phone] :is(.svp-mk__verdicts button, .svp-mk__quiet, .svp-mk__done) { height: 44px; }
.svp[data-phone] .svp-mk__tool { min-width: 44px; height: 46px; }
.svp[data-phone] .svp-mk__tool--named { padding: 0 10px; }
.svp[data-phone] .svp-mk__tool--named svg { display: none; }
.svp[data-phone] .svp-mk__spot .svp-mk__num::before { content: ''; position: absolute; inset: -10px; }
.svp[data-phone] .svp-mk-list__x { width: 44px; height: 44px; }
.svp[data-phone] :is(.svp-mk-list__clear, .svp-mk-list summary) { min-height: 44px; display: flex; align-items: center; }
@media (prefers-reduced-motion: reduce) { .svp-mk { transition: none; } }
`

/**
 * The toolbar on the result. Everything it draws lies in the bar, over the page or stage frame, so the page's own
 * document stays as it is; only the pointer and a few keys are listened to there.
 * `host`: view() → { doc, key, frame } or { problem }, phone(), busy(), save(), choose(key), visit(key), proceed(), pressed(on).
 */
export function mountMarks(bar, host) {
  const words = bar.querySelector('.svp__send-text'), carrier = bar.querySelector('[data-nudge-text]'), list = bar.querySelector('.svp-mk-list')
  const layer = document.createElement('div')
  layer.className = 'svp-mk'
  layer.innerHTML = `<svg class="svp-mk__arrows" aria-hidden="true"></svg><div class="svp-mk__spots"></div>
    <div class="svp-mk__hover" hidden><span></span></div><div class="svp-mk__band" hidden></div>
    <div class="svp-mk__dock"><p class="svp-mk__tip" role="status"></p><div class="svp-mk__bar" role="toolbar" aria-label="Mark the result"></div></div>
    <div class="svp-mk__bubble" role="dialog" aria-label="Comment on the spot" hidden></div>`
  bar.append(layer)
  const part = name => layer.querySelector(`.svp-mk__${name}`)
  const arrows = part('arrows'), spots = part('spots'), frameEl = part('hover'), band = part('band'), dock = part('dock'), tip = part('tip'), tools = part('bar'), bubble = part('bubble')

  let marks = [], past = []
  let doc = null, key = null, frame = null, problem = ''
  let tool = false, hidden = false, away = false
  /** The number of the open bubble; the mark whose target is asked for, with the verdict it had. */
  let openN = null, aiming = null, pending = null
  let hover = null, deepest = null, drag = null, swallow = false, touch = false
  /** Whether the pointer moved over the page since the last typing: arrows then change what it points at, not the caret. */
  let pointed = false
  try { away = localStorage.getItem(AWAY_KEY) === '1' } catch { /* private mode */ }

  const of = n => marks.find(mark => mark.n === Number(n))
  const mine = () => marks.filter(mark => mark.key === key)
  /** Repaints one part; the control that had the focus keeps it. */
  const painted = new WeakMap()
  const fill = (element, html) => {
    if (painted.get(element) === html) return
    painted.set(element, html)
    const held = element.contains(document.activeElement) ? document.activeElement.dataset.mk : null
    element.innerHTML = html
    if (held) element.querySelector(`[data-mk="${held}"]`)?.focus({ preventScroll: true })
  }

  // ── the text ──
  const text = () => commentText(words.value, marks)
  const store = () => { carrier.value = text(); host.save(); paintList() }
  /** Whether an edit still fits one order; shortening always does. */
  const fits = () => { const now = text().length; return now <= COMMENT_LIMIT || now <= carrier.value.length }
  const full = 'The comment is full. Shorten it or send it first.'
  let wordsBefore = ''
  const onWords = () => {
    if (!fits()) { words.value = wordsBefore; host.say(full); return }
    wordsBefore = words.value; pointed = false; store()
  }
  words.addEventListener('input', onWords)
  const load = value => {
    const read = parseComment(value)
    words.value = wordsBefore = read.words; marks = read.marks; past = []
    if (openN !== null && !of(openN)) openN = null
    aiming = null; carrier.value = value
    paint()
  }

  // ── painting ──
  const describe = mark => `<b>${VERDICTS[mark.verdict].label}</b> ${esc(spoken(mark.label))}${mark.to ? ` <b>${mark.to.side}</b> ${esc(inner(mark.to.label))}` : ''}`
  const number = mark => `style="--mk:${VERDICTS[mark.verdict].color}"`
  const button = (act, label, glyph, { named = false, title = label, off = false, pressed } = {}) =>
    `<button type="button" class="svp-mk__tool${named ? ' svp-mk__tool--named' : ''}" data-mk="${act}" title="${title}"${named ? '' : ` aria-label="${label}"`}${pressed === undefined ? '' : ` aria-pressed="${pressed}"`}${off ? ' disabled' : ''}>${glyph ? icon(glyph, 17) : ''}${named ? `<span>${label}</span>` : ''}</button>`
  const paintTools = () => {
    dock.hidden = away || (host.phone() && !tip.textContent && !tool && !aiming && openN === null && !mine().length)
    fill(tools, button('tool', 'Mark a spot', 'square-dashed-mouse-pointer', { named: true, title: `Mark a spot (${ALT_C})`, pressed: tool })
      + button('undo', 'Undo', 'undo-2', { off: !past.length })
      + button('hide', hidden ? 'Show the marks' : 'Hide the marks', hidden ? 'eye-off' : 'eye', { off: !mine().length })
      + (marks.length ? button('proceed', host.phone() ? 'Continue' : 'Continue to send', '', { named: true, title: 'Continue to send' }) : '')
      + button('away', `Put the tools away (${ALT_C} brings them back)`, 'x'))
    host.pressed(tool)
  }
  const paintSpots = () => {
    fill(spots, hidden || away ? '' : mine().map(mark => `<div class="svp-mk__spot" data-n="${mark.n}" data-kind="${mark.kind}" data-verdict="${mark.verdict}" ${number(mark)}><button type="button" class="svp-mk__num" data-mk="open:${mark.n}" title="${esc(spoken(mark.label))}" aria-label="Spot ${mark.n}: ${VERDICTS[mark.verdict].label} ${esc(spoken(mark.label))}">${icon(VERDICTS[mark.verdict].icon, 13)}${mark.n}</button></div>`).join(''))
    sync()
  }
  const paintBubble = () => {
    const mark = of(openN)
    bubble.hidden = !mark || !!aiming || hidden || away
    if (bubble.hidden) { painted.delete(bubble); bubble.replaceChildren(); return }
    fill(bubble, `<p class="svp-mk__what">${describe(mark).replace(/^<b>.*?<\/b> /, '')}</p>
      <div class="svp-mk__verdicts" role="group" aria-label="What applies to this spot?">${Object.entries(VERDICTS).map(([id, verdict]) => `<button type="button" data-mk="verdict:${id}" aria-pressed="${mark.verdict === id}" style="--mk:${verdict.color}">${icon(verdict.icon, 15)}${verdict.label}</button>`).join('')}</div>
      <textarea rows="2" aria-label="Comment on spot ${mark.n}" placeholder="${VERDICTS[mark.verdict].hint}"></textarea>
      <div class="svp-mk__foot"><button type="button" class="svp-mk__quiet" data-mk="remove:${mark.n}">${icon('trash-2', 15)}Delete mark</button><button type="button" class="svp-mk__done" data-mk="close">Done</button></div>`)
    const field = bubble.querySelector('textarea')
    if (field.value !== mark.note) field.value = mark.note
    sync()
  }
  const paintList = () => {
    list.hidden = !marks.length
    if (list.hidden) { painted.delete(list); list.replaceChildren(); return }
    const several = new Set(marks.map(mark => mark.key)).size > 1
    const reading = list.querySelector('details')?.open
    fill(list, `<ol>${marks.map(mark => `<li><button type="button" class="svp-mk-list__go" data-mk="visit:${mark.n}" title="Show this spot"><span class="svp-mk__num" ${number(mark)}>${icon(VERDICTS[mark.verdict].icon, 12)}${mark.n}</span><span class="svp-mk__what">${several ? `<span class="svp__key">${esc(mark.key)}</span> ` : ''}${describe(mark)}${mark.note.trim() ? `<q>${esc(mark.note.trim())}</q>` : ''}</span></button><button type="button" class="svp-mk-list__x" data-mk="remove:${mark.n}" aria-label="Delete mark ${mark.n}" title="Delete mark">${icon('x', 14)}</button></li>`).join('')}</ol>
      <details><summary>What the agent reads</summary><pre>${esc(carrier.value)}</pre></details>
      <button type="button" class="svp-mk-list__clear" data-mk="clear">Delete all marks</button>`)
    if (reading) list.querySelector('details').open = true
  }
  const paint = () => { paintTools(); paintSpots(); paintList(); paintBubble() }

  /** Marks follow the page while it scrolls, reflows or the bar changes its width: at most once per picture. */
  let raf = 0
  const soon = () => { raf ||= requestAnimationFrame(() => { raf = 0; sync() }) }
  /** From the shown document's coordinates to the layer's. */
  const placing = () => {
    const home = layer.getBoundingClientRect(), at = frame?.getBoundingClientRect()
    const dx = (at ? at.left + frame.clientLeft : 0) - home.left, dy = (at ? at.top + frame.clientTop : 0) - home.top
    return { home, put: box => new DOMRect(box.left + dx, box.top + dy, box.width, box.height) }
  }
  const cover = (element, box) => Object.assign(element.style, { left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px` })
  const arrow = (from, goal, side) => {
    const [x, y, w, h] = side === 'left of' || side === 'right of' ? [side === 'left of' ? goal.left - 6 : goal.right + 6, goal.top, 0, goal.height]
      : [goal.left, side === 'above' ? goal.top - 6 : goal.bottom + 6, goal.width, 0]
    const x1 = from.left + from.width / 2, y1 = from.top + from.height / 2, x2 = x + w / 2, y2 = y + h / 2
    const angle = Math.atan2(y2 - y1, x2 - x1), end = turn => `${x2 - 11 * Math.cos(angle + turn)} ${y2 - 11 * Math.sin(angle + turn)}`
    return `<path d="M${x} ${y}l${w} ${h}" stroke-width="4"/><path d="M${x1} ${y1}L${x2} ${y2}M${end(.5)}L${x2} ${y2}L${end(-.5)}"/>`
  }
  const sync = () => {
    if (!doc?.defaultView || (!spots.firstChild && !aiming && bubble.hidden)) { arrows.replaceChildren(); return }
    const { home, put } = placing(), badges = []
    let lines = ''
    for (const spot of spots.children) {
      const mark = of(spot.dataset.n), found = mark && locate(mark, doc)
      spot.hidden = !found || scrolledAway(found.element, found.box)
      if (spot.hidden) continue
      const box = put(found.box)
      cover(spot, box)
      // Numbers of spots that share a corner stand side by side.
      let left = Math.max(2 - box.left, -13)
      const top = Math.max(2 - box.top, -13)
      while (badges.some(([x, y]) => Math.abs(x - box.left - left) < 26 && Math.abs(y - box.top - top) < 22)) left += 34
      badges.push([box.left + left, box.top + top])
      Object.assign(spot.firstChild.style, { left: `${left}px`, top: `${top}px` })
      const goal = mark.to && query(doc, mark.to.selector)?.getBoundingClientRect()
      if (goal?.width && !(aiming?.n === mark.n && hover)) lines += arrow(box, put(goal), mark.to.side)
    }
    const source = aiming && hover && locate(of(aiming.n), doc)
    if (source) lines += arrow(put(source.box), put(hover.node.getBoundingClientRect()), hover.side)
    arrows.innerHTML = lines
    // A repaint of the marks may come before the bubble of a deleted one has closed.
    if (bubble.hidden || !of(openN)) return
    const found = locate(of(openN), doc), w = bubble.offsetWidth, h = bubble.offsetHeight, gap = 10
    // An on-screen keyboard covers the foot of the window without making it smaller.
    const seen = window.visualViewport, foot = Math.min(home.height, seen ? seen.offsetTop + seen.height - home.top : home.height)
    const floor = foot - h - (foot < home.height ? 8 : 76)
    let x = (home.width - w) / 2, y = floor
    if (found) {
      const box = put(found.box), beside = box.right + gap + w < home.width - 8
      x = beside ? box.right + gap : Math.min(Math.max(8, box.left), home.width - w - 8)
      y = beside ? box.top : box.bottom + gap <= floor ? box.bottom + gap : box.top - h - gap
    }
    Object.assign(bubble.style, { left: `${x}px`, top: `${Math.max(8, Math.min(y, floor))}px` })
  }

  // ── the tool ──
  const say = message => { tip.textContent = message }
  const hint = () => say(aiming ? `${touch ? 'Tap' : 'Click'} the target near the side where it should go. Esc cancels.`
    : tool ? touch || host.phone() ? 'Tap an element, or drag a frame around an area.' : 'Click an element, or drag a frame around an area. ↑ takes the element around it.' : '')
  // The cursor says that a press marks; on a touch screen the finger draws instead of scrolling.
  let cursor = null
  const point = () => {
    cursor?.remove(); cursor = null
    if (!doc?.head || (!tool && !aiming)) return
    cursor = doc.createElement('style')
    cursor.textContent = 'body, body :not(.svp, .svp *, .svp-menu, .svp-menu *) { cursor: crosshair !important; touch-action: none !important; -webkit-user-select: none !important; user-select: none !important; }'
    doc.head.append(cursor)
  }
  /** Leaves the search for a target; the verdict from before it stands again. */
  const dropAim = () => { if (aiming && of(aiming.n)) of(aiming.n).verdict = aiming.before; aiming = null }
  const unhover = () => { hover = deepest = null; frameEl.hidden = band.hidden = true; if (aiming) soon() }
  const setAway = on => { away = on; try { if (on) localStorage.setItem(AWAY_KEY, '1'); else localStorage.removeItem(AWAY_KEY) } catch { /* private mode */ } }
  const use = on => {
    if (on) {
      attach()
      if (host.busy()) return
      setAway(false); hidden = false
    }
    tool = on && !problem; dropAim(); drag = null
    point(); unhover(); hint(); if (on && problem) say(problem)
    paintTools(); paintSpots(); paintBubble()
  }
  const rest = () => { openN = null; if (tool || aiming || drag) use(false); else { say(''); paintTools(); paintBubble() } }
  const open = n => {
    openN = Number(n); hidden = false; setAway(false)
    paintTools(); paintSpots(); paintBubble()
    if (!touch) bubble.querySelector('textarea')?.focus({ preventScroll: true })
  }
  const close = () => {
    const back = bubble.contains(document.activeElement) && openN
    openN = null; paintTools(); paintBubble()
    if (back) spots.querySelector(`[data-mk="open:${back}"]`)?.focus({ preventScroll: true })
  }
  const add = spot => {
    const mark = { key, n: nextNumber(marks), verdict: 'change', note: '', ...spot }
    if (commentText(words.value, [...marks, mark]).length > COMMENT_LIMIT) { say(full); return }
    marks.push(mark); past.push({ added: mark.n })
    store(); host.choose(key)
    if (touch) use(false)
    open(mark.n)
  }
  const drop = gone => {
    marks = marks.filter(mark => !gone.includes(mark))
    if (gone.some(mark => mark.n === openN)) openN = null
    if (gone.some(mark => mark.n === aiming?.n)) { aiming = null; point(); hint() }
    store(); paint()
  }
  const endAim = () => { const { n } = aiming; aiming = null; point(); unhover(); hint(); store(); paint(); open(n) }
  const aim = () => {
    const mark = of(aiming.n)
    const before = mark.to
    mark.to = { side: hover.side, label: labelOf(hover.node), selector: selectorFor(hover.node) }
    if (!fits()) { mark.to = before; mark.verdict = aiming.before; endAim(); say(full); return }
    endAim()
  }
  const acts = {
    tool: () => use(!tool),
    undo: () => {
      const step = past.pop()
      if (step?.added) drop([of(step.added)].filter(Boolean))
      else if (step) { marks = [...marks, ...step.gone].sort((a, b) => a.n - b.n); store(); paint() }
    },
    hide: () => { const on = !hidden; use(false); hidden = on; openN = null; paint() },
    away: () => { use(false); openN = null; setAway(true); paint() },
    proceed: () => { rest(); for (const k of new Set(marks.map(mark => mark.key))) host.choose(k); host.proceed() },
    remove: n => { const mark = of(n); if (mark) { past.push({ gone: [mark] }); drop([mark]) } },
    clear: () => { past.push({ gone: marks }); drop(marks) },
    open, close,
    verdict: id => {
      const mark = of(openN)
      if (!mark) return
      const before = mark.verdict
      if (id === 'move') { mark.verdict = id; aiming = { n: mark.n, before }; point(); hint(); paint(); return }
      mark.verdict = id; delete mark.to
      store(); paint(); if (!touch) bubble.querySelector('textarea')?.focus({ preventScroll: true })
    },
    visit: n => {
      pending = Number(n)
      if (!host.visit(of(n).key)) { pending = null; host.say('This variant is no longer in the session.'); return }
      reveal()
    },
  }
  /** Opens the mark asked for in the list once its variant shows. */
  const reveal = () => {
    const mark = of(pending)
    if (!mark || !doc || mark.key !== key) return
    pending = null
    const found = locate(mark, doc)
    if (found && (found.box.bottom < 0 || found.box.top > doc.defaultView.innerHeight || scrolledAway(found.element, found.box))) found.element.scrollIntoView({ block: 'center' })
    open(mark.n)
    if (!found) say('This spot is not on the page right now.')
  }
  layer.addEventListener('input', event => {
    event.stopPropagation(); pointed = false
    const mark = of(openN), before = mark?.note
    if (!mark) return
    mark.note = event.target.value
    if (!fits()) { mark.note = event.target.value = before; say(full); return }
    store(); soon()
  })
  /** The bar gives every click on its own controls here first. */
  const onClick = target => {
    const control = target.closest('[data-mk]')
    if (!control) return false
    const [act, value] = control.dataset.mk.split(':')
    acts[act](value)
    return true
  }

  // ── pointing at the result ──
  const outside = node => !node || bar.contains(node) || !!node.closest('.svp-menu, #__groundworks-nudge-host')
  const canMark = node => !!node && !outside(node) && !['html', 'body', 'iframe'].includes(node.localName)
  const own = node => !!aiming && of(aiming.n)?.kind === 'element' && !!locate(of(aiming.n), doc)?.element.contains(node)
  const showHover = () => {
    const box = placing().put(hover.node.getBoundingClientRect())
    frameEl.hidden = false; frameEl.toggleAttribute('data-aim', !!aiming); frameEl.toggleAttribute('data-under', box.top < 30)
    cover(frameEl, box)
    frameEl.firstChild.textContent = aiming ? `${hover.side} ${inner(labelOf(hover.node, 42))}` : spoken(labelOf(hover.node, 42))
    if (aiming) soon()
  }
  const over = (node, event) => {
    if (!canMark(node) || own(node)) { unhover(); return }
    if (node !== deepest) {
      deepest = node
      // The parts of a button, a link or a drawing belong to the whole, as a person means it; ↓ reaches the part.
      const whole = node.closest('button, a[href], [role="button"]') ?? node.closest('svg') ?? node
      hover = { node: whole, inner: whole === node ? [] : [node], side: 'below' }
    }
    if (aiming && event) {
      const box = hover.node.getBoundingClientRect()
      const near = { 'left of': event.clientX - box.left, 'right of': box.right - event.clientX, above: event.clientY - box.top, below: box.bottom - event.clientY }
      hover.side = Object.keys(near).sort((a, b) => near[a] - near[b])[0]
    }
    showHover()
  }
  const widen = up => {
    if (up && canMark(hover.node.parentElement)) { hover.inner.push(hover.node); hover.node = hover.node.parentElement }
    else if (!up && hover.inner.length) hover.node = hover.inner.pop()
    showHover()
  }
  const take = event => { if (event.cancelable) event.preventDefault(); event.stopImmediatePropagation() }
  /** The press that marked still brings a click, unless its touchend is held back; neither belongs to the page. */
  let swallowTimer = 0
  const swallowClick = () => { swallow = true; clearTimeout(swallowTimer); swallowTimer = setTimeout(() => { swallow = false }, 400) }
  const onPointer = event => {
    if (!event.isTrusted) return
    const node = event.target?.nodeType === 1 ? event.target : null
    if (swallow && !/^(pointer|touchstart|touchmove)/.test(event.type)) { take(event); if (event.type === 'click' || event.type === 'touchend') swallow = false; return }
    if (!tool && !aiming) { if (event.type === 'pointerdown' && openN !== null && !outside(node)) close(); return }
    if (!drag && outside(node)) { if (event.type === 'pointermove') unhover(); return }
    if (event.type === 'touchstart' || event.type === 'touchmove') { event.stopImmediatePropagation(); return }
    const rect = drag && event.type.startsWith('pointer') && new DOMRect(Math.min(drag.x, event.clientX), Math.min(drag.y, event.clientY), Math.abs(event.clientX - drag.x), Math.abs(event.clientY - drag.y))
    if (event.type === 'pointermove') {
      event.stopImmediatePropagation()
      if (!drag) { pointed = true; over(node, event); return }
      if (event.pointerId !== drag.id) return
      if (!aiming && Math.hypot(rect.width, rect.height) > 8) drag.moved = true
      if (drag.moved) { frameEl.hidden = true; band.hidden = false; cover(band, placing().put(rect)) }
      return
    }
    take(event)
    if (event.type === 'pointerdown' && event.button === 0 && !drag) {
      touch = event.pointerType === 'touch'
      drag = { id: event.pointerId, x: event.clientX, y: event.clientY, moved: false }
      if (touch) over(node, event)
    }
    if (event.type === 'pointercancel') { drag = null; unhover() }
    if (event.type === 'pointerup' && drag?.id === event.pointerId) {
      const { moved } = drag
      drag = null; swallowClick()
      if (aiming) { over(node, event); if (hover) aim(); return }
      const picked = hover?.node
      unhover()
      if (moved) { if (rect.width > 6 && rect.height > 6) add(areaReference(rect, doc, outside)) } else if (picked) add(elementReference(picked))
    }
  }
  /** Whether a key belonged to the marks; the caller then keeps it from the page. */
  const onKey = event => {
    const target = event.target?.nodeType === 1 ? event.target : null, inBar = !!target && bar.contains(target)
    if (event.altKey && !event.ctrlKey && !event.metaKey && event.code === 'KeyC') { if (!event.repeat) use(!tool); return true }
    if (event.key === 'Escape') {
      if (drag) { drag = null; swallowClick(); unhover() }
      else if (aiming) { of(aiming.n).verdict = aiming.before; endAim() }
      else if (openN !== null) close()
      else if (tool) use(false)
      else return false
      return true
    }
    if (event.altKey || event.ctrlKey || event.metaKey) return false
    if (event.key === 'Enter' && inBar && target.matches('.svp-mk__bubble textarea') && !event.shiftKey && !event.isComposing) { close(); return true }
    if (!tool && !aiming) return false
    const side = { ArrowUp: 'above', ArrowDown: 'below', ArrowLeft: 'left of', ArrowRight: 'right of' }[event.key]
    if (hover && side && (!inBar || pointed) && (aiming || /Up|Down/.test(event.key))) { if (aiming) { hover.side = side; showHover() } else widen(event.key === 'ArrowUp'); return true }
    if (event.key !== 'Enter' || inBar || (!canMark(target) && !hover)) return false
    if (!aiming) { const node = hover?.node ?? target; unhover(); touch = false; add(elementReference(node)) }
    // The first Enter points at the focused element, arrows choose its side, the next Enter confirms.
    else if (hover) aim(); else over(target)
    return true
  }

  // ── the document on show ──
  let listeners = null, observers = []
  const attach = () => {
    const view = host.view()
    frame = view.frame ?? null; problem = view.problem ?? ''
    if (view.doc === doc && view.key === key) { soon(); return }
    detach()
    doc = view.doc ?? null; key = view.key ?? null
    const shown = doc?.defaultView
    if (!shown) return
    listeners = new AbortController()
    const { signal } = listeners
    for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'mousedown', 'mouseup', 'click', 'dblclick']) shown.addEventListener(type, onPointer, { capture: true, signal })
    shown.addEventListener('touchend', onPointer, { capture: true, passive: false, signal })
    for (const type of ['touchstart', 'touchmove']) shown.addEventListener(type, onPointer, { capture: true, passive: true, signal })
    doc.documentElement.addEventListener('pointerleave', () => { if (!drag) unhover() }, { signal })
    // The bar hears the keys of its own window; those in a frame reach only that frame.
    if (shown !== window) shown.addEventListener('keydown', event => { if (onKey(event)) take(event) }, { capture: true, signal })
    if (shown !== window) shown.addEventListener('pagehide', () => { rest(); detach() }, { signal })
    shown.addEventListener('scroll', () => { if (hover && !aiming) unhover(); soon() }, { capture: true, passive: true, signal })
    for (const type of ['resize', 'transitionend', 'animationend', 'load']) shown.addEventListener(type, soon, { capture: true, signal })
    const sizes = new shown.ResizeObserver(soon); sizes.observe(doc.documentElement); sizes.observe(doc.body)
    const changes = new shown.MutationObserver(records => { if (records.some(record => !bar.contains(record.target))) soon() })
    changes.observe(doc.documentElement, { childList: true, subtree: true, attributes: true, characterData: true })
    observers = [sizes, changes]
  }
  const detach = () => {
    listeners?.abort(); listeners = null
    for (const observer of observers) observer.disconnect()
    observers = []; cursor?.remove(); cursor = null; doc = key = null
  }
  const refresh = () => { attach(); paintTools(); paintSpots(); paintBubble(); reveal() }
  const home = new ResizeObserver(soon); home.observe(layer)
  addEventListener('resize', soon); window.visualViewport?.addEventListener('resize', soon)

  return {
    onClick, onKey, rest, refresh, load,
    text: () => carrier.value,
    start: () => { touch = false; use(!tool) },
    destroy: () => {
      detach(); cancelAnimationFrame(raf); clearTimeout(swallowTimer); home.disconnect()
      removeEventListener('resize', soon); window.visualViewport?.removeEventListener('resize', soon)
      words.removeEventListener('input', onWords); layer.remove()
    },
  }
}
