// Docked variant picker for sandbox sessions. Portable source; see docs/groundworks/sandbox.md.
import { icon as lucideSvg } from './icons.mjs'
import { briefly, MARK_STYLE, mountMarks } from './element-mark.mjs'
import { safeLink, sandboxId } from './session.mjs'
export { sandboxId }
function ensureFonts() {
  if (document.getElementById('groundworks-sandbox-fonts')) return;
  const link = document.createElement('link'); link.id = 'groundworks-sandbox-fonts'; link.rel = 'stylesheet';
  link.href = new URL('./fonts.css', import.meta.url).href; document.head.append(link);
}

/*
 * WHY IT LOOKS LIKE THIS. Choosing a variant is a tool for the person judging the experiment, not part of the
 * result. So the picker is a dark bar BESIDE the page — the page moves aside, nothing of it is covered — and never
 * in the app's own chrome. It says what it is and whose it is: a bold "Sandbox", then the session's title (and,
 * where known, the short id of the agent session that runs it). Folded, it is a narrow rail of mini thumbnails.
 *
 * ROUNDS AND VARIANTS. Rounds stand newest first in a gliding segmented control; five stand, older ones open from
 * "Older" in a speech bubble with what each asked. Under the strip, one line says what the shown round asked; then
 * its variants, each with a 16:10 thumbnail, its letter, its name and a short description.
 *
 * CHOOSING. Shift-click a variant, or the box on its thumbnail, to choose it for the agent; the choice spans rounds
 * and stays for the tab. The send drawer at the bar's foot takes what should change and gives the choice on as a
 * Groundworks Nudge (`data-nudge-send`, `round`, `final` or `reject`); a dark drawer then follows each order —
 * stored, at the agent, done — and pulls an open one back to change it. Without Nudge the choice is copied as one
 * line for the chat. There is no side-by-side comparison.
 *
 * THE BAR NEVER RELOADS. A plain click repaints in place where the experiment passes
 * `onSelect`; any other variant opens on the stage, a frame beside the bar, while the address moves along. The page
 * opened is the page itself, so tools that run in the top frame only (Nudge) keep working there; `frameHost` shells
 * show every variant on the stage and never run the experiment themselves.
 *
 * MARKING. A small toolbar on the result marks a spot, an element or a dragged area, and asks what applies to it: keep,
 * change, move or remove. The marks travel as text in the comment (element-mark.mjs), so they need no Nudge.
 *
 * ON A PHONE there is no room beside the result. The bar is one dark line on top that names the variant and steps
 * through its round; everything else stands behind its menu button, over the whole window. The result always shows on
 * the stage there, so a mobile design has a viewport of its own.
 *
 * Inside a frame (the stage) and on `?svp=off` (the thumbnail capture) there is no bar; the variants are still
 * announced, and a framed page reports its panel to the bar and answers its controls and reset.
 */

/** The picker's options for one page of a session; add `thumbs`, `onReset` and the like. */
export const fromSession = (s, page = '')=>
  ({ variants: s.variants, param: s.param, session: s.title, sandbox: s.id, title: s.heading, rounds: s.rounds, ready: s.ready, history: s.history, frameHost: s.frameHost, page })

const roundOf = (v)=> v.round ?? 1
/** Whether a variant is chosen on this page (and not linked to another one). */
const onPage = (v, page = '')=> !v.href && (v.page ?? '') === page

/**
 * The chosen variant's key, from the address. Without one (or an unknown one, or one that lives elsewhere):
 * the first variant of the LATEST round that lives on this page — where the experiment stands.
 */
export function currentVariant(variants, param = 'variante', search= location.search, page = ''){
  const q = new URLSearchParams(search)
  const here = variants.filter((x) => onPage(x, page))
  const asked = here.find((x) => q.get(x.param ?? param) === x.key)
  if (asked) return asked.key
  const routed = here.filter(v => v.route && [...new URLSearchParams(v.route)].every(([k, value]) => q.get(k) === value))
    .sort((a, b) => [...new URLSearchParams(b.route)].length - [...new URLSearchParams(a.route)].length)
  if (routed.length) return routed[0].key
  if (!here.length) return ''
  const latest = Math.max(...here.map(roundOf))
  return here.find((x) => roundOf(x) === latest)?.key ?? ''
}

/** The rounds that hold variants, earliest first. */
export const roundsOf = (variants)=> [...new Set(variants.map(roundOf))].sort((a, b) => a - b)

/** The variants of THIS page in timeline order — round by round, earliest first. */
export const stepOrder = (variants, page = '')=>
  variants.filter((v) => onPage(v, page)).sort((a, b) => roundOf(a) - roundOf(b))

/**
 * The link to a variant: its own page (`href`), or its page with its parameter set — other parameters kept, so a
 * choice made on one page travels to the next. Use the variant's declared fragment in place of the previous
 * page's hash. `base` is the current address, `page` this page.
 */
export function variantHref(v, param = 'variante', base= location.href, page = '', own= [], variants= []){
  if (v.href) return new URL(safeLink(v.href), sessionBase(base, page)).href
  const u = new URL(base)
  if (!onPage(v, page)) {
    // To another page: this page's own choices (`own`, its page-specific parameters) stay behind, the rest travels.
    const there = new URL(safeLink(v.page || './'), sessionBase(base, page))
    there.search = u.search
    for (const p of own) if (p !== (v.param ?? param)) there.searchParams.delete(p)
    u.href = there.href
  }
  for (const route of variants) for (const key of new URLSearchParams(route.route ?? '').keys()) u.searchParams.delete(key)
  for (const [key, value] of new URLSearchParams(v.route ?? '')) u.searchParams.set(key, value)
  u.searchParams.set(v.param ?? param, v.key)
  u.hash = v.shot?.startsWith('#') ? v.shot : ''
  return u.pathname + u.search + u.hash
}

export function sessionBase(base, page = '') {
  const u = new URL(base); u.search = ''; u.hash = '';
  return new URL(page ? '../'.repeat(page.split('/').length - 1) || './' : './', u);
}

/**
 * The round strip: newest first. Up to six stand; beyond six the five newest stand and the rest go behind "Older"
 * (a lone round there would be a detour). A single round needs no strip.
 */
export function roundStrip(rounds) {
  const newest = [...new Set(rounds)].sort((a, b) => b - a)
  if (newest.length < 2) return { standing: [], older: [] }
  const standing = newest.length > 6 ? newest.slice(0, 5) : newest
  return { standing, older: newest.slice(standing.length) }
}

/** Shift-click or the box: a variant not chosen joins the choice at its end, a chosen one leaves it; unknown keys never join. */
export function toggleChoice(chosen, key, keys) {
  if (chosen.includes(key)) return chosen.filter((k) => k !== key)
  return keys.includes(key) ? [...chosen, key] : chosen
}

/** ↑ ↓ in the list: the next variant of the round from the focused one; null at the end. Outside the round it starts at an end. */
export function stepRound(roundKeys, from, dir) {
  let i = roundKeys.indexOf(from)
  if (i < 0) i = dir > 0 ? -1 : roundKeys.length
  return roundKeys[i + dir] ?? null
}

/** The folder a sandbox is served from: `/sandbox/<folder>/…`. */
export const sandboxFolder = (pathname)=> /(?:^|\/)sandbox\/([^/]+)\//.exec(pathname)?.[1] ?? null
/** What the send buttons ask of the agent (Groundworks Nudge `data-nudge-send`); the sandbox skill says what each does. */
export const SEND_INTENTS = [{ id: 'round', label: 'Develop further' }, { id: 'final', label: 'Final' }, { id: 'reject', label: 'Reject' }]
const COPY_LABELS = { round: 'Copy for chat', final: 'Copy final choice', reject: 'Copy rejection' }

const FOLD_KEY = 'sandbox-variant-picker:folded'
const WIDTH_KEY = 'sandbox-variant-picker:width'
const esc = (s)=> String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])
const ic = (name, size = 14)=> lucideSvg(name).replace('<svg', `<svg width="${size}" height="${size}" aria-hidden="true" focusable="false"`)

/** The bar's width open and folded. */
const W = 480
const RAIL = 64
const MIN_W = 300
const FOLD_AT = 200
/** Where a side bar leaves no room for the result: a phone, upright or on its side, or a window as narrow as one. There
 *  the bar is a dark top bar with everything else behind it, and the result gets a viewport of its own below. */
export const PHONE = '(max-width: 759px), (max-height: 500px) and (pointer: coarse)'
const TOP = 'calc(52px + env(safe-area-inset-top, 0px))'
const maxW = ()=> Math.max(MIN_W, Math.min(820, Math.round(innerWidth * 0.6)))
const clampW = w=> Math.round(Math.min(maxW(), Math.max(MIN_W, w)))
const CHOSEN_KEY = 'sandbox-variant-picker:chosen:'
const GONE_KEY = 'sandbox-variant-picker:orders-gone:'

/* The midnight look, on Groundworks sandbox tokens with literal fallbacks. */
const STYLE = `
@view-transition { navigation: auto; }
.svp { view-transition-name: groundworks-sandbox-bar; }
::view-transition-old(groundworks-sandbox-bar), ::view-transition-new(groundworks-sandbox-bar) { animation: none; mix-blend-mode: normal; }
.svp__diagnostic { padding: 10px 18px; font: 11px/1.4 var(--svp-sans); color: var(--svp-ink-3); }
.svp[data-folded] .svp__diagnostic { padding: 10px 4px; font-size: 10px; overflow-wrap: anywhere; }
/* The stage: a variant that cannot repaint in place opens in a frame beside the bar, so the bar never reloads; the
   page's own result steps out of sight meanwhile. A frame still loading stays hidden; the one asked for last shows. */
.svp-host { position: fixed; top: var(--svp-h, 0px); left: var(--svp-w, ${W}px); width: calc(100% - var(--svp-w, ${W}px)); height: calc(100% - var(--svp-h, 0px)); border: 0;
  margin: 0; padding: 0; background: white; z-index: 2147481000; visibility: hidden; transition: left 260ms cubic-bezier(.2,0,0,1), width 260ms cubic-bezier(.2,0,0,1); }
.svp-host[data-on] { visibility: visible; }
html.svp-hosting body > :not(.svp):not(.svp-host):not(.svp-menu) { display: none !important; }
html.svp-hosting, html.svp-hosting body { overflow: hidden !important; }
html.svp-resizing .svp-host { pointer-events: none; transition: none; }
html[data-svp-loading]::after { content: ''; position: fixed; z-index: 2147482001; top: var(--svp-h, 0px); left: var(--svp-w, ${W}px); right: 0; height: 2px;
  background: linear-gradient(90deg, transparent, var(--groundworks-sandbox-accent-on-midnight, #D67866) 40%, var(--groundworks-sandbox-accent-on-midnight, #D67866) 60%, transparent);
  background-size: 50% 100%; background-repeat: no-repeat; animation: svp-load 1.1s linear infinite; }
@keyframes svp-load { from { background-position: -50% 0; } to { background-position: 150% 0; } }
.svp__down { margin: 0 12px 10px; padding: 7px 10px; border-radius: 8px; font: 12px/1.4 var(--svp-sans); color: var(--svp-ink);
  background: color-mix(in srgb, var(--svp-pick) 26%, transparent); box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--svp-pick) 60%, transparent); }
.svp__down[hidden] { display: none; }

.svp, .svp-menu { --svp-ink: var(--groundworks-sandbox-on-midnight, #FAF9F8); --svp-ink-2: var(--groundworks-sandbox-on-midnight-2, rgba(250,249,248,.78));
  --svp-ink-3: var(--groundworks-sandbox-on-midnight-3, rgba(250,249,248,.55)); --svp-faint: var(--groundworks-sandbox-on-midnight-faint, rgba(250,249,248,.35));
  --svp-bg: var(--groundworks-sandbox-midnight, #1A1F26); --svp-bg-2: var(--groundworks-sandbox-midnight-2, #2A3038); --svp-deep: var(--groundworks-sandbox-midnight-deep, #0E1318);
  --svp-rule: var(--groundworks-sandbox-rule-on-midnight, #3A4250);
  --svp-accent: var(--groundworks-sandbox-accent, #BB4A32); --svp-accent-deep: var(--groundworks-sandbox-accent-deep, #7C2512);
  --svp-pick: var(--groundworks-sandbox-accent-on-midnight, #D67866); --svp-paper: var(--groundworks-sandbox-paper, #FAF9F8); --svp-slow: 260ms; --svp-fast: 120ms; --svp-ease: cubic-bezier(.2,0,0,1);
  --svp-sans: var(--groundworks-font-sans, 'Groundworks Nudge Sans', -apple-system, 'Helvetica Neue', sans-serif);
  --svp-mono: var(--groundworks-font-mono, 'Groundworks Nudge Mono', ui-monospace, Menlo, monospace);
  font-weight: 365; font-style: normal; text-align: left; text-transform: none; letter-spacing: normal; line-height: 1.4; }
/* the page moves aside: the bar's width is its left margin */
html.svp-docked { padding-left: var(--svp-w, ${W}px) !important; transition: padding-left 260ms cubic-bezier(.2,0,0,1); }
.svp { position: fixed; left: 0; top: 0; bottom: 0; z-index: 2147482000; width: var(--svp-w, ${W}px); display: flex; flex-direction: column;
  background: var(--svp-bg); border-right: 1px solid var(--svp-bg-2); color: var(--svp-ink); font-family: var(--svp-sans);
  transition: width var(--svp-slow) var(--svp-ease); }
.svp, .svp *, .svp *::before, .svp *::after, .svp-menu, .svp-menu * { box-sizing: border-box; }
.svp :where(button), .svp-menu :where(button) { font: inherit; color: inherit; background: none; border: 0; cursor: pointer; }
.svp :where(button, a):focus-visible, .svp-menu :where(button):focus-visible { outline: 2px solid color-mix(in srgb, var(--svp-ink) 60%, transparent); outline-offset: -2px; }
.svp .svp-sr { position: absolute; width: 1px; height: 1px; margin: -1px; padding: 0; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; border: 0; }
/* head: whose it is, then the fold */
.svp__head { display: flex; align-items: center; gap: 2px; height: 52px; padding: 0 8px 0 18px; flex: none; }
.svp__who { display: grid; align-content: center; gap: 2px; margin-right: auto; min-width: 0; }
.svp__name-line { display: flex; align-items: baseline; gap: 7px; min-width: 0; white-space: nowrap; overflow: hidden; }
.svp__kind { flex: none; font-size: 13px; font-weight: 590; letter-spacing: .01em; color: var(--svp-ink); }
.svp .svp__id { display: flex; align-items: center; gap: 6px; justify-self: start; max-width: 100%; padding: 3px 6px; border-radius: 6px; color: var(--svp-ink-2); font-size: 11px; }
.svp .svp__id span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.svp .svp__id:hover { background: color-mix(in srgb, var(--svp-ink) 8%, transparent); color: var(--svp-ink); }
.svp__session { min-width: 0; font-size: 12.5px; color: var(--svp-ink-3); overflow: hidden; text-overflow: ellipsis; }
.svp__agent { flex: none; font-family: var(--svp-mono); font-size: 10px; color: var(--svp-faint); }
.svp .svp__fold { flex: none; display: inline-grid; place-items: center; width: 30px; height: 30px; border-radius: 8px; color: var(--svp-ink-3); }
.svp .svp__fold:hover { background: color-mix(in srgb, var(--svp-ink) 9%, transparent); color: var(--svp-ink); }
/* the rounds: a gliding segmented control, newest first */
.svp__rounds { padding: 0 14px; flex: none; }
.svp .svp__seg { position: relative; display: inline-flex; max-width: 100%; height: 30px; padding: 2px; border: 1px solid var(--svp-bg-2); border-radius: 8px; background: var(--svp-deep); }
.svp__glide { position: absolute; top: 2px; bottom: 2px; left: 0; width: 0; border-radius: 6px; background: var(--svp-bg-2); box-shadow: 0 1px 2px rgba(0,0,0,.4), 0 0 0 1px var(--svp-rule); pointer-events: none; }
.svp__seg[data-glide] .svp__glide { transition: transform var(--svp-slow) var(--svp-ease), width var(--svp-slow) var(--svp-ease); }
.svp .svp__opt { position: relative; z-index: 1; display: inline-flex; align-items: center; gap: 4px; padding: 0 10px; border-radius: 6px; font-size: 12.5px; white-space: nowrap; color: var(--svp-ink-3); }
.svp .svp__opt:hover, .svp .svp__opt.is-on { color: var(--svp-ink); }
.svp__opt + .svp__opt::before { content: ''; position: absolute; left: 0; top: 7px; bottom: 7px; width: 1px; background: var(--svp-bg-2); }
.svp__opt.is-on::before, .svp__opt.is-on + .svp__opt::before { opacity: 0; }
.svp .svp__seg .svp__newest { color: var(--svp-ink-2); font-weight: 600; }
.svp .svp__seg .svp__newest.is-on { color: var(--svp-ink); }
.svp__dot { display: inline-block; width: 5px; height: 5px; margin-left: 1px; border-radius: 50%; background: currentColor; }
.svp__about { margin: 10px 18px 8px; font-size: 12px; line-height: 1.45; color: var(--svp-ink-3); flex: none; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.svp__about:empty { display: none; }
.svp__rounds + .svp__about:empty + .svp__list { margin-top: 10px; }
/* the list: rows breathe; the current one is lit by its picture and its name, not by a slab */
.svp__list { position: relative; flex: 1; min-height: 0; overflow: auto; overflow-x: hidden; padding: 0 10px 8px; scrollbar-width: thin; scrollbar-color: var(--svp-rule) transparent; }
.svp__page { display: grid; gap: 2px; }
.svp__page--r { animation: svp-in-r 220ms var(--svp-ease); }
.svp__page--l { animation: svp-in-l 220ms var(--svp-ease); }
@keyframes svp-in-r { from { opacity: 0; transform: translateX(14px); } }
@keyframes svp-in-l { from { opacity: 0; transform: translateX(-14px); } }
.svp__row { position: relative; border-radius: 12px; transition: background var(--svp-fast); }
.svp__row:hover { background: color-mix(in srgb, var(--svp-ink) 5%, transparent); }
.svp__row[data-current] { background: color-mix(in srgb, var(--svp-ink) 8%, transparent); }
.svp .svp__link { display: grid; grid-template-columns: 104px minmax(0, 1fr); gap: 14px; align-items: start; padding: 7px 8px; border-radius: 12px; color: inherit; text-decoration: none; }
.svp__thumb { position: relative; display: grid; place-items: center; width: 104px; aspect-ratio: 16 / 10; border-radius: 7px; overflow: hidden; background: var(--svp-bg-2);
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--svp-ink) 10%, transparent); transition: box-shadow var(--svp-fast); }
.svp__thumb img { position: absolute; inset: 0; display: block; width: 100%; height: 100%; object-fit: cover; object-position: top left; }
.svp__thumb-key { font-family: var(--svp-mono); font-size: 15px; text-transform: uppercase; color: var(--svp-faint); }
.svp__row:hover .svp__thumb { box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--svp-ink) 18%, transparent); }
.svp [data-current] .svp__thumb { box-shadow: 0 0 0 1.5px var(--svp-ink); }
.svp__text { display: grid; gap: 4px; min-width: 0; padding-top: 3px; }
.svp__name { display: flex; align-items: center; gap: 8px; min-width: 0; font-size: 13px; color: var(--svp-ink-2); transition: color var(--svp-fast); }
.svp__label { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.svp__row:hover .svp__name, .svp__row[data-current] .svp__name { color: var(--svp-ink); }
.svp__row[data-current] .svp__label { font-weight: 560; }
.svp__key { flex: none; display: inline-grid; place-items: center; min-width: 22px; height: 20px; padding: 0 5px; border-radius: 6px;
  font-family: var(--svp-mono); font-size: 11px; text-transform: uppercase; letter-spacing: .02em;
  background: color-mix(in srgb, var(--svp-ink) 12%, transparent); color: var(--svp-ink); }
.svp [data-current] .svp__key { background: var(--svp-ink); color: var(--svp-bg); }
.svp__desc { font-size: 12px; line-height: 1.4; color: var(--svp-ink-3); display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
/* the choice: a box on each picture; a chosen draft stands out in the one loud colour */
.svp .svp__sel { position: absolute; top: 12px; left: 13px; z-index: 1; display: grid; place-items: center; width: 22px; height: 22px; padding: 0; border-radius: 6px;
  background: color-mix(in srgb, var(--svp-bg) 82%, transparent); color: transparent; box-shadow: 0 1px 4px rgba(0,0,0,.35), inset 0 0 0 1.5px var(--svp-ink-2);
  opacity: 0; transition: opacity var(--svp-fast), background var(--svp-fast); }
.svp__row:hover .svp__sel, .svp__row:focus-within .svp__sel, .svp[data-selecting] .svp__sel { opacity: 1; }
.svp .svp__sel:hover { color: var(--svp-ink-3); }
.svp__row[data-chosen] { background: color-mix(in srgb, var(--svp-pick) 18%, transparent); box-shadow: inset 0 0 0 2px var(--svp-pick); }
.svp__row[data-chosen]:hover { background: color-mix(in srgb, var(--svp-pick) 24%, transparent); }
.svp__row[data-chosen] .svp__thumb { box-shadow: 0 0 0 2px var(--svp-pick); }
.svp__row[data-chosen] .svp__name { color: var(--svp-ink); }
.svp__row[data-chosen] .svp__sel { opacity: 1; background: var(--svp-pick); color: var(--svp-deep); box-shadow: 0 1px 4px rgba(0,0,0,.35); }
.svp__verdict { flex: none; padding: 1px 7px; border-radius: 999px; font-size: 10.5px; border: 1px solid var(--svp-rule); color: var(--svp-ink-2); }
.svp__verdict--final { background: var(--svp-ink); border-color: transparent; color: var(--svp-bg); }
.svp__row[data-verdict="rejected"] .svp__link, .svp__mini[data-verdict="rejected"] { opacity: .5; }
.svp__row[data-verdict="rejected"] .svp__label { text-decoration: line-through; text-decoration-color: var(--svp-faint); }
/* the send drawer: what is chosen, what should change, and what the agent is asked */
.svp[data-choosing] .svp__panel { display: none; }
.svp[data-choosing] .svp__list { padding-bottom: max(240px, var(--svp-send-room, 0px)); }
.svp__send, .svp__sent { position: absolute; left: 0; right: 0; bottom: 0; z-index: 5; display: grid; gap: 10px; max-height: 60%; overflow: auto; padding: 14px 18px 16px;
  border-radius: 14px 14px 0 0; box-shadow: 0 -18px 22px -22px rgba(0,0,0,.9); animation: svp-sheet-in var(--svp-slow) var(--svp-ease); scrollbar-width: thin; }
.svp__send { background: var(--svp-deep); }
.svp__send[hidden], .svp__sent[hidden] { display: none; }
.svp__send-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: 13px; font-weight: 560; color: var(--svp-ink); }
.svp .svp__send-clear { padding: 2px 6px; border-radius: 6px; font-size: 12px; font-weight: 365; color: var(--svp-ink-3); }
.svp .svp__mark { display: inline-flex; align-items: center; gap: 5px; }
.svp .svp__mark[aria-pressed="true"] { color: var(--svp-pick); }
.svp:not([data-phone]) .svp__send .svp__mark { display: none; }
.svp[data-phone][data-selecting] .svp__hint .svp__mark { display: none; }
.svp .svp__send-clear:hover { color: var(--svp-ink); background: color-mix(in srgb, var(--svp-ink) 8%, transparent); }
.svp__send-picked { display: flex; flex-wrap: wrap; gap: 6px; }
.svp__send-chips { display: contents; }
.svp__send-chip { display: inline-flex; align-items: center; gap: 6px; max-width: 100%; padding: 3px 4px; border-radius: 8px; font-size: 12px; color: var(--svp-ink);
  background: color-mix(in srgb, var(--svp-pick) 18%, transparent); box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--svp-pick) 60%, transparent); }
.svp__send-chip .svp__key { background: var(--svp-pick); color: var(--svp-deep); }
.svp__send-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.svp .svp__send-chip button { display: grid; place-items: center; width: 18px; height: 18px; padding: 0; border-radius: 5px; color: var(--svp-ink-3); }
.svp .svp__send-chip button:hover { color: var(--svp-ink); background: color-mix(in srgb, var(--svp-ink) 10%, transparent); }
.svp .svp__send-text { width: 100%; min-height: 52px; resize: vertical; padding: 8px 10px; border-radius: 8px; border: 1px solid var(--svp-rule);
  background: var(--svp-bg); color: var(--svp-ink); font: inherit; font-size: 13px; line-height: 1.4; }
.svp .svp__send-text:focus { outline: none; border-color: var(--svp-ink-3); }
.svp__send-acts { display: flex; flex-wrap: wrap; gap: 8px; }
.svp .svp__send-go { flex: 1; height: 34px; padding: 0 14px; border-radius: 8px; background: var(--svp-accent); color: var(--svp-paper); font-size: 13px; font-weight: 600; }
.svp .svp__send-go:hover { background: color-mix(in srgb, var(--svp-accent) 82%, black); }
.svp .svp__send-alt { height: 34px; padding: 0 12px; border-radius: 8px; font-size: 13px; color: var(--svp-ink-2); box-shadow: inset 0 0 0 1px var(--svp-rule); }
.svp .svp__send-alt:hover { color: var(--svp-ink); background: color-mix(in srgb, var(--svp-ink) 8%, transparent); }
.svp__send-state { margin: 0; font-size: 12px; line-height: 1.4; color: var(--svp-ink-2); }
/* The recipient stands at the foot. Reconnect guidance follows copy actions. */
.svp__send-to { display: flex; align-items: center; gap: 6px; margin: 0; font-size: 12px; line-height: 1.4; color: var(--groundworks-sandbox-alarm, #F8C936); }
.svp__send-to::before { content: ''; flex: none; width: 7px; height: 7px; border-radius: 50%; background: var(--groundworks-sandbox-alarm, #F8C936); }
.svp__send-state:empty { display: none; }
.svp__readiness { margin: 0; color: var(--svp-ink-2); font-size: 11px; }
.svp__recovery { position: absolute; z-index: 20; inset: 56px 10px auto; display: grid; gap: 8px;
  padding: 12px; background: var(--svp-deep); border: 1px solid var(--svp-pick); border-radius: 8px;
  color: var(--svp-ink); font-size: 13px; box-shadow: 0 6px 20px #0006; }
.svp__recovery .svp__send-clear { font-weight: 580; }
.svp:has(.svp__recovery:not([hidden])) .svp__send-to { visibility: hidden; }
.svp__recovery[hidden], .svp__readiness[hidden], .svp__send [hidden] { display: none; }
.svp__send-acts button:disabled { opacity: .5; cursor: default; }
/* Keep the destination and the action separate. Only the order button withdraws work. */
.svp__sent { display: grid; position: absolute; z-index: 5; inset: auto 0 0; gap: 0; max-height: 60%; overflow: auto;
  border-radius: 14px 14px 0 0; padding: 0; background: var(--svp-bg-2); color: var(--svp-ink); box-shadow: 0 -18px 24px -20px rgba(0,0,0,.9); }
.svp__sent[hidden], .svp__hint [hidden] { display: none; }
.svp__orders { display: grid; margin: 0; padding: 0; list-style: none; }
.svp__orders > li { position: relative; }
.svp__orders > li::before { content: ''; position: absolute; inset: 0 0 auto; height: 1px; pointer-events: none;
  background: repeating-linear-gradient(90deg, var(--svp-rule) 0 4px, transparent 4px 7px); }
.svp__orders > li:first-child::before { display: none; }
/* One left and one right edge, two text sizes: number and title on the first line, all else below. */
.svp .svp__order { position: relative; display: grid; gap: 6px; padding: 14px 18px 16px; border-radius: 0; background: transparent;
  font-size: 12px; line-height: 1.4; overflow-wrap: anywhere; }
.svp .svp__destination:hover { background: color-mix(in srgb, var(--svp-ink) 5%, transparent); }
.svp .svp__destination { display: flex; align-items: center; flex: 1; min-width: 0; padding: 0; height: 100%; gap: 8px; text-align: left; font-size: 12px; color: var(--svp-ink-2); }
.svp__destination svg { flex: none; }
.svp__destination[aria-expanded=true] svg { transform: rotate(180deg); }
.svp__runtime { margin-left: auto; font-size: 11.5px; white-space: nowrap; }
.svp__details { max-height: 23vh; overflow: auto; box-sizing: border-box; position: absolute; bottom: 100%; left: 0; right: 0; padding: 14px 18px; border-top: 1px solid var(--svp-rule);
  background: var(--svp-deep); color: var(--svp-ink-2); font-size: 12px; line-height: 1.5; overflow-wrap: anywhere; }
.svp__details dl { display: grid; grid-template-columns: max-content 1fr; gap: 4px 14px; margin: 0; }
.svp__details dt { color: var(--svp-ink-3); }
.svp__details dd { margin: 0; color: var(--svp-ink); }
.svp__details dd[data-tech] { font: 11px/1.6 var(--svp-mono); color: var(--svp-ink-2); }
.svp__details dt[data-gap], .svp__details dt[data-gap] + dd { margin-top: 6px; }
.svp .svp__thread:not([hidden]) { display: block; color: var(--svp-ink-2); text-decoration: none; font-size: 12px; }
.svp .svp__thread:hover { text-decoration: underline; }
.svp .svp__thread[data-input] { color: var(--groundworks-sandbox-alarm, #F8C936); }
.svp__orders .svp__thread { padding: 0 18px 14px; text-align: right; }
.svp__hint:has(.svp__thread:not([hidden])) .svp__runtime { display: none; }
.svp__hint:has(.svp__thread:not([hidden])) .svp__destination svg { margin-left: auto; }
.svp__hint .svp__thread { flex: none; }
.svp__order-title { display: flex; align-items: baseline; gap: 10px; }
.svp__order-what { flex: 1; min-width: 0; font-size: 14px; font-weight: 600; }
/* The order's number, as the agent's chat asks for it: a pill that copies "Nudge #154". */
.svp__nudge { display: inline-flex; align-items: center; flex: none; padding: 2px 8px; border-radius: 999px; font: inherit; font-size: 12px; font-weight: 500; line-height: 16px; font-variant-numeric: tabular-nums;
  background: color-mix(in srgb, var(--svp-ink) 12%, transparent); color: var(--svp-ink); white-space: nowrap; }
.svp .svp__order-copy { border: 0; cursor: pointer; }
.svp .svp__order-copy:hover { background: color-mix(in srgb, var(--svp-ink) 20%, transparent); }
.svp .svp__order-copy[data-done] { color: var(--groundworks-sandbox-success, #3FB27F); }
/* How far the order has come: a segment and its word per step. A step reads bright once it is where the order stands. */
.svp__steps { display: grid; grid-auto-flow: column; grid-auto-columns: minmax(0, 1fr); gap: 4px; margin: 6px 0 0; padding: 0; list-style: none; }
.svp__step { display: grid; align-content: start; gap: 6px; color: var(--svp-ink-3); }
.svp__step[aria-current] { color: var(--svp-ink); }
.svp__step-bar { display: block; height: 3px; border-radius: 2px; overflow: hidden; background: var(--svp-rule); }
.svp__step-bar > i { display: block; height: 100%; background: var(--svp-pick); transition: width var(--svp-slow) var(--svp-ease); }
.svp__steps[data-tone="wait"] .svp__step-bar > i { background: var(--groundworks-sandbox-alarm, #F8C936); }
.svp .svp__order-text { justify-self: start; max-width: 100%; padding: 0 0 2px; font: inherit; text-align: left; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--svp-ink-2); }
/* The words of an open order are what one changes: a dashed line on pointing says so, always where nothing can point. */
.svp button.svp__order-text { cursor: pointer; text-decoration: underline dashed transparent; text-underline-offset: 3px; }
.svp button.svp__order-text:is(:hover, :focus-visible) { color: var(--svp-ink); text-decoration-color: currentColor; }
@media (hover: none) { .svp button.svp__order-text { text-decoration-color: currentColor; } }
/* A finished order: the green check says it all; its words stay in the tooltip and for screen readers. */
.svp__order-done { flex: none; align-self: center; display: inline-flex; color: var(--groundworks-sandbox-success, #3FB27F); }
.svp__order-state { color: var(--svp-ink-2); font-variant-numeric: tabular-nums; }
.svp .svp__order-x { flex: none; align-self: center; display: grid; place-items: center; width: 22px; height: 22px; padding: 0; border-radius: 6px; color: var(--svp-ink-3); }
.svp .svp__order-x:hover { color: var(--svp-ink); background: color-mix(in srgb, var(--svp-ink) 10%, transparent); }
.svp[data-folded] .svp__send, .svp[data-folded] .svp__sent { display: none; }
/* the foot: the way to every session and the reset, quiet */
.svp__foot { display: flex; flex-wrap: wrap; gap: 4px 12px; flex: none; padding: 10px 18px; border-top: 1px solid var(--svp-bg-2); }
.svp .svp__reset, .svp .svp__home { display: inline-flex; align-items: center; gap: 6px; height: 28px; margin-left: -8px; padding: 0 8px; border-radius: 6px; font-size: 12px; text-decoration: none; color: var(--svp-ink-2); }
.svp .svp__reset:hover, .svp .svp__home:hover { background: color-mix(in srgb, var(--svp-ink) 8%, transparent); color: var(--svp-ink); }
/* the hint: faint, one line */
.svp__hint { display: flex; align-items: center; gap: 8px; margin: 0; padding: 0 18px; border-top: 1px solid var(--svp-bg-2); flex: none; font-size: 11px; color: var(--svp-faint); }
.svp__hint kbd { font-family: inherit; font-size: 10.5px; padding: 0 4px; border-radius: 4px; border: 1px solid var(--svp-rule); color: var(--svp-ink-3); }
/* Whom a send reaches, live from Groundworks Nudge; the sheets stand on this line so it stays in view. */
.svp { --svp-hint-h: 38px; }
.svp__hint { justify-content: space-between; gap: 10px; box-sizing: border-box; height: var(--svp-hint-h); position: relative; z-index: 6; background: var(--svp-bg); }
.svp:has(.svp__hint) :is(.svp__panel, .svp__send, .svp__sent) { bottom: calc(var(--svp-hint-h) + var(--svp-details-h, 0px)); }
.svp__reach { display: inline-flex; align-items: center; gap: 8px; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.svp__reach > span { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
/* A plug: pulled apart in red, joined in green, grey while this tab registers. */
.svp__reach > svg { flex: none; color: var(--groundworks-sandbox-danger, #E5604A); }
.svp__reach[data-plug="in"] > svg { color: var(--groundworks-sandbox-success, #3FB27F); }
.svp__reach[data-plug="wait"] > svg { color: var(--svp-ink-3); }
.svp__keys { flex: none; display: inline-flex; align-items: center; gap: 5px; }
/* a sandbox without variants: the way to every session */
.svp__bare { padding: 4px 10px 12px; flex: 1; }
/* the edge: the bar's whole right edge drags it wider or narrower; a fine line shows on pointing, after a beat, so passing
   over it does not flicker. While dragging, bar and page follow the pointer without their glide. */
.svp__edge { position: absolute; top: 0; bottom: 0; right: -6px; z-index: 3; width: 12px; cursor: col-resize; touch-action: none; outline: none; }
.svp__edge-line { position: absolute; top: 0; bottom: 0; left: 5px; width: 2px; border-radius: 1px; background: var(--svp-ink-2); opacity: 0; transition: opacity var(--svp-fast) ease; }
.svp__edge:hover .svp__edge-line { opacity: .55; transition-delay: 150ms; }
.svp__edge:focus-visible .svp__edge-line, html.svp-resizing .svp__edge-line { opacity: 1; transition-delay: 0ms; background: var(--svp-ink); }
.svp[data-folded] .svp__edge { display: none; }
html.svp-resizing, html.svp-resizing .svp { transition: none !important; }
html.svp-resizing, html.svp-resizing * { user-select: none; cursor: col-resize !important; }
/* folded: a rail of mini thumbnails */
.svp__rail { display: none; }
.svp[data-folded] .svp__who, .svp[data-folded] .svp__rounds, .svp[data-folded] .svp__about, .svp[data-folded] .svp__list, .svp[data-folded] .svp__bare,
.svp[data-folded] .svp__foot, .svp[data-folded] .svp__hint { display: none; }
.svp[data-folded] .svp__head { justify-content: center; padding: 0; }
.svp[data-folded] .svp__rail { display: flex; flex-direction: column; align-items: center; gap: 8px; overflow: auto; padding: 2px 0 14px; scrollbar-width: none; }
.svp .svp__mini { position: relative; display: block; border-radius: 6px; text-decoration: none; color: inherit; }
.svp__mini .svp__thumb { width: 46px; border-radius: 5px; }
.svp__mini .svp__thumb-key { display: none; }
.svp__mini .svp__key { position: absolute; left: 2px; bottom: 2px; min-width: 16px; height: 14px; padding: 0 3px; font-size: 9px; background: color-mix(in srgb, var(--svp-bg) 85%, transparent); }
.svp .svp__mini--home { display: grid; place-items: center; width: 36px; height: 36px; border-radius: 8px; color: var(--svp-ink-3); }
.svp .svp__mini--home:hover { background: color-mix(in srgb, var(--svp-ink) 8%, transparent); color: var(--svp-ink); }
/* "Older": a speech bubble below its button, in the top layer */
.svp-menu { position: fixed; inset: auto; margin: 0; z-index: 2147482001; min-width: 300px; max-width: 380px; padding: 6px; overflow: visible;
  background: var(--svp-bg); border: 1px solid var(--svp-rule); border-radius: 12px; color: var(--svp-ink-2); box-shadow: 0 10px 28px rgba(0,0,0,.45); font-family: var(--svp-sans); }
.svp-menu::before { content: ''; position: absolute; top: -6px; left: calc(var(--svp-tip, 24px) - 5px); width: 10px; height: 10px; transform: rotate(45deg);
  background: var(--svp-bg); border-left: 1px solid var(--svp-rule); border-top: 1px solid var(--svp-rule); }
.svp-menu__title { margin: 4px 8px 6px; font-size: 11px; letter-spacing: .08em; text-transform: uppercase; color: var(--svp-ink-3); }
.svp-menu .svp-menu__round { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; gap: 2px 10px; align-items: baseline; width: 100%; padding: 7px 8px;
  border-radius: 8px; text-align: left; font-size: 12.5px; color: var(--svp-ink); }
.svp-menu .svp-menu__round:hover { background: color-mix(in srgb, var(--svp-ink) 8%, transparent); }
.svp-menu__line { min-width: 0; color: var(--svp-ink-3); font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.svp-menu__keys { font-family: var(--svp-mono); font-size: 10.5px; color: var(--svp-faint); }
/* the panel: a sheet at the bar's foot, open by default, over the list's last rows.
   Type from the design system's scale; text lines never longer than 62 characters, points one line each. Its shadow
   reaches up only, so nothing of it falls on the page beside the bar. */
.svp__panel { position: absolute; left: 0; right: 0; bottom: 0; z-index: 4; max-height: 74%; overflow: auto; padding: 16px 18px 18px;
  border-radius: 14px 14px 0 0; background: var(--svp-deep); box-shadow: 0 -18px 22px -22px rgba(0,0,0,.9); outline: none;
  scrollbar-width: thin; scrollbar-color: var(--svp-rule) transparent; animation: svp-sheet-in var(--svp-slow) var(--svp-ease); }
.svp__panel[hidden] { display: none; }
.svp:not([data-sheet-open]) .svp__panel { padding-bottom: 14px; }
.svp[data-panel]:not([data-choosing]) .svp__list { padding-bottom: var(--svp-sheet-room, 120px); }
@keyframes svp-sheet-in { from { transform: translateY(24px); opacity: 0; } }
.svp-sh__head { display: flex; align-items: flex-start; gap: 12px; }
.svp-sh__badge { flex: none; display: grid; place-items: center; width: 38px; height: 38px; border-radius: 9px; background: var(--svp-ink); color: var(--svp-bg);
  font-family: var(--font-mono, ui-monospace, Menlo, monospace); font-size: 18px; text-transform: uppercase; }
.svp-sh__titles { flex: 1; min-width: 0; display: grid; gap: 3px; }
.svp-sh__kicker { margin: 0; font-size: var(--t-meta, 12px); color: var(--svp-ink-3); }
.svp-sh__title { margin: 0; max-width: 62ch; font-size: var(--t-h6, 18px); line-height: var(--lh-snug, 1.2); font-weight: var(--w-medium, 500); font-variation-settings: "wght" var(--w-medium, 500); color: var(--svp-ink); text-wrap: balance; }
.svp .svp-sh__fold { flex: none; display: grid; place-items: center; width: 30px; height: 30px; margin: -4px -6px 0 0; border-radius: 8px; color: var(--svp-ink-3); }
.svp .svp-sh__fold:hover { background: color-mix(in srgb, var(--svp-ink) 9%, transparent); color: var(--svp-ink); }
.svp-sh__body { margin-top: 10px; }
.svp-sh__text { margin: 0 0 12px; max-width: 62ch; font-size: var(--t-caption, 13px); line-height: var(--lh-body, 1.45); color: var(--svp-ink-2); }
.svp-sh__points { display: grid; gap: 6px; margin: 0; padding: 0; list-style: none; font-size: var(--t-caption, 13px); line-height: var(--lh-body, 1.45); color: var(--svp-ink-2); }
.svp-sh__points li { display: grid; grid-template-columns: 14px minmax(0, 1fr); gap: 8px; }
.svp-sh__points svg { margin-top: .2em; color: var(--svp-ink-3); }
.svp-sh__points span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
/* the controls: a sub-section of the sheet, set off by a perforation from
   edge to edge, 4 px dash and 3 px gap, instead of a solid line: it belongs to what is above it */
.svp-pn__controls { position: relative; display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin: 16px -18px 0; padding: 14px 18px 0; }
.svp-pn__controls::before { content: ''; position: absolute; top: 0; inset-inline: 0; height: 1px; background: repeating-linear-gradient(90deg, var(--svp-rule) 0 4px, transparent 4px 7px); }
/* what a page put into an older note: its own controls, a sub-section under the same perforation */
.svp-sh__extras { position: relative; margin: 16px -18px 0; padding: 14px 18px 0; font-size: var(--t-caption, 13px); color: var(--svp-ink-2); }
.svp-sh__extras::before { content: ''; position: absolute; top: 0; inset-inline: 0; height: 1px; background: repeating-linear-gradient(90deg, var(--svp-rule) 0 4px, transparent 4px 7px); }
.svp-pn__controls + .svp-sh__extras { margin-top: 12px; padding-top: 0; }
.svp-pn__controls + .svp-sh__extras::before { content: none; }
.svp-sh__extras p { margin: 0; display: flex; flex-wrap: wrap; gap: 6px; }
.svp-sh__extras .ui-seg { max-width: 100%; overflow-x: auto; scrollbar-width: none; }
.svp .svp-sh__extras button:not(.ui-seg__opt, .ui-btn) { display: inline-flex; align-items: center; gap: 6px; height: 28px; padding: 0 10px; border: 1px solid var(--svp-rule); border-radius: 7px; font-size: var(--t-meta, 12px); color: var(--svp-ink-2); }
.svp .svp-sh__extras button:not(.ui-seg__opt, .ui-btn):hover { background: color-mix(in srgb, var(--svp-ink) 8%, transparent); color: var(--svp-ink); }
.svp-pn__field { display: grid; gap: 4px; min-width: 0; }
.svp-pn__label { font-size: var(--t-meta, 12px); color: var(--svp-ink-3); }
.svp-pn__select { position: relative; display: block; }
.svp-pn__select select { width: 100%; height: 32px; padding: 0 30px 0 10px; border: 1px solid var(--svp-rule); border-radius: 8px; background: var(--svp-bg-2); color: var(--svp-ink);
  font: inherit; font-size: var(--t-caption, 13px); appearance: none; cursor: pointer; text-overflow: ellipsis; }
.svp-pn__select select:hover { border-color: color-mix(in srgb, var(--svp-ink) 35%, transparent); }
.svp-pn__select select:focus-visible { outline: 2px solid color-mix(in srgb, var(--svp-ink) 60%, transparent); outline-offset: 1px; }
.svp-pn__select svg { position: absolute; right: 9px; top: 9px; pointer-events: none; color: var(--svp-ink-3); }
.svp-pn__btns { grid-column: 1 / -1; display: flex; flex-wrap: wrap; gap: 6px; }
.svp .svp-pn__btn { display: inline-flex; align-items: center; gap: 6px; height: 28px; padding: 0 10px; border: 1px solid var(--svp-rule); border-radius: 7px; font-size: var(--t-meta, 12px); color: var(--svp-ink-2); }
.svp .svp-pn__btn:hover { background: color-mix(in srgb, var(--svp-ink) 8%, transparent); color: var(--svp-ink); }
.svp-pn--flash { animation: svp-pn-flash 900ms var(--svp-ease); }
@keyframes svp-pn-flash { 0% { box-shadow: inset 0 0 0 1.5px var(--svp-ink); } 100% { box-shadow: inset 0 0 0 1.5px transparent; } }
/* folded: the ⓘ says there is an explanation; a click opens the bar on it */
.svp .svp__info { display: none; }
.svp[data-folded] .svp__info:not([hidden]) { display: grid; place-items: center; flex: none; width: 36px; height: 30px; margin: 0 auto 8px; border-radius: 8px; color: var(--svp-ink-2); }
.svp[data-folded] .svp__info:hover { background: color-mix(in srgb, var(--svp-ink) 9%, transparent); color: var(--svp-ink); }
.svp[data-folded] .svp__panel { display: none; }
/* nothing can point: the boxes that choose are always there */
@media (hover: none) { .svp .svp__sel { opacity: 1; } .svp .svp__fold:hover { background: none; } }
/* A phone: the bar lies on top, one line high. It names the variant and steps through its round; the button opens
   everything else over the whole window. There the sections stand in one column, none over another, sized for fingers.
   Fields have 16 px type, because iOS zooms into smaller ones. */
.svp__top, .svp .svp__alone { display: none; }
html.svp-phone { padding-left: 0 !important; transition: none; }
html.svp-phone:not(.svp-hosting) { padding-top: var(--svp-h) !important; }
html.svp-phone .svp-host { transition: none; }
html.svp-open .svp-host[data-on] { visibility: hidden; }
.svp[data-phone] { --svp-hint-h: 48px; right: 0; bottom: auto; width: auto; height: var(--svp-h); border: 0; transition: none; -webkit-text-size-adjust: 100%; touch-action: manipulation; }
.svp[data-phone][data-open] { bottom: var(--svp-kb, 0px); height: auto; }
.svp[data-phone]:not([data-open]) > :not(.svp__head, .svp-mk) { display: none; }
.svp[data-phone] .svp__edge, .svp[data-phone] .svp__info { display: none; }
.svp[data-phone] .svp__head { height: var(--svp-h); gap: 0; border-bottom: 1px solid var(--svp-bg-2);
  padding: env(safe-area-inset-top, 0px) calc(4px + env(safe-area-inset-right, 0px)) 0 calc(4px + env(safe-area-inset-left, 0px)); }
.svp[data-phone] .svp__who { padding-left: 10px; }
.svp[data-phone]:not([data-open]) .svp__top { display: flex; align-items: center; flex: 1; min-width: 0; }
.svp[data-phone]:not([data-open]) .svp__top ~ .svp__who { display: none; }
.svp[data-phone] .svp__fold, .svp .svp__step-to { position: relative; flex: none; display: grid; place-items: center; width: 44px; height: 44px; padding: 0; border-radius: 10px; color: var(--svp-ink-2); }
.svp .svp__step-to:disabled { opacity: .3; cursor: default; }
.svp .svp__cur { flex: 1; min-width: 0; height: 44px; display: flex; align-items: center; justify-content: center; gap: 9px; padding: 0 4px; border-radius: 10px; text-align: left; }
.svp__cur .svp__key { background: var(--svp-ink); color: var(--svp-bg); }
.svp__cur-text { display: grid; min-width: 0; line-height: 1.25; }
.svp__cur-text > * { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.svp__cur-text b { font-size: 14px; font-weight: 560; }
.svp__cur-text small { font-size: 11px; color: var(--svp-ink-3); }
.svp[data-phone]:not([data-open])[data-choosing] .svp__fold::after { content: ''; position: absolute; top: 9px; right: 8px; width: 7px; height: 7px; border-radius: 50%; background: var(--svp-pick); }
.svp[data-phone] .svp__rounds { padding: 10px 14px 0; overflow-x: auto; scrollbar-width: none; }
.svp[data-phone] .svp__seg { max-width: none; height: 40px; }
.svp[data-phone] .svp__opt { padding: 0 13px; font-size: 14px; }
.svp[data-phone] .svp__opt + .svp__opt::before { top: 10px; bottom: 10px; }
.svp[data-phone] .svp__about { font-size: 13px; }
.svp[data-phone] .svp__list { padding-bottom: 8px; overscroll-behavior: contain; }
.svp[data-phone] .svp__name { font-size: 15px; }
.svp[data-phone] .svp__desc { font-size: 13px; }
.svp[data-phone] .svp__sel { opacity: 1; width: 26px; height: 26px; }
.svp[data-phone] .svp__sel::before { content: ''; position: absolute; inset: -9px; }
.svp[data-phone] :is(.svp__panel, .svp__send, .svp__sent) { position: relative; inset: auto; flex: none; max-height: 55%; animation: none; }
.svp[data-phone][data-selecting] .svp__foot { display: none; }
.svp[data-phone] :is(.svp__send-text, .svp-pn__select select) { font-size: 16px; }
.svp[data-phone] .svp-pn__select select { height: 44px; }
.svp[data-phone] .svp-pn__select svg { top: 15px; }
.svp[data-phone] :is(.svp__send-go, .svp__send-alt, .svp-pn__btn) { height: 44px; font-size: 14px; }
.svp[data-phone] :is(.svp__home, .svp__reset, .svp__alone, .svp__send-clear) { display: inline-flex; align-items: center; min-height: 44px; font-size: 13px; }
.svp[data-phone] .svp__send-clear[hidden] { display: none; }
.svp[data-phone] .svp__send-chip button { width: 32px; height: 32px; }
.svp[data-phone] .svp-sh__fold { width: 44px; height: 44px; margin: -6px -10px -6px 0; }
.svp[data-phone] .svp__foot { padding: 2px 18px; }
.svp .svp__alone { gap: 6px; text-decoration: none; color: var(--svp-ink-2); }
/* while the wish for the agent is written, the keyboard takes half the screen: only the drawer stays */
.svp[data-phone]:has(.svp__send:focus-within) > :not(.svp__head):not(.svp__send):not(.svp__recovery) { display: none; }
.svp[data-phone]:has(.svp__send:focus-within) .svp__send { flex: 1; align-content: start; max-height: none; }
.svp-menu { max-width: min(380px, calc(100vw - 16px)); }
@media print { .svp, .svp-menu, .svp-host { display: none !important; } html.svp-docked { padding-left: 0 !important; padding-top: 0 !important; } }
`

export const MAX_POINTS = 5
export const MAX_TEXT = 200
export const MAX_POINT = 56
const NOTES = globalThis.__svpNotes ??= new WeakMap()

/** A legacy note placeholder. Its content is rendered in the picker's explanation sheet, never in page flow. */
export function sandboxNote(o){
  const el = document.createElement('aside')
  el.className = 'svp-note'
  el.style.setProperty('display', 'none', 'important')
  el.setAttribute('aria-hidden', 'true')
  NOTES.set(el, o)
  requestAnimationFrame(() => window.__svpMounted?.handle.refreshPanel?.())
  return el
}

function panelFromNotes(){
  const parts = [...document.querySelectorAll('.svp-note')].flatMap((el) => (NOTES.has(el) ? [NOTES.get(el)] : []))
  if (!parts.length) return undefined
  const first = parts.find((note) => note.title)
  const texts = parts.filter((note) => note === first || !note.title).map((note) => note.text).filter(Boolean)
  const points = parts.flatMap((note) => [
    ...(note.title && note !== first ? [note.text ? `${note.title} ${note.text}` : note.title] : []),
    ...(note.items ?? []).map((item) => `${item.term}: ${item.text}`),
  ])
  return { title: first?.title, text: texts.join(' ') || undefined, points: points.length ? points : undefined }
}

// Window registry survives a fresh module copy during HMR; ordinary entry updates keep the standing bar.
const INSTANCE = {}
const SEEN_KEY = 'sandbox-variant-picker:newest:'
const THUMB_RETRY_MS = [15000, 30000, 60000, 120000, 240000]

/** Inside a frame — the stage — the page is shown, not the place to choose from. */
const inFrame = ()=> { try { return window.self !== window.top } catch { return true } }

// A skipped/aborted navigation is just a missing cross-fade. Register before pagereveal,
// including inside frames, and consume all three promises without hiding unrelated errors.
if (typeof window !== 'undefined' && !window.__svpTransitionGuard) {
  window.__svpTransitionGuard = true
  for (const type of ['pagereveal', 'pageswap']) addEventListener(type, event => {
    for (const name of ['ready', 'finished', 'updateCallbackDone']) event.viewTransition?.[name]?.catch(() => {})
  })
}

/** A panel as it crosses from a framed variant to the bar: the words as they are, the controls by their place. */
const framedPanel = (p)=> p && {
  variant: p.variant, title: p.title, text: p.text, points: p.points,
  controls: p.controls?.map((c) => c.kind === 'select' ? { kind: 'select', label: c.label, value: c.value, options: c.options.map(({ value, label }) => ({ value, label })) }
    : c.kind === 'button' ? { kind: 'button', label: c.label, icon: c.icon } : { kind: 'copy', label: c.label, text: (() => { try { return String(c.text()) } catch { return '' } })() }),
}
/**
 * The page on the bar's stage has no bar of its own. It tells its parent what its panel says, whenever that changes,
 * and does what the bar's controls and reset ask of it. Only its own parent is listened to.
 */
function framedPage(o, current){
  let given, said = ''
  const tell = ()=> {
    given = (typeof o.panel === 'function' ? o.panel(current) : o.panel) ?? panelFromNotes()
    const panel = framedPanel(given), words = JSON.stringify(panel ?? null)
    if (words === said) return
    said = words
    try { parent.postMessage({ svp: 'panel', key: current, panel }, '*') } catch { /* gone */ }
  }
  const onMessage = (e)=> {
    if (e.source !== parent || !e.data || typeof e.data !== 'object') return
    if (e.data.svp === 'reset') { o.onReset?.(); return }
    if (e.data.svp !== 'control' || typeof e.data.i !== 'number') return
    const c = given?.controls?.[e.data.i]
    if (c?.kind === 'select' && typeof e.data.value === 'string') c.onChange(e.data.value)
    else if (c?.kind === 'button') c.onClick()
    setTimeout(tell, 0)
  }
  addEventListener('message', onMessage)
  let frame = 0
  const soon = ()=> { cancelAnimationFrame(frame); frame = requestAnimationFrame(tell) }
  const touchesNote = (n)=> n instanceof Element && (n.matches('.svp-note') || !!n.querySelector('.svp-note') || !!n.closest('.svp-note'))
  const notes = new MutationObserver((records) => { if (records.some((r) => touchesNote(r.target) || [...r.addedNodes, ...r.removedNodes].some(touchesNote))) soon() })
  if (document.body) notes.observe(document.body, { childList: true, subtree: true })
  tell()
  return { tell: soon, stop: ()=> { removeEventListener('message', onMessage); notes.disconnect(); cancelAnimationFrame(frame) } }
}

export function mountVariantPicker(opts){
  const prev = window.__svpMounted
  if (prev?.instance === INSTANCE && prev.update?.(opts)) return prev.handle
  const carried = prev?.carry?.()
  prev?.handle.destroy()
  let o = opts
  const param = opts.param ?? 'variante'
  const page = opts.page ?? ''
  let variants = opts.variants ?? []
  for (const v of variants) { if (v.href) safeLink(v.href); if (v.page) safeLink(v.page) }
  // The capture script reads the variants from here (capture.mjs).
  window.__sandboxVariants = { param, variants, page, base: sessionBase(location.href, page).href }
  let current = currentVariant(variants, param, location.search, page)
  const query = new URLSearchParams(location.search)
  const selected = variants.find(v => v.key === current)
  if (selected && query.get(selected.param ?? param) !== current && (selected.route || selected.page)) {
    const u = new URL(location.href); u.searchParams.set(selected.param ?? param, current)
    history.replaceState(history.state, '', u)
  }

  // No bar inside a frame, nor for the thumbnail capture (`?svp=off`). On the bar's stage the page reports its panel
  // and answers the bar's controls and reset.
  if (inFrame() || query.get('svp') === 'off') {
    const framed = inFrame() ? framedPage(o, current) : null
    const quiet = { current, lift: 0, refreshPanel: () => framed?.tell(), destroy: () => { framed?.stop(); if (window.__svpMounted?.handle === quiet) { delete window.__svpMounted; delete window.__sandboxVariants } } }
    window.__svpMounted = { handle: quiet, instance: INSTANCE }
    return quiet
  }

  ensureFonts()
  const byKey = (k)=> variants.find((v) => v.key === k)
  let curRound = byKey(current) ? roundOf(byKey(current)) : 0
  let newestFirst, visible, older, own
  const derive = ()=> {
    newestFirst = roundsOf(variants).reverse()
    ;({ standing: visible, older } = roundStrip(newestFirst))
    own = [...new Set(stepOrder(variants, page).flatMap((v) => (v.param ? [v.param] : [])))]
  }
  derive()
  const strip = visible.length > 0
  // The bar's own address: a variant on the stage moves the address, but links still start from this page, with the
  // address's current parameters. A comparison address from before #232 (`?compare=`) does not travel on.
  const homeAddress = location.href
  const href = (v)=> {
    const u = new URL(homeAddress)
    u.search = location.search; u.searchParams.delete('compare')
    return variantHref(v, param, u.href, page, own, variants)
  }
  const bare = !variants.length
  const home = opts.home ?? '/sandbox/'
  const docEl = document.documentElement
  let shown = carried && newestFirst.includes(carried.shown) ? carried.shown : curRound || newestFirst[0] || 1
  // The drafts chosen for the agent, across rounds; kept for this tab, so a reload keeps them.
  // A recorded session `id` names the sandbox; otherwise its folder does. The title never does.
  const sandbox = opts.sandbox ?? sandboxFolder(location.pathname)
  const chosenKey = CHOSEN_KEY + sessionBase(location.href, page).pathname
  let chosen = []
  try { chosen = (JSON.parse(sessionStorage.getItem(chosenKey) ?? '[]')).filter((k) => typeof k === 'string' && variants.some((v) => v.key === k)) } catch { /* private mode */ }

  let style = document.getElementById('svp-style')
  if (!style) { style = document.createElement('style'); style.id = 'svp-style'; document.head.appendChild(style) }
  style.textContent = STYLE + MARK_STYLE

  const label = `Sandbox${opts.session ? ` ${opts.session}` : ''}${bare ? ', not part of the result' : ': variants, not part of the result'}`
  const reset = o.onReset ? `<button class="svp__reset" type="button" data-svp-reset>${ic('rotate-ccw', 13)} ${esc(opts.resetLabel ?? 'Reset example')}</button>` : ''
  // On a phone the result can also be opened by itself: the whole screen, as the browser gives it to any page.
  const markButton = `<button type="button" class="svp__send-clear svp__mark" data-svp-mark aria-pressed="false">Mark a spot</button>`
  const alone = `<a class="svp__alone" target="_blank" rel="noopener">Open without the bar ↗</a>`
  const homeLink = `<a class="svp__home" href="${esc(home)}">${ic('layers', 13)} All sessions</a>`

  const root = document.createElement('aside')
  root.className = 'svp'
  root.setAttribute('aria-label', label)
  root.innerHTML = `
    <header class="svp__head">
      ${bare ? '' : `<div class="svp__top">
        <button class="svp__step-to" type="button" data-svp-step="-1" aria-label="Previous variant">${ic('chevron-left', 20)}</button>
        <button class="svp__cur" type="button" data-svp-open aria-expanded="false"><span class="svp__key" aria-hidden="true"></span><span class="svp__cur-text"><b></b><small></small></span></button>
        <button class="svp__step-to" type="button" data-svp-step="1" aria-label="Next variant">${ic('chevron-right', 20)}</button>
      </div>`}
      <div class="svp__who">
        <span class="svp__name-line"><span class="svp__kind">Sandbox</span>${opts.session ? `<span class="svp__session">${esc(opts.session)}</span>` : ''}${opts.agent ? `<span class="svp__agent">${esc(opts.agent)}</span>` : ''}</span>
        ${sandbox ? `<button class="svp__id" type="button" data-svp-copy-id>${ic('copy', 12)}<span></span></button><span class="svp-sr" data-svp-copy-status role="status"></span>` : ''}
      </div>
      <button class="svp__fold" type="button" data-svp-fold></button>
    </header>
    ${bare
      ? `<div class="svp__bare">${homeLink}</div>`
      : `${strip ? '<div class="svp__rounds"><div class="svp__seg" role="tablist" aria-label="Rounds"><span class="svp__glide" aria-hidden="true"></span></div></div>' : ''}
    <p class="svp__about"></p>
    <div class="svp__list" aria-label="${esc(opts.title ?? 'Variants')}"></div>
    <div class="svp__foot">${homeLink}${reset}${alone}</div>`}
    <section class="svp__panel" aria-label="Variant explanation and controls" tabindex="-1" hidden></section>
    ${bare ? '' : `<section class="svp__send" data-nudge-scope aria-label="Give the choice to the agent" hidden>
      <div class="svp__send-head"><span class="svp__send-n"></span>${markButton}<button class="svp__send-clear" type="button" data-svp-clear>Clear choice</button></div>
      <div class="svp__send-picked"><div class="svp__send-chips"></div><div class="svp-mk-list" role="group" aria-label="Marked spots" hidden></div></div>
      <textarea class="svp__send-text" rows="2" aria-label="Comment" placeholder="What should change? (optional)"></textarea>
      <textarea data-nudge-text aria-hidden="true" tabindex="-1" hidden></textarea>
      <div class="svp__send-acts">${SEND_INTENTS.map((i, n) => `<button class="${n ? 'svp__send-alt' : 'svp__send-go'}" type="button" data-svp-send="${i.id}" data-nudge-send="${i.id}" data-nudge-send-label="${esc(i.label)}">${esc(i.label)}</button>`).join('')}</div>
      <p class="svp__send-to" aria-live="polite" hidden></p>
      <button class="svp__send-clear" type="button" data-svp-anyway hidden>Send anyway</button>
      <p class="svp__send-state" aria-live="polite"></p>
    </section>
    <div class="svp__recovery" role="alert" hidden>
      <span data-svp-failure></span>
      <div><button class="svp__send-clear" type="button" data-svp-copy-failed>Copy as text</button>
      <button class="svp__send-clear" type="button" data-svp-dismiss-failed>Dismiss</button></div>
    </div>
    <section class="svp__sent" aria-label="Orders given to the agent" aria-live="polite" hidden></section>
    <span class="svp__now" hidden></span>
    <div class="svp__hint"><button type="button" class="svp__destination" aria-expanded="false">
        <span class="svp__reach" data-link="none" aria-live="polite"></span><span class="svp__runtime"></span>${ic('chevron-up', 13)}
      </button><span class="svp__readiness" aria-live="polite" hidden></span>
      <a class="svp__thread" target="_blank" rel="noopener noreferrer" hidden></a>
      ${markButton}
      <div class="svp__details" hidden></div></div>`}
    <button class="svp__info" type="button" data-svp-info hidden aria-label="Open the variant explanation" title="Explanation">${ic('info', 16)}</button>
    <nav class="svp__rail" aria-label="${bare ? 'Sandbox' : 'Variants of the round'}"></nav>
    <div class="svp__edge" role="separator" aria-orientation="vertical" aria-label="Sandbox bar width" aria-valuemin="${MIN_W}" tabindex="0" title="Drag to resize · Double-click to reset"><span class="svp__edge-line"></span></div>`
  // A page without a viewport is laid out 980 px wide on a phone, bar included; the bar brings the usual one.
  let viewport = null
  if (!document.querySelector('meta[name="viewport"]')) {
    viewport = document.createElement('meta'); viewport.name = 'viewport'; viewport.content = 'width=device-width, initial-scale=1'
    document.head.append(viewport)
  }
  const phoneMedia = matchMedia(PHONE)
  let phone = phoneMedia.matches
  /** On a phone: whether everything behind the top bar is open. Never remembered; the result comes first. */
  let open = false
  // Folded or open: remembered for the origin; a bar without variants starts folded. Set before the bar is in the page,
  // so a folded bar does not unfold and fold again on load.
  const foldKey = bare ? `${FOLD_KEY}:bare` : FOLD_KEY
  const stored = (() => { try { return localStorage.getItem(foldKey) } catch { return null } })()
  let folded = stored === null ? bare : stored === '1'
  // The preferred width, clamped only where it is shown: a bar that starts on a phone keeps it for a wide window.
  let width = Number((() => { try { return localStorage.getItem(WIDTH_KEY) } catch { return null } })()) || W
  /** Where the bar stands and how much it takes from the page. */
  const place = ()=> {
    root.toggleAttribute('data-phone', phone); root.toggleAttribute('data-open', phone && open)
    root.toggleAttribute('data-folded', !phone && folded)
    docEl.classList.toggle('svp-phone', phone); docEl.classList.toggle('svp-open', phone && open)
    docEl.style.setProperty('--svp-w', `${phone ? 0 : folded ? RAIL : clampW(width)}px`)
    if (phone) docEl.style.setProperty('--svp-h', TOP); else docEl.style.removeProperty('--svp-h')
  }
  place()
  document.body.appendChild(root)
  const dev = import.meta.env?.DEV ?? document.documentElement.dataset.sandboxDev === 'true'
  const hint = document.createElement('div'); hint.className = 'svp__diagnostic'; hint.setAttribute('role', 'status')
  const missingThumbs = new Set(o.thumbs ? [] : variants.map(v => v.key))
  const paintHint = ()=> {
    const messages = !variants.length ? ['No variants: add entries to session.json.'] : []
    if (dev && variants.length) {
      const missingPanels = variants.filter(v => {
        const p = typeof o.panel === 'function' ? o.panel(v.key) : o.panel
        return !(p?.title || p?.text || p?.points?.length || p?.controls?.length) && !panelFromNotes()
      })
      if (missingPanels.length) messages.push(`Add a panel or sandboxNote for ${missingPanels.map(v => v.key.toUpperCase()).join(', ')}.`)
      if (missingThumbs.size) messages.push(`Capture thumbnails for ${variants.filter(v => missingThumbs.has(v.key)).map(v => v.key.toUpperCase()).join(', ')}.`)
    }
    hint.textContent = messages.join(' '); hint.hidden = !messages.length
  }
  root.querySelector('.svp__head').after(hint)
  const thumbChecks = []
  const checkCompleteness = ()=> {
    for (const img of thumbChecks) { img.onload = null; img.onerror = null }
    thumbChecks.length = 0; missingThumbs.clear()
    if (dev) for (const v of variants) {
      if (!o.thumbs) { missingThumbs.add(v.key); continue }
      const img = new Image(); thumbChecks.push(img)
      img.onload = ()=> { missingThumbs.delete(v.key); paintHint() }
      img.onerror = ()=> { missingThumbs.add(v.key); paintHint() }
      img.src = `${o.thumbs}${v.key}.webp`
    }
    paintHint()
  }
  checkCompleteness()
  // ── the stage: a variant this page cannot repaint in place (no `onSelect`, another page, an `href`) opens in a frame
  // beside the bar, so the bar and this page never load again. `frameHost` shells show every variant there and never
  // run the experiment themselves. The last few frames stay warm for going back. ──
  const always = Boolean(o.frameHost && !o.onSelect && variants.length)
  // A phone has less memory for pages kept warm.
  const maxStages = ()=> phone ? 3 : 4
  let stages = [], onStage = null
  /** The frame asked for last, shown or still loading; empty while the page itself shows. */
  let wanted = ''
  /** The variant the page itself shows under the stage: the one it was opened on, or the last one chosen in place. */
  let homeKey = always ? null : current
  if (always) docEl.classList.add('svp-hosting')
  docEl.classList.add('svp-docked')

  const seg = root.querySelector('.svp__seg')
  const glideEl = root.querySelector('.svp__glide')
  const list = root.querySelector('.svp__list')
  const rail = root.querySelector('.svp__rail')
  const edge = root.querySelector('.svp__edge')

  const thumbRev = new Map()
  const thumbSrc = (k)=> `${o.thumbs}${k}.webp${thumbRev.has(k) ? `?v=${thumbRev.get(k)}` : ''}`
  const thumb = (v)=> `<span class="svp__thumb">${o.thumbs ? `<img src="${esc(thumbSrc(v.key))}" alt="" loading="lazy" decoding="async">` : ''}<span class="svp__thumb-key" aria-hidden="true">${esc(v.key)}</span></span>`
  // A thumbnail that was never captured leaves the letter on its own.
  const mendThumbs = (el)=> el.querySelectorAll('.svp__thumb img').forEach((img) => img.addEventListener('error', () => img.remove(), { once: true }))
  const dot = '<span class="svp__dot" aria-hidden="true"></span><span class="svp-sr"> (current variant)</span>'
  const inRound = (r)=> variants.filter((v) => roundOf(v) === r)

  // ── the gliding field: one box under the chosen option, moved by measured offsets ──
  const glide = ()=> {
    const on = seg?.querySelector('.svp__opt.is-on')
    if (!glideEl || !on || !on.offsetWidth) return
    glideEl.style.transform = `translateX(${on.offsetLeft}px)`
    glideEl.style.width = `${on.offsetWidth}px`
    // Placed still the first time; it glides from then on.
    if (!seg.hasAttribute('data-glide')) requestAnimationFrame(() => seg.setAttribute('data-glide', ''))
  }
  const segSize = typeof ResizeObserver === 'function' && seg ? new ResizeObserver(glide) : null
  if (seg) segSize?.observe(seg)

  // ── painting ──
  const paintSeg = ()=> {
    if (!seg) return
    const focused = seg.contains(document.activeElement) ? document.activeElement.dataset.svpRound ?? 'older' : null
    const olderOn = older.includes(shown)
    seg.querySelectorAll('.svp__opt').forEach((b) => b.remove())
    seg.insertAdjacentHTML('beforeend', visible.map((r, i) => `<button class="svp__opt${r === shown ? ' is-on' : ''}${i === 0 ? ' svp__newest' : ''}" type="button" role="tab" aria-selected="${r === shown}" tabindex="${r === shown ? 0 : -1}" data-svp-round="${r}"${o.rounds?.[r] ? ` title="${esc(o.rounds[r])}"` : ''}>${i === 0 ? `Round ${r}` : `<span class="svp-sr">Round </span>${r}`}${r === curRound ? dot : ''}</button>`).join('')
      + (older.length ? `<button class="svp__opt svp__older${olderOn ? ' is-on' : ''}" type="button" role="tab" aria-selected="${olderOn}" tabindex="${olderOn ? 0 : -1}" aria-haspopup="dialog" data-svp-older>${olderOn ? `Round ${shown}` : 'Older'}${older.includes(curRound) ? dot : ''}${ic('chevron-down', 12)}</button>` : ''))
    if (focused) seg.querySelector(focused === 'older' ? '[data-svp-older]' : `[data-svp-round="${focused}"]`)?.focus()
    glide()
  }
  // Each draft is a Groundworks Nudge unit: its ID and label travel with what the bar gives the agent.
  const unitLabel = (v)=> `${v.key.toUpperCase()} · ${v.name} · Round ${roundOf(v)}`
  const unitAttrs = (v)=> {
    const id = sandboxId(sandbox, v.key)
    return id ? ` data-nudge-unit="sandbox-variant" data-nudge-unit-id="${esc(id)}" data-nudge-unit-label="${esc(unitLabel(v))}"` : ''
  }
  const verdictAttr = (v)=> (v.verdict === 'final' || v.verdict === 'rejected' ? ` data-verdict="${v.verdict}"` : '')
  const verdictChip = (v)=> v.verdict === 'final' ? '<span class="svp__verdict svp__verdict--final">Final</span>' : v.verdict === 'rejected' ? '<span class="svp__verdict">Rejected</span>' : ''
  const chosenAttr = (k)=> (chosen.includes(k) ? ' data-chosen data-nudge-unit-selected' : '')
  const row = (v)=> `<div class="svp__row" data-svp-key="${esc(v.key)}"${unitAttrs(v)}${verdictAttr(v)}${chosenAttr(v.key)}>
      <a class="svp__link" href="${esc(href(v))}" data-svp-pick="${esc(v.key)}">${thumb(v)}
        <span class="svp__text"><span class="svp__name"><span class="svp__key" aria-hidden="true">${esc(v.key)}</span><span class="svp__label"><span class="svp-sr">Variant ${esc(v.key.toUpperCase())}: </span>${esc(v.name)}</span>${verdictChip(v)}</span><span class="svp__desc">${esc(v.description)}</span></span></a>
      <button class="svp__sel" type="button" role="checkbox" aria-checked="${chosen.includes(v.key)}" data-svp-sel="${esc(v.key)}" aria-label="Choose variant ${esc(v.key.toUpperCase())}" title="Choose">${ic('check', 13)}</button></div>`
  const paintList = (dir)=> {
    if (!list) return
    root.querySelector('.svp__about').textContent = o.rounds?.[shown] ? String(o.rounds[shown]) : ''
    list.innerHTML = `<div class="svp__page${dir ? (dir > 0 ? ' svp__page--r' : ' svp__page--l') : ''}">${inRound(shown).map(row).join('')}</div>`
    mendThumbs(list)
  }
  const paintRail = ()=> {
    rail.innerHTML = bare
      ? `<a class="svp__mini--home" href="${esc(home)}" title="All sessions" aria-label="All sessions">${ic('layers', 16)}</a>`
      : inRound(shown).map((v) => `<a class="svp__mini" href="${esc(href(v))}" data-svp-key="${esc(v.key)}"${verdictAttr(v)} data-svp-pick="${esc(v.key)}" title="${esc(`${v.key.toUpperCase()} ${v.name} — ${v.description}`)}">${thumb(v)}<span class="svp__key">${esc(v.key)}</span><span class="svp-sr">Variant ${esc(v.key.toUpperCase())}: ${esc(v.name)}</span></a>`).join('')
    mendThumbs(rail)
  }
  const idButton = root.querySelector('[data-svp-copy-id]')
  const idStatus = root.querySelector('[data-svp-copy-status]')
  // The phone's top bar: the variant on screen, its place in the round, and the way to its neighbours.
  const neighbour = (dir)=> byKey(stepRound(inRound(curRound).map((v) => v.key), current, dir))
  const paintTop = ()=> {
    const v = byKey(current), top = root.querySelector('.svp__top')
    if (!v || !top) return
    const keys = inRound(curRound).map((x) => x.key)
    top.querySelector('.svp__key').textContent = v.key
    top.querySelector('b').textContent = v.name
    top.querySelector('small').textContent = `Round ${curRound} · ${keys.indexOf(v.key) + 1} of ${keys.length}`
    top.querySelectorAll('[data-svp-step]').forEach((b) => { b.disabled = !neighbour(Number(b.dataset.svpStep)) })
    root.querySelector('.svp__alone').href = stageUrl(v)
  }
  const mark = ()=> {
    paintNow(); paintTop()
    if (idButton) {
      const id = sandboxId(sandbox, current)
      if (idButton.dataset.svpCopyId !== id) {
        idButton.dataset.svpCopyId = id
        idButton.querySelector('span').textContent = id
        idButton.title = `Copy ${id}`
        idStatus.textContent = ''
      }
    }
    root.querySelectorAll('[data-svp-key]').forEach((el) => {
      const isCur = el.dataset.svpKey === current
      el.toggleAttribute('data-current', isCur)
      // What the page shows, for every Nudge sent on it.
      if (el.hasAttribute('data-nudge-unit')) el.toggleAttribute('data-nudge-unit-current', isCur)
      const link = el.matches('a') ? el : el.querySelector('a')
      if (isCur) link?.setAttribute('aria-current', 'page'); else link?.removeAttribute('aria-current')
    })
  }
  const showRound = (r)=> {
    if (r === shown) return
    // Older rounds stand to the right in the strip, so an older round slides in from the right.
    const dir = newestFirst.indexOf(r) > newestFirst.indexOf(shown) ? 1 : -1
    shown = r
    paintSeg(); paintList(dir); paintRail(); mark()
  }

  // ── folded or open ──
  const applyFold = ()=> {
    place()
    edge.setAttribute('aria-valuemax', String(maxW())); edge.setAttribute('aria-valuenow', String(clampW(width)))
    const b = root.querySelector('[data-svp-fold]')
    if (phone) {
      b.innerHTML = ic(open ? 'x' : 'menu', 20)
      b.setAttribute('aria-label', open ? 'Close the sandbox menu' : 'Open the sandbox menu')
      b.setAttribute('aria-expanded', String(open)); b.title = ''
      return
    }
    b.innerHTML = ic(folded ? 'panel-left-open' : 'panel-left-close', 16)
    b.setAttribute('aria-label', folded ? 'Expand the sandbox bar' : 'Collapse the sandbox bar')
    b.setAttribute('aria-expanded', String(!folded))
    b.title = folded ? 'Expand' : 'Collapse'
  }
  const setOpen = (on)=> {
    if (!phone || open === on) return
    const inside = root.contains(document.activeElement)
    if (!on) { closeOlder(); disclose(false) }
    open = on
    applyFold(); fitKeyboard(); glide()
    if (inside) root.querySelector('[data-svp-fold]').focus({ preventScroll: true })
    if (on) list?.querySelector('[data-current]')?.scrollIntoView?.({ block: 'nearest' })
  }
  // The on-screen keyboard lies over the window without making it smaller; the open menu ends above it.
  const fitKeyboard = ()=> {
    const v = window.visualViewport
    const covered = phone && open && v && v.scale === 1 ? Math.round(docEl.clientHeight - v.height - v.offsetTop) : 0
    if (covered > 80) root.style.setProperty('--svp-kb', `${covered}px`); else root.style.removeProperty('--svp-kb')
  }
  window.visualViewport?.addEventListener('resize', fitKeyboard)
  window.visualViewport?.addEventListener('scroll', fitKeyboard)


  // ── the choice: drafts chosen across rounds, given to the agent through Groundworks Nudge ──
  const sendSec = root.querySelector('.svp__send')
  const sendText = root.querySelector('.svp__send-text')
  const sendTo = sendSec?.querySelector('.svp__send-to')
  const actionRow = sendSec?.querySelector('.svp__send-acts')
  const sendActions = actionRow?.querySelectorAll('[data-svp-send]')
  const draftKey = `${chosenKey}:draft`
  // What the agent gets: the comment and the marks as one text. This hidden field is what Nudge sends.
  const order = sendSec?.querySelector('[data-nudge-text]')
  const saveDraft = ()=> {
    try {
      if (order?.value) sessionStorage.setItem(draftKey, order.value)
      else sessionStorage.removeItem(draftKey)
    } catch { /* private mode */ }
  }
  const setDraft = (text)=> { marks?.load(text); saveDraft() }
  const recovery = root.querySelector('.svp__recovery')
  const sentSec = root.querySelector('.svp__sent')
  const nowEl = root.querySelector('.svp__now')
  let orders = [], agentName = null, agentWake = null, nudgeReady = docEl.hasAttribute('data-nudge-send-ready'), bridgeUp = false
  let source, ready = o.ready, allowUnready = false, failedWords = ''
  const pictures = new Set()
  const linkedRounds = new Map()
  const readLinkedRounds = ({ history, variants }) => {
    linkedRounds.clear()
    for (const entry of history ?? []) {
      if (!entry.nudge) continue
      const keys = variants.filter(v => roundOf(v) === entry.round).map(v => v.key)
      if (keys.length) linkedRounds.set(entry.nudge, { ...entry, keys })
    }
  }
  readLinkedRounds(o)
  const linkedRound = (order) => {
    if (order.intent?.id !== 'round') return
    const entry = linkedRounds.get(order.id)
    if (entry && !(Date.parse(entry.createdAt) < Date.parse(order.createdAt))) return entry
  }
  const unfinished = round => ready != null && !Object.hasOwn(ready, round)
  const held = ()=> !allowUnready && chosen.some(key => unfinished(roundOf(byKey(key))))
  const paintReadiness = ()=> {
    const el = root.querySelector('.svp__readiness')
    const newest = newestFirst[0]
    if (el) {
      el.hidden = !newest || !unfinished(newest) || (!sentSec?.hidden && shownOrders().some(order => linkedRound(order)?.round === newest))
      el.textContent = el.hidden ? '' : `Round ${newest} is still being built`
    }
    if (sendSec) {
      const blocked = held()
      sendSec.querySelector('[data-svp-anyway]').hidden = !blocked
      sendActions.forEach(button => { button.disabled = blocked })
    }
  }
  // A thread reports its own activity. Only the owner on this order may supply its link.
  const local = /^(localhost|127\.0\.0\.1|\[::1\])$|\.localhost$/.test(location.hostname)
  let runtime = null, thread = null
  const destination = root.querySelector('.svp__destination')
  const details = root.querySelector('.svp__details')
  // Make room for the disclosure even when its text wraps in a narrow sidebar.
  const detailSize = details ? new ResizeObserver(() => root.style.setProperty('--svp-details-h', `${details.offsetHeight}px`)) : null
  if (details) detailSize?.observe(details)
  const disclose = (open) => {
    if (!details || !destination) return
    details.hidden = !open
    if (open) destination.focus({ preventScroll: true })
    else root.style.removeProperty('--svp-details-h')
    destination.setAttribute('aria-expanded', String(open))
  }
  // A pointer press moves focus before click. Keep its target in place until the click lands.
  destination?.addEventListener('blur', () => { if (!root.matches(':active')) disclose(false) })
  const uuid = '[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}'
  const t3Link = new RegExp('^https://app\\.t3\\.codes/threads/' + uuid + '/' + uuid + '$', 'i')
  const activity = {
    input: 'Input needed in T3', waiting: 'T3 waiting', queued: 'T3 queued', running: 'T3 running',
    failed: 'T3 failed', interrupted: 'T3 interrupted', idle: 'Open T3',
  }
  const validThread = (value) => local && nudgeReady && bridgeUp && !mute && value &&
    typeof value.state === 'string' && Object.hasOwn(activity, value.state) && typeof value.href === 'string' && t3Link.test(value.href) ? value : null
  const paintDestination = (connected, description) => {
    if (!destination || !details) return
    const jump = root.querySelector('.svp__hint a')
    const current = connected && validThread(thread)
    jump.hidden = !current
    jump.toggleAttribute('data-input', !!current && current.state === 'input')
    if (current) { jump.href = current.href; jump.textContent = activity[current.state] + ' ↗' }
    else { jump.removeAttribute('href'); jump.textContent = '' }
    destination.querySelector('.svp__runtime').textContent = connected ? runtime ?? '' : ''
    const delivery = agentWake === 'push' ? 'Automatic' : agentWake === 'pull' ? 'Next message' : ''
    const ids = orders.filter(order => order.state !== 'copied').map(order => order.id).join(', ')
    // Plain words first, then the identifiers a colleague or agent may ask for, quieter and in mono.
    const rows = [
      ['Connection', connected ? 'Nudge connected' : description, false], ['Agent', connected && runtime, false],
      ['Delivery', connected && delivery, false], ['Sandbox', sandboxId(sandbox), true],
      ['Address', location.host, true], [ids.includes(',') ? 'Orders' : 'Order', ids, true],
    ]
    const list = document.createElement('dl')
    let gap = false
    for (const [term, value, tech] of rows) {
      if (!value) continue
      const dt = document.createElement('dt'), dd = document.createElement('dd')
      dt.textContent = term; dd.textContent = value
      if (tech) { dd.dataset.tech = ''; if (!gap) { dt.dataset.gap = ''; gap = true } }
      list.append(dt, dd)
    }
    details.replaceChildren(list)
  }
  let footAgent = null // the agent the foot line names
  const paintSendActions = (copyFirst)=> {
    if (!sendSec || copyFirst === sendSec.hasAttribute('data-svp-copy-first')) return
    sendSec.toggleAttribute('data-svp-copy-first', copyFirst)
    sendTo.hidden = !copyFirst
    sendSec.querySelector('[data-svp-anyway]').textContent = copyFirst ? 'Copy anyway' : 'Send anyway'
    for (const button of sendActions) {
      const intent = button.dataset.svpSend
      // The window-level Nudge handlers only receive buttons marked for delivery.
      if (copyFirst) button.removeAttribute('data-nudge-send')
      else button.dataset.nudgeSend = intent
      button.textContent = copyFirst ? COPY_LABELS[intent] : button.dataset.nudgeSendLabel
    }
  }
  /** The foot line: whom a send reaches right now, as Groundworks Nudge reports it. */
  const paintReach = ()=> {
    const el = root.querySelector('.svp__reach')
    if (!el) return
    const [link, words, ahead] = !nudgeReady ? ['none', 'Without Nudge: the choice is copied as text', 'Nudge is off: the choice is only copied as text']
      : mute ? ['none', 'Nudge is not answering: reload the page', 'Nudge is not answering: reload the page, or the choice is only copied']
      : !bridgeUp ? ['none', 'Nudge on, bridge not reachable', 'Bridge not reachable: the order waits in Nudge until it is back']
      : source === 'pending' || source === 'failed' ? ['none', `Nudge bridge: tab ${source === 'pending' ? 'registering' : 'not registered'}`, 'Wait for this tab to register, or copy the choice for chat']
      : !agentName ? ['idle', 'No agent connected · copy for chat', `Copy the choice for chat. Ask the agent to reconnect Nudge for ${sandboxId(sandbox) ?? 'this Sandbox'}.`]
      : agentWake === 'pull' ? ['idle', `Agent: ${agentName} · next turn`, `${agentName} reads this on its next turn`]
      : ['agent', `Agent: ${agentName}`, `A send goes to the agent ${agentName}`]
    el.dataset.link = link
    const connected = link === 'agent' || (link === 'idle' && !!agentName && agentWake === 'pull')
    el.dataset.plug = connected ? 'in' : source === 'pending' && nudgeReady && bridgeUp && !mute ? 'wait' : 'out'
    el.innerHTML = `${ic(connected ? 'plug' : 'unplug', 16)}<span>${esc(words)}</span>`
    footAgent = connected ? agentName : null
    paintSendActions(link === 'idle' && !agentName)
    paintDestination(connected, words)
    // Said once, at the foot; above the buttons only what to do when nobody listens.
    el.title = ahead
    if (sendTo) sendTo.textContent = link === 'idle' && !agentName ? ahead : ''
  }
  // Liveness: Nudge reports on change only, so the bar asks now and then. No answer while Nudge claims to be on
  // (an orphaned content script after an extension reload) is said, not hidden behind an old name.
  let mute = false, asked = 0
  const ask = ()=> {
    if (!nudgeReady || document.hidden) return
    asked = window.setTimeout(()=> { asked = 0; if (nudgeReady && !mute) { mute = true; paintReach(); paintSent() } }, 3000)
    document.dispatchEvent(new CustomEvent('groundworks-nudge:status-request'))
  }
  const askTimer = window.setInterval(()=> { if (!asked) ask() }, 10000)
  const onVisible = ()=> {
    if (document.hidden) return
    if (!asked) ask()
    if (readinessTimer) void pollReadiness()
  }
  document.addEventListener('visibilitychange', onVisible)
  let note = null // the words copied for the chat, without Nudge
  let noteTimer = 0
  const goneKey = GONE_KEY + sessionBase(location.href, page).pathname
  let gone = new Set()
  try { gone = new Set(JSON.parse(localStorage.getItem(goneKey) ?? '[]')) } catch { /* private mode */ }
  const hide = (id)=> { gone.add(id); try { localStorage.setItem(goneKey, JSON.stringify([...gone].slice(-60))) } catch { /* private mode */ } }
  const sendState = (words)=> { const p = sendSec?.querySelector('.svp__send-state'); if (p) p.textContent = words }
  let sendingChoice
  const marks = sendText && mountMarks(root, {
    view: ()=> {
      if (docEl.hasAttribute('data-svp-loading')) return { problem: 'Wait until the variant is on screen to mark it.' }
      if (!onStage) return { doc: document, key: current }
      let doc = null
      try { doc = onStage.el.contentDocument } catch { /* another origin */ }
      return doc?.body ? { doc, key: onStage.key, frame: onStage.el } : { problem: 'This variant comes from another address and cannot be marked.' }
    },
    phone: ()=> phone,
    busy: ()=> !!sendingChoice,
    say: (words)=> sendState(words),
    save: saveDraft,
    choose: (k)=> { if (byKey(k) && !chosen.includes(k)) choose(k) },
    visit: (k)=> { const v = byKey(k); if (!v) return false; setOpen(false); go(v); return true },
    proceed: ()=> {
      if (phone) setOpen(true)
      else if (folded) { folded = false; applyFold() }
      sendSec.querySelector('[data-svp-send]').focus()
    },
    pressed: (on)=> { for (const button of root.querySelectorAll('[data-svp-mark]')) button.setAttribute('aria-pressed', String(on)) },
  })
  const startMarking = ()=> { setOpen(false); marks.start() }
  if (marks) document.addEventListener('groundworks-nudge:mark', startMarking)
  const keyOf = (unitId)=> unitId.slice(unitId.lastIndexOf('/') + 1)
  /** What the steps leave open about an order, in words; empty when they say it all. */
  const orderState = (x) => {
    if (x.state === 'copied') return x.copyFirst ? 'Copied for chat. Paste the choice into the chat.' : 'Groundworks Nudge is not active: copied as text, paste it into the chat'
    if (x.state === 'done') {
      const verdict = x.intent?.id === 'final' ? 'final' : x.intent?.id === 'reject' ? 'rejected' : null
      if (verdict && x.units.every(u => byKey(keyOf(u.id))?.verdict === verdict)) {
        return verdict === 'final' ? 'Final choice saved' : 'Rejection saved'
      }
      const build = linkedRound(x)
      return build && !finished(x) ? roundState(build) : build && roundReady(build) ? roundState(build) : 'Done'
    }
    if (x.state === 'sending') return ''
    const build = linkedRound(x)
    if (build) return roundState(build)
    // The foot line names the current agent; an order names its own only when that is someone else.
    const other = x.agent && x.agent !== footAgent ? x.agent : ''
    if (pickedUp(x)) return other ? `With ${other}` : ''
    if (x.state === 'received') return `Arrives with the next message to ${x.agent || 'the agent'}`
    if (x.state === 'working') return other ? `Sent to ${other}` : ''
    if (x.state === 'stored') return 'Awaiting agent status'
    return x.agent ? `Waiting for ${x.agent}` : 'No agent is listening'
  }
  const pickedUp = (x)=> !!x.pickedUpAt && Number.isFinite(Date.parse(x.pickedUpAt))
  /** The orders worth showing: open ones, the copied words and, as a passing notice, the latest finished one. */
  const shownOrders = () => {
    const list = orders.filter((x) => !gone.has(x.id)), latest = list.filter(finished).at(-1)
    const shown = list.filter((x) => x === latest || !finished(x))
    return note ? [note, ...shown] : shown
  }
  /** A finish is news once: after ten seconds in view, or on its cross, it leaves with every earlier one, for good. */
  const leave = () => { for (const x of orders) if (finished(x)) hide(x.id); paintChosen() }
  let noticed = '', noticeLeft = 0, noticeTimer = 0
  // Moving over the drawer or focusing in it starts the seconds anew. `:hover` would stick once the pointer enters a frame.
  for (const type of ['pointermove', 'focusin']) sentSec?.addEventListener(type, () => { noticeLeft = 10 })
  const watchNotice = () => {
    const latest = shownOrders().filter((x) => x.state !== 'copied' && finished(x)).at(-1)?.id ?? ''
    if (latest === noticed) return
    noticed = latest; noticeLeft = 10; clearInterval(noticeTimer)
    // Seconds count only while it can be read: not in a background tab or behind a choice.
    if (latest) noticeTimer = window.setInterval(() => {
      if (document.hidden || !sentSec || sentSec.hidden) return
      if (--noticeLeft <= 0) leave()
    }, 1000)
  }
  const roundReady = ({ round })=> ready != null && !unfinished(round)
  const captured = ({ keys })=> keys.filter(key => pictures.has(key)).length
  const roundState = (build)=> {
    if (roundReady(build)) return `Round ${build.round} is ready`
    const count = captured(build), all = build.keys.length
    if (!o.thumbs) return 'Building'
    if (count < all) return `Building · ${count} of ${all} previews`
    return ready == null ? 'Previews captured' : 'Awaiting verification'
  }
  /** Finished: resolved with no linked round still in the making, or its linked round is ready. */
  const finished = (x)=> { const build = linkedRound(x); return build ? roundReady(build) || (ready == null && x.state === 'done') : x.state === 'done' }
  /** The order's way from sending to its result. Only what Nudge or the session reports moves it on. */
  const orderSteps = (x)=> {
    if (x.state === 'copied' || finished(x)) return ''
    const build = linkedRound(x)
    const waiting = !['sending', 'received', 'working', 'stored', 'done'].includes(x.state) && !pickedUp(x) && !build
    const steps = [x.state === 'sending' ? 'Sending' : waiting ? 'Stored' : 'Sent', 'Picked up',
      ...(x.intent?.id === 'round' ? [build ? `Round ${build.round}` : 'Next round', 'Ready'] : ['Done'])]
    const at = build ? 2 : pickedUp(x) ? 1 : 0
    const time = pickedUp(x) && new Date(x.pickedUpAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    return `<ol class="svp__steps" aria-label="Progress"${waiting ? ' data-tone="wait"' : ''}>${steps.map((word, i)=> {
      const building = build && i === 2 && at === 2
      const fill = i > at || (x.state === 'sending' && i === 0) ? 0 : building ? (o.thumbs ? captured(build) / build.keys.length : 0) : 1
      const seen = i === 1 && time ? ` title="${esc(`Picked up · ${x.agent || 'Agent'} · ${time}`)}"` : ''
      const meter = building && o.thumbs ? ` role="progressbar" aria-label="Round ${esc(build.round)} preview images" aria-valuemin="0" aria-valuenow="${captured(build)}" aria-valuemax="${build.keys.length}"` : ''
      return `<li class="svp__step"${i === at ? ' aria-current="step"' : ''}${seen}><span class="svp__step-bar"${meter}><i style="width:${fill * 100}%"></i></span><span>${esc(word)}</span></li>`
    }).join('')}</ol>`
  }
  let paintedOrders = ''
  const paintSent = ()=> {
    if (!sentSec) return
    watchNotice()
    const list = shownOrders()
    const show = list.length > 0 && !chosen.length
    sentSec.hidden = !show
    if (!show) { paintedOrders = ''; sentSec.innerHTML = ''; return }
    const html = `<ul class="svp__orders">${[...list].reverse().map(x => {
      const keys = x.units.map(u => keyOf(u.id).toUpperCase()).join(', ')
      const canEdit = nudgeReady && !['done', 'copied', 'sending'].includes(x.state) && !finished(x)
      const nudge = x.state !== 'copied' && x.label ? `Nudge #${String(x.label)}` : ''
      const copy = nudge ? `<button class="svp__nudge svp__order-copy" type="button" data-svp-copy="${esc(nudge)}" aria-label="Copy ${esc(nudge)}" title="Copy to name it in the chat">${esc(nudge)}</button>` : ''
      const name = x.units.length === 1 && byKey(keyOf(x.units[0].id))?.name
      const title = name ? `${x.intent?.label ?? 'Order'} · ${name}` : `${x.intent?.label ?? 'Order'} · ${keys}`
      const state = orderState(x)
      const over = finished(x)
      const check = over ? `<span class="svp__order-done" title="${esc(state)}">${ic('check', 18)}<span class="svp-sr">${esc(state)}</span></span>` : ''
      const words = canEdit
        ? `<button class="svp__order-text" type="button" data-svp-edit="${esc(x.id)}" data-nudge-withdraw="${esc(x.id)}" title="Change: pulls the order back">${x.text ? `"${esc(briefly(x.text))}"` : 'Add a note'}</button>`
        : x.text ? `<div class="svp__order-text" title="${esc(x.text)}">"${esc(briefly(x.text))}"</div>` : ''
      const away = canEdit ? '' : `<button class="svp__order-x" type="button" data-svp-gone="${esc(x.id)}" aria-label="Hide" title="Hide">${ic('x', 13)}</button>`
      const action = `<div class="svp__order" data-state="${esc(x.state)}">
        <div class="svp__order-title">${check}${copy}<span class="svp__order-what">${esc(title)}</span>${x.state === 'copied' ? '' : `<span class="svp__order-id svp-sr">${esc(x.id)}</span>`}${away}</div>
        ${words}${orderSteps(x)}${state && !over ? `<div class="svp__order-state">${esc(state)}</div>` : ''}</div>`
      const owner = validThread(x.thread)
      const jump = owner && owner.href !== validThread(thread)?.href
        ? `<a class="svp__thread" ${owner.state === 'input' ? 'data-input' : ''} href="${esc(owner.href)}" target="_blank" rel="noopener noreferrer">${activity[owner.state]} ↗</a>` : ''
      return `<li data-svp-order="${esc(x.id)}">${action}${jump}</li>`
    }).join('')}</ul>`
    if (paintedOrders === html) return
    const focused = document.activeElement?.closest('[data-svp-order]')
    const control = ['a', '[data-svp-copy]'].find(own => document.activeElement?.matches(own)) ?? 'button:not([data-svp-copy])'
    paintedOrders = html
    sentSec.innerHTML = html
    if (focused && !focused.isConnected) {
      sentSec.querySelector(`[data-svp-order="${CSS.escape(focused.dataset.svpOrder)}"] ${control}`)?.focus()
    }
  }
  const paintChosen = ()=> {
    try { if (chosen.length) sessionStorage.setItem(chosenKey, JSON.stringify(chosen)); else sessionStorage.removeItem(chosenKey) } catch { /* private mode */ }
    root.querySelectorAll('.svp__row[data-svp-key]').forEach((el) => {
      const on = chosen.includes(el.dataset.svpKey)
      el.toggleAttribute('data-chosen', on)
      el.toggleAttribute('data-nudge-unit-selected', on)
      el.querySelector('[data-svp-sel]')?.setAttribute('aria-checked', String(on))
    })
    paintSent()
    root.toggleAttribute('data-choosing', chosen.length > 0 || !!(sentSec && !sentSec.hidden))
    root.toggleAttribute('data-selecting', chosen.length > 0)
    paintReadiness()
    if (!sendSec) return
    sendSec.hidden = !chosen.length
    sendSec.querySelector('.svp__send-n').textContent = !chosen.length ? '' : chosen.length === 1 ? '1 variant chosen' : `${chosen.length} variants chosen`
    sendSec.querySelector('.svp__send-chips').innerHTML = chosen.map((k) => {
      const v = byKey(k)
      return `<span class="svp__send-chip"${unitAttrs(v)} data-nudge-unit-selected><span class="svp__key">${esc(k)}</span><span class="svp__send-name">${esc(v.name)}</span><button type="button" data-svp-sel="${esc(k)}" aria-label="Remove ${esc(v.name)} from the choice" title="Remove">${ic('x', 11)}</button></span>`
    }).join('')
  }
  const choose = (k)=> { allowUnready = false; chosen = toggleChoice(chosen, k, variants.map((v) => v.key)); sendState(''); paintChosen() }
  // An explicit copy or a page without Nudge leaves the choice as words for chat.
  const choiceWords = (b, text)=> `${b.dataset.nudgeSendLabel}: ${chosen.map(k => sandboxId(sandbox, k) ?? k).join(', ')}${text ? ` — ${text}` : ''}`
  const offerSend = (b)=> {
    if (held()) return
    marks?.rest()
    const copyFirst = !b.hasAttribute('data-nudge-send')
    if (!copyFirst && docEl.hasAttribute('data-nudge-send-ready')) {
      if (sendingChoice) return
      recovery.hidden = true
      const draft = order.value
      failedWords = choiceWords(b, draft.trim())
      sendState('Sending …')
      return
    }
    const selection = chosen
    const draft = order?.value ?? ''
    const text = draft.trim()
    const words = choiceWords(b, text)
    const copied = ()=> {
      note = { id: 'copied', intent: { id: b.dataset.svpSend, label: b.dataset.nudgeSendLabel }, text, units: selection.map((k) => ({ id: sandboxId(sandbox, k) ?? k, label: k })), state: 'copied', copyFirst }
      if (chosen === selection && (order?.value ?? '') === draft) {
        chosen = []
        setDraft(''); allowUnready = false
      }
      paintChosen()
      clearTimeout(noteTimer); noteTimer = setTimeout(() => { note = null; paintChosen() }, 8000)
    }
    const fallback = ()=> sendState(`${copyFirst ? 'Clipboard unavailable.' : 'Groundworks Nudge is not active.'} For the chat: ${words}`)
    try { void navigator.clipboard.writeText(words).then(copied, fallback) } catch { fallback() }
  }
  // Nudge reports on the button it carried; the event bubbles to the drawer (its detail is a JSON string).
  sendSec?.addEventListener('groundworks-nudge:sent', (e) => {
    let r = {}
    try { r = JSON.parse(String(e.detail)) } catch { return }
    if (r.state === 'sending') {
      sendingChoice = { button: e.target, selection: chosen, draft: order.value }
      sendState('Sending …')
      return
    }
    if (r.state === 'failed') {
      if (sendingChoice?.button === e.target) sendingChoice = null
      if (r.reason === 'nothing_selected') { sendState('No variant chosen.'); return }
      const reasons = { source: 'This tab did not register with the Nudge bridge.', storage_unavailable: 'Nudge could not save the choice.', bridge: 'The Nudge bridge did not accept the choice.' }
      const reason = Object.hasOwn(reasons, r.reason) ? reasons[r.reason] : 'Groundworks Nudge could not deliver this choice.'
      recovery.querySelector('[data-svp-failure]').textContent = `Selection not sent. ${reason} Retry or copy the choice for chat.`
      recovery.hidden = false
      sendState(''); paintReach()
      return
    }
    if ((r.state !== 'sent' && r.state !== 'queued') || !r.id) return
    const b = e.target
    const submitted = sendingChoice?.button === b ? sendingChoice : { selection: chosen, draft: order.value }
    if (sendingChoice?.button === b) sendingChoice = null
    // Shown at once; Nudge's next status report replaces it with what the bridge knows.
    const state = r.state === 'queued' ? 'waiting' : r.wake === 'pull' ? 'received' : r.wake === 'push' ? 'working' : 'stored'
    if (!orders.some((x) => x.id === r.id)) orders.push({ id: r.id, label: r.label, agent: r.recipient, intent: { id: b.dataset.nudgeSend, label: b.dataset.nudgeSendLabel }, text: submitted.draft.trim(), units: submitted.selection.map((k) => ({ id: sandboxId(sandbox, k) ?? k, label: k })), state })
    if (chosen === submitted.selection && order.value === submitted.draft) {
      chosen = []
      setDraft('')
    }
    allowUnready = false; recovery.hidden = true; paintReach()
    sendState('')
    paintChosen()
  })
  // What became of the orders: Groundworks Nudge tells the page on every change.
  const onStatus = (e)=> {
    let r = {}
    try { r = JSON.parse(String(e.detail)) } catch { return }
    clearTimeout(asked); asked = 0; mute = false
    nudgeReady = !!r.ready
    bridgeUp = !!r.bridge
    agentName = r.agent ?? null
    runtime = r.runtime ?? null
    thread = r.thread ?? null
    agentWake = r.wake ?? null
    source = r.source
    orders = (r.nudges ?? []).filter(x => x.intent && x.units?.length &&
      x.units.every(u => typeof u.id === 'string' && u.id === sandboxId(sandbox, keyOf(u.id))))
    paintReach()
    paintChosen()
  }
  document.addEventListener('groundworks-nudge:status', onStatus)
  // Nudge switched on or off: its ready mark on <html> is the truth for sending, the report only adds whom.
  const readyWatch = new MutationObserver(()=> {
    const on = docEl.hasAttribute('data-nudge-send-ready')
    if (on === nudgeReady) return
    nudgeReady = on
    if (!on) { bridgeUp = false; agentName = null; mute = false; clearTimeout(asked); asked = 0 } else ask()
    paintReach(); paintChosen()
  })
  readyWatch.observe(docEl, { attributes: true, attributeFilter: ['data-nudge-send-ready'] })
  // "Change": the order comes back into the choice while Nudge pulls it back from the agent (the same click,
  // `data-nudge-withdraw`). A done order cannot be pulled back; it reappears with the next status report.
  const editOrder = (id)=> {
    const x = orders.find((y) => y.id === id)
    if (!x) return
    chosen = x.units.map((u) => keyOf(u.id)).filter((k) => byKey(k))
    setDraft(x.text)
    orders = orders.filter((y) => y.id !== id)
    sendState(`Pulling #${x.label ?? id} back …`)
    paintChosen()
    sendText?.focus()
  }
  const onWithdrawn = (e)=> {
    let r = {}
    try { r = JSON.parse(String(e.detail)) } catch { return }
    sendState(r.ok ? 'Pulled back: change it and send again.' : 'Could not be pulled back: the order is done or gone.')
    document.dispatchEvent(new CustomEvent('groundworks-nudge:status-request'))
  }
  document.addEventListener('groundworks-nudge:withdrawn', onWithdrawn)
  // What the page shows right now, always in the DOM (its row may stand in another round): every Nudge on it names it.
  const paintNow = ()=> {
    if (!nowEl) return
    for (const a of ['data-nudge-unit', 'data-nudge-unit-id', 'data-nudge-unit-label', 'data-nudge-unit-current']) nowEl.removeAttribute(a)
    const v = byKey(current)
    const id = v && sandboxId(sandbox, v.key)
    if (!id) return
    nowEl.setAttribute('data-nudge-unit', 'sandbox-variant'); nowEl.setAttribute('data-nudge-unit-id', id)
    nowEl.setAttribute('data-nudge-unit-label', unitLabel(v)); nowEl.setAttribute('data-nudge-unit-current', '')
  }

  // ── the panel: what the variant on screen needs beyond its name, and what steers the experiment ──
  const panelSec = root.querySelector('.svp__panel')
  const infoBtn = root.querySelector('[data-svp-info]')
  let panelNow
  // A phone's menu shows the variants first; the explanation waits as one line below them.
  let sheetOpen = carried?.sheetOpen ?? !phone
  const warned = new Set()
  const warnOnce = (message)=> { if (!warned.has(message)) { warned.add(message); console.warn(message) } }
  const panelFor = (key)=> {
    const staged = wanted ? stages.find((x) => x.url === wanted) : undefined
    if (staged) {
      // The framed page says what its panel holds; until it does, the words come from here, without controls that
      // would steer this hidden page.
      if (staged.panel) return stagePanel(staged)
      const own = typeof o.panel === 'function' ? o.panel(key) : o.panel
      return own && { ...own, controls: undefined }
    }
    const given = typeof o.panel === 'function' ? o.panel(key) : o.panel
    // Legacy notes keep all they say; only the new panel shape is held to five points.
    if (!given) return panelFromNotes()
    if (given.text && given.text.length > MAX_TEXT) warnOnce(`Sandbox: text has ${given.text.length} characters; at most ${MAX_TEXT} (two or three lines) are intended.`)
    for (const point of given.points ?? []) if (point.length > MAX_POINT) warnOnce(`Sandbox: a point has ${point.length} characters and will not fit one line (at most ${MAX_POINT}): "${point}"`)
    if ((given.points?.length ?? 0) <= MAX_POINTS) return given
    warnOnce(`Sandbox: ${given.points.length} points supplied; ${MAX_POINTS} are shown. More belongs in the spec.`)
    return { ...given, points: given.points.slice(0, MAX_POINTS) }
  }
  const panelControls = (controls)=> {
    const at = controls.map((control, index) => [control, index])
    const fields = at.map(([control, index]) => control.kind !== 'select' ? '' : `<label class="svp-pn__field"><span class="svp-pn__label">${esc(control.label)}</span><span class="svp-pn__select"><select data-svp-ctl="${index}">${control.options.map((option) => `<option value="${esc(option.value)}"${option.value === control.value ? ' selected' : ''}>${esc(option.label)}</option>`).join('')}</select>${ic('chevron-down', 14)}</span></label>`).join('')
    const buttons = at.map(([control, index]) => control.kind === 'select' ? '' : `<button class="svp-pn__btn" type="button" data-svp-ctl="${index}">${ic(control.kind === 'copy' ? 'copy' : control.icon ?? '', 13)}<span>${esc(control.label)}</span></button>`).join('')
    return `<div class="svp-pn__controls">${fields}${buttons ? `<div class="svp-pn__btns">${buttons}</div>` : ''}</div>`
  }
  const sheetHtml = (panel)=> {
    const selected = byKey(current)
    const variant = panel.variant ?? (selected ? { key: current, name: selected.name, round: roundOf(selected) } : undefined)
    const title = panel.title ?? variant?.name ?? ''
    return `<div class="svp-sh__head">
        ${variant ? `<span class="svp-sh__badge" aria-hidden="true">${esc(variant.key)}</span>` : ''}
        <div class="svp-sh__titles">${variant ? `<p class="svp-sh__kicker">${variant.round ? `Round ${variant.round} · ` : ''}Variant ${esc(variant.key.toUpperCase())} · ${esc(variant.name)}</p>` : ''}<h2 class="svp-sh__title">${esc(title)}</h2></div>
        <button class="svp-sh__fold" type="button" data-svp-sheet-toggle aria-expanded="${sheetOpen}" aria-label="${sheetOpen ? 'Fold the explanation' : 'Open the explanation'}" title="${sheetOpen ? 'Fold' : 'Open'}">${ic(sheetOpen ? 'chevron-down' : 'chevron-up', 16)}</button>
      </div>
      ${sheetOpen ? `<div class="svp-sh__body">
        ${panel.text ? `<p class="svp-sh__text">${esc(panel.text)}</p>` : ''}
        ${panel.points?.length ? `<ul class="svp-sh__points">${panel.points.map((point) => `<li>${ic('check', 13)}<span title="${esc(point)}">${esc(point)}</span></li>`).join('')}</ul>` : ''}
        ${panel.controls?.length ? panelControls(panel.controls) : ''}
      </div>` : ''}`
  }
  const extras = document.createElement('div')
  extras.className = 'svp-sh__extras'
  const adopted = new Map()
  const adoptNoteChildren = ()=> {
    for (const [note, nodes] of adopted) if (!note.isConnected) { nodes.forEach((node) => node.remove()); adopted.delete(note) }
    document.querySelectorAll('.svp-note').forEach((note) => {
      if (!note.firstChild) return
      const moved = [...note.childNodes]
      extras.append(...moved)
      adopted.set(note, [...(adopted.get(note) ?? []), ...moved])
    })
  }
  const paintPanel = ()=> {
    paintHint()
    if (!list || !panelSec) return
    adoptNoteChildren()
    const focusedControl = root.contains(document.activeElement) ? document.activeElement.dataset?.svpCtl : undefined
    const panel = panelFor(current)
    panelNow = panel
    const hasExtras = !!extras.firstChild && !wanted
    const html = panel && (panel.title || panel.text || panel.points?.length || panel.controls?.length) || hasExtras ? sheetHtml(panel ?? {}) : ''
    panelSec.innerHTML = html
    if (html && sheetOpen && hasExtras) panelSec.querySelector('.svp-sh__body')?.append(extras)
    panelSec.hidden = !html
    infoBtn.hidden = !html
    root.toggleAttribute('data-panel', !!html)
    root.toggleAttribute('data-sheet-open', !!html && sheetOpen)
    if (focusedControl !== undefined) root.querySelector(`[data-svp-ctl="${focusedControl}"]`)?.focus()
  }
  const openPanel = ()=> {
    folded = false
    try { localStorage.setItem(foldKey, '0') } catch { /* private mode */ }
    applyFold()
    if (!sheetOpen) { sheetOpen = true; paintPanel() }
    if (panelSec.hidden) return
    panelSec.classList.remove('svp-pn--flash'); void panelSec.offsetWidth; panelSec.classList.add('svp-pn--flash')
    panelSec.focus({ preventScroll: true })
  }
  const isNoteChange = (node)=> node instanceof HTMLElement && (node.matches('.svp-note') || !!node.querySelector('.svp-note'))
  let noteFrame = 0
  const noteWatch = new MutationObserver((records) => {
    if (!records.some((record) => !root.contains(record.target) && (record.target instanceof Element && !!record.target.closest('.svp-note') || [...record.addedNodes, ...record.removedNodes].some(isNoteChange)))) return
    cancelAnimationFrame(noteFrame); noteFrame = requestAnimationFrame(paintPanel)
  })
  noteWatch.observe(document.body, { childList: true, subtree: true })
  const sheetRo = new ResizeObserver(() => root.style.setProperty('--svp-sheet-room', `${panelSec.offsetHeight + 12}px`))
  sheetRo.observe(panelSec)
  // The drawer grows with its marks; the last variants stay within reach above it.
  const sendRo = new ResizeObserver(() => root.style.setProperty('--svp-send-room', `${sendSec.offsetHeight + 12}px`))
  if (sendSec) sendRo.observe(sendSec)
  const onPanelChange = (e)=> {
    const select = e.target.closest?.('select[data-svp-ctl]')
    const control = select ? panelNow?.controls?.[Number(select.dataset.svpCtl)] : undefined
    if (select && control?.kind === 'select') control.onChange(select.value)
  }
  root.addEventListener('change', onPanelChange)

  /** Whether choosing this variant can stay on the page: the experiment repaints itself and the variant lives here. */
  const soft = (v)=> Boolean(o.onSelect) && onPage(v, page)
  const tellStage = (st, msg)=> { try { st.el.contentWindow?.postMessage(msg, '*') } catch { /* gone */ } }
  /** A framed page's panel, its controls passed on to it by their place. */
  const stagePanel = (st)=> ({ ...st.panel, controls: st.panel.controls?.map((c, i) =>
    c.kind === 'select' ? { ...c, onChange: (value)=> tellStage(st, { svp: 'control', i, value }) }
      : c.kind === 'button' ? { ...c, onClick: ()=> tellStage(st, { svp: 'control', i }) }
        : { kind: 'copy', label: c.label, text: ()=> c.text }) })
  const stageUrl = (v)=> { const u = new URL(v.key ? href(v) : homeAddress, location.href); u.searchParams.set('svp', 'off'); u.searchParams.delete('compare'); return u.href }
  /** The most recent first; the oldest frames beyond the warm few leave, never the one shown or asked for. */
  const trim = ()=> {
    const keep = stages.slice(0, maxStages())
    for (const x of stages.slice(maxStages())) if (x === onStage || x.url === wanted) keep.push(x); else x.el.remove()
    stages = keep
  }
  const showStage = (st)=> {
    onStage = st
    for (const x of stages) x.el.toggleAttribute('data-on', x === st)
    docEl.classList.add('svp-hosting'); docEl.removeAttribute('data-svp-loading')
    stages = [st, ...stages.filter((x) => x !== st)]
    trim()
    paintPanel()
    marks?.refresh()
    dispatchEvent(new CustomEvent('sandbox:stage', { detail: { key: st.key } }))
  }
  /** The frame for a variant, loading out of sight if it is not there yet. */
  const frameFor = (v)=> {
    const url = stageUrl(v)
    const have = stages.find((x) => x.url === url)
    if (have) return have
    const el = document.createElement('iframe')
    el.className = 'svp-host'
    el.title = `${v.key.toUpperCase()} · ${v.name}`
    const st = { url, key: v.key, el, panel: undefined, ran: false }
    // Right behind the one shown: a frame just asked for is the last to leave.
    stages.splice(onStage ? 1 : 0, 0, st)
    trim()
    el.addEventListener('load', () => { st.ran = true; if (wanted === url && onStage !== st) showStage(st); else if (onStage === st) marks?.refresh() })
    el.src = url
    document.body.append(el)
    return st
  }
  const toStage = (v)=> {
    const st = frameFor(v)
    wanted = st.url
    // A frame that has run shows at once; otherwise what shows stays until it stands, so nothing flashes empty.
    if (st.ran) showStage(st)
    else { docEl.setAttribute('data-svp-loading', ''); paintPanel() }
  }
  const leaveStage = ()=> {
    wanted = ''
    docEl.removeAttribute('data-svp-loading')
    if (!onStage) return
    onStage = null
    for (const x of stages) x.el.removeAttribute('data-on')
    if (!always) docEl.classList.remove('svp-hosting')
    dispatchEvent(new CustomEvent('sandbox:stage', { detail: { key: null } }))
  }
  // Clicking through a round is the usual walk: once a choice stands, the next variant loads out of sight, so the next
  // click shows at once. One at a time, and never more frames than are kept warm.
  let warmTimer = 0
  const warmNext = ()=> {
    clearTimeout(warmTimer)
    warmTimer = setTimeout(() => {
      if (destroyed || document.hidden || docEl.hasAttribute('data-svp-loading')) return
      const vs = inRound(curRound)
      const next = vs[vs.findIndex((v) => v.key === current) + 1]
      if (!next || !phone && (soft(next) || (onPage(next, page) && next.key === homeKey))) return
      frameFor(next)
    }, 1200)
  }
  /** A framed page tells what its panel holds; nobody else is heard. */
  const onStageMessage = (e)=> {
    const st = stages.find((x) => x.el.contentWindow === e.source)
    if (!st || !e.data || typeof e.data !== 'object' || e.data.svp !== 'panel') return
    st.panel = e.data.panel && typeof e.data.panel === 'object' ? e.data.panel : undefined
    st.ran = true
    // The page has run when it says this: it may show without waiting for its last picture.
    if (st.url === wanted && onStage !== st) showStage(st)
    else if (st.url === wanted) paintPanel()
  }
  addEventListener('message', onStageMessage)
  /** What shows beside the bar becomes this variant: in place, the page itself, or a frame on the stage. */
  // On a phone that is always a frame: only a viewport of its own below the top bar gives the result true `100dvh`,
  // media queries, sticky and fixed layers.
  const show = (v)=> {
    if (phone) { toStage(v); return }
    if (soft(v)) { leaveStage(); homeKey = v.key; o.onSelect(v.key); return }
    if (onPage(v, page) && v.key === homeKey) { leaveStage(); return }
    toStage(v)
  }
  const become = (k)=> {
    const v = byKey(k)
    if (!v) return
    marks?.rest()
    current = k
    const nextRound = curRound = roundOf(v)
    if (nextRound !== shown) { shown = nextRound; paintList(0); paintRail() }
    paintSeg(); mark()
    show(v)
    marks?.refresh()
    paintPanel()
    warmNext()
  }
  /** Choosing a variant never loads the bar: the address moves along where it can, so a reload opens what was shown. */
  const go = (v)=> {
    if (v.key === current) return
    const to = new URL(href(v), location.href)
    const state = history.state && typeof history.state === 'object' ? history.state : {}
    history.pushState({ ...state, svp: v.key }, '', to.origin === location.origin ? to.pathname + to.search + to.hash : location.href)
    become(v.key)
  }
  // Back and Forward walk the variants shown, without loading the bar.
  const onPop = (e)=> {
    const asked = e.state?.svp
    const k = typeof asked === 'string' && byKey(asked) ? asked : currentVariant(variants, param, location.search, page)
    if (!byKey(k) || k === current) return
    become(k)
  }
  addEventListener('popstate', onPop)

  /** What a phone frames: the variant on screen, or the page itself where a sandbox has no variants. */
  const framed = ()=> byKey(current) ?? (bare ? { key: '', name: opts.session ?? 'Sandbox' } : undefined)
  // Turned, unfolded or resized across the border: the bar moves, the variant stays.
  const onPhone = ()=> {
    if (phone === phoneMedia.matches) return
    closeOlder(); disclose(false)
    phone = phoneMedia.matches; open = false
    applyFold(); fitKeyboard()
    if (phone) { giveBack(); if (framed()) toStage(framed()) }
    else {
      if (!always && current === homeKey) leaveStage(); else if (byKey(current)) show(byKey(current))
      soon()
    }
    marks?.rest(); marks?.refresh()
    paintPanel(); glide()
  }
  phoneMedia.addEventListener('change', onPhone)

  const resetAll = ()=> { if (onStage) tellStage(onStage, { svp: 'reset' }); else o.onReset?.() }

  // ── "Older": a speech bubble below its button; one at a time, closed by a choice, Escape or a press outside ──
  let menu = null
  const closeOlder = (refocus = false)=> {
    if (!menu) return
    const { el, anchor } = menu
    menu = null
    removeEventListener('pointerdown', outside, true); removeEventListener('resize', placeOlder); removeEventListener('blur', onBlurOlder)
    try { if (el.matches(':popover-open')) el.hidePopover() } catch { /* not supported */ }
    el.remove()
    if (refocus && anchor.isConnected) anchor.focus()
    else if (refocus) seg?.querySelector('[data-svp-older]')?.focus()
  }
  function outside(e) { if (menu && !menu.el.contains(e.target) && !menu.anchor.contains(e.target)) closeOlder() }
  // A press inside the stage never reaches this window; the window losing focus to it closes "Older" too.
  function onBlurOlder() { closeOlder() }
  function placeOlder() {
    if (!menu) return
    const { el, anchor } = menu
    const a = anchor.getBoundingClientRect()
    const mid = a.left + a.width / 2
    const left = Math.max(8, Math.min(mid - 28, innerWidth - el.offsetWidth - 8))
    el.style.left = `${left}px`
    el.style.top = `${a.bottom + 10}px`
    el.style.setProperty('--svp-tip', `${mid - left}px`)
  }
  const openOlder = (anchor)=> {
    if (menu) { closeOlder(); return }
    const el = document.createElement('div')
    el.className = 'svp-menu'
    el.setAttribute('role', 'dialog')
    el.setAttribute('aria-label', 'Older rounds')
    el.innerHTML = '<p class="svp-menu__title">Older rounds</p>' + older.map((r) => {
      const vs = inRound(r)
      return `<button type="button" class="svp-menu__round" data-svp-r="${r}"><b>Round ${r}</b><span class="svp-menu__line">${esc(o.rounds?.[r] ?? '')}</span><span class="svp-menu__keys">${esc(vs[0].key.toUpperCase())}–${esc(vs[vs.length - 1].key.toUpperCase())} · ${vs.length}</span></button>`
    }).join('')
    // Its clicks are handled by the shield below, like the bar's.
    const onClick = (e)=> {
      const b = e.target.closest('[data-svp-r]')
      if (!b) return
      closeOlder(); showRound(Number(b.dataset.svpR))
      seg?.querySelector('[data-svp-older]')?.focus()
    }
    document.body.appendChild(el)
    // The top layer where the browser has it, so nothing of the page covers the bubble.
    if (typeof el.showPopover === 'function') { el.popover = 'manual'; try { el.showPopover() } catch { /* not supported */ } }
    menu = { el, anchor, onClick }
    placeOlder()
    addEventListener('pointerdown', outside, true); addEventListener('resize', placeOlder); addEventListener('blur', onBlurOlder)
    el.querySelector('button')?.focus()
  }

  // ── events: the handlers run from the shield below, which keeps the events away from the page ──
  const onBarClick = (e)=> {
    const t = e.target
    if (t.closest('.svp__destination')) { disclose(!!details?.hidden); return }
    if (details && !details.hidden) disclose(false)
    const copyId = t.closest('[data-svp-copy-id]')
    if (copyId) {
      const id = copyId.dataset.svpCopyId
      const confirm = message => { if (copyId.dataset.svpCopyId === id) idStatus.textContent = message }
      if (!navigator.clipboard) confirm('ID could not be copied')
      else void navigator.clipboard.writeText(id).then(() => confirm('ID copied'), () => confirm('ID could not be copied'))
      return
    }
    if (marks?.onClick(t)) return
    if (t.closest('[data-svp-mark]')) { startMarking(); return }
    const sel = t.closest('[data-svp-sel]')
    if (sel) { e.preventDefault(); choose(sel.dataset.svpSel); return }
    if (t.closest('[data-svp-clear]')) { marks.rest(); chosen = []; allowUnready = false; recovery.hidden = true; sendState(''); paintChosen(); return }
    if (t.closest('[data-svp-anyway]')) { allowUnready = true; paintReadiness(); return }
    if (t.closest('[data-svp-dismiss-failed]')) { recovery.hidden = true; return }
    if (t.closest('[data-svp-copy-failed]')) {
      const message = failedWords || ''
      const fallback = ()=> sendState(message)
      try { void navigator.clipboard.writeText(message).then(()=> sendState('Copied for chat.'), fallback) } catch { fallback() }
      return
    }
    const copy = t.closest('[data-svp-copy]')
    if (copy) {
      const words = copy.dataset.svpCopy
      const say = (done)=> {
        copy.textContent = done ? 'Copied' : 'Not copied'; copy.toggleAttribute('data-done', done)
        setTimeout(()=> { if (copy.isConnected) { copy.textContent = words; copy.removeAttribute('data-done') } }, 1400)
      }
      try { void navigator.clipboard.writeText(words).then(()=> say(true), ()=> say(false)) } catch { say(false) }
      return
    }
    const edit = t.closest('[data-svp-edit]')
    if (edit) { editOrder(edit.dataset.svpEdit); return }
    const away = t.closest('[data-svp-gone]')
    if (away) { const id = away.dataset.svpGone; if (id === 'copied') note = null; else if (orders.some((x) => x.id === id && finished(x))) { leave(); return } else hide(id); paintChosen(); return }
    const give = t.closest('[data-svp-send]')
    if (give) { offerSend(give); return }
    if (t.closest('[data-svp-info]')) { openPanel(); return }
    if (t.closest('[data-svp-sheet-toggle]')) { sheetOpen = !sheetOpen; paintPanel(); root.querySelector('[data-svp-sheet-toggle]')?.focus(); return }
    const panelButton = t.closest('button[data-svp-ctl]')
    const panelControl = panelButton ? panelNow?.controls?.[Number(panelButton.dataset.svpCtl)] : undefined
    if (panelButton && panelControl) {
      if (panelControl.kind === 'button') panelControl.onClick()
      if (panelControl.kind === 'copy') {
        void navigator.clipboard?.writeText(panelControl.text()).then(() => {
          panelButton.innerHTML = `${ic('check', 13)}<span>Copied</span>`
          setTimeout(() => { if (panelButton.isConnected) panelButton.innerHTML = `${ic('copy', 13)}<span>${esc(panelControl.label)}</span>` }, 1600)
        }, () => { panelButton.innerHTML = `${ic('x', 13)}<span>Not copied</span>` })
      }
      return
    }
    const step = t.closest('[data-svp-step]')
    if (step) { const v = neighbour(Number(step.dataset.svpStep)); if (v) go(v); return }
    if (phone && t.closest('[data-svp-fold], [data-svp-open]')) { setOpen(!open); return }
    if (t.closest('[data-svp-fold]')) { folded = !folded; try { localStorage.setItem(foldKey, folded ? '1' : '0') } catch { /* private mode */ } applyFold(); return }
    const tab = t.closest('[data-svp-round]')
    if (tab) { showRound(Number(tab.dataset.svpRound)); return }
    const old = t.closest('[data-svp-older]')
    if (old) { openOlder(old); return }
    if (t.closest('[data-svp-reset]')) { resetAll(); return }
    const pick = t.closest('[data-svp-pick]')
    if (!pick) return
    const k = pick.dataset.svpPick
    // Shift chooses the variant for the agent instead of opening it.
    if (e.shiftKey && list) { e.preventDefault(); choose(k); return }
    // Modified or auxiliary clicks remain links. A plain click goes there and the bar stays: in place where the
    // experiment repaints itself, otherwise on the stage.
    if (e.ctrlKey || e.metaKey || e.altKey || e.button > 0) return
    const v = byKey(k)
    if (v) { e.preventDefault(); go(v); setOpen(false) }
  }
  // The round strip is a tab list: arrows move between rounds and stop at the ends, Home and End go to the newest and
  // the oldest standing. "Older" takes focus but opens only on Enter or Space (its click).
  const onStripKey = (e)=> {
    const tab = seg?.contains(e.target) && e.target.closest('.svp__opt')
    // With Alt, Ctrl or ⌘ the keys belong to the browser (Alt+← is back).
    if (!tab || e.altKey || e.ctrlKey || e.metaKey) return
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) return
    e.preventDefault()
    const tabs = [...seg.querySelectorAll('.svp__opt')]
    const i = tabs.indexOf(tab)
    const fwd = e.key === 'ArrowRight' || e.key === 'ArrowDown'
    const j = e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : Math.max(0, Math.min(tabs.length - 1, i + (fwd ? 1 : -1)))
    const next = tabs[j]
    if (next.dataset.svpRound) showRound(Number(next.dataset.svpRound))
    seg.querySelector(next.dataset.svpRound ? `[data-svp-round="${next.dataset.svpRound}"]` : '[data-svp-older]')?.focus()
  }
  // In the list, ↑ ↓ step through the round: the page goes there.
  const onListKey = (e)=> {
    const t = e.target
    if ((e.key !== 'ArrowDown' && e.key !== 'ArrowUp') || !t.closest('.svp__list, .svp__rail')) return
    e.preventDefault()
    const keys = inRound(shown).map((v) => v.key)
    const dir = e.key === 'ArrowDown' ? 1 : -1
    const next = stepRound(keys, t.closest('[data-svp-key]')?.dataset.svpKey ?? current, dir)
    if (next) go(byKey(next))
  }
  // Esc closes the open explanation or "Older"; otherwise Escape belongs to the app.
  // Keys whose keydown the bar kept: their keyup is the bar's too, wherever focus is by then.
  const keysInBar = new Set()
  const onKey = (e)=> {
    // An open "Older", connection line or phone menu closes on Esc before a mark does.
    if (!(e.key === 'Escape' && (menu || open || (details && !details.hidden))) && marks?.onKey(e)) {
      e.preventDefault(); keysInBar.add(e.code); e.stopImmediatePropagation()
      if (open) setOpen(false)
      return
    }
    if (e.key === 'Escape' && details && !details.hidden) {
      e.preventDefault(); keysInBar.add(e.code); e.stopImmediatePropagation(); disclose(false); destination?.focus(); return
    }
    const inOpenSheet = e.key === 'Escape' && sheetOpen && panelSec?.contains(e.target)
    if (e.key === 'Escape' && open && !inOpenSheet && !menu) { e.preventDefault(); keysInBar.add(e.code); e.stopImmediatePropagation(); setOpen(false); return }
    if (e.key !== 'Escape' || (!inOpenSheet && !menu)) return
    // Handled here, so no later listener of the page hears it either.
    keysInBar.add(e.code); e.stopImmediatePropagation()
    if (inOpenSheet) { e.preventDefault(); sheetOpen = false; paintPanel(); root.querySelector('[data-svp-sheet-toggle]')?.focus() }
    else closeOlder(true)
  }
  addEventListener('keydown', onKey, true)
  // Apart from the result, in events too: a press, click or key in the bar or "Older" never reaches the
  // app's own handlers (a click-outside that closes a card, a shortcut), so choosing cannot change the page under it.
  // The window sees every event first, while capturing: the bar's own handlers run here, and the event goes no
  // further — not to the page's elements, its document, nor its later window listeners. Stopping an event does not
  // prevent the browser's default, so links, focus and button activation work as usual. A window listener the page
  // registered before the bar still runs first; the browser offers no earlier place.
  // An event belongs to where it began. A press is the bar's when it lands in the bar, and its release and the click
  // it makes are the bar's too — per pointer, finger and mouse — so a drag that starts in the page ends for the page,
  // even over the bar. A key is the bar's when its keydown went to the bar; its keyup follows it. Everything else is
  // judged by its target. Events the page dispatches itself, without a press of the bar, are judged by their target.
  const PRESS = ['pointerdown', 'mousedown', 'touchstart'], RELEASE = ['pointerup', 'pointercancel', 'mouseup', 'touchend', 'touchcancel']
  const CLICKS = ['click', 'dblclick', 'auxclick']
  // Scrolling the bar's list stays in the bar too; these listeners never cancel, so they stay passive.
  const SCROLL = ['wheel', 'touchmove', 'scroll', 'scrollend']
  const ISOLATED = [...PRESS, ...RELEASE, ...CLICKS, 'contextmenu', 'keydown', 'keypress', 'keyup', 'change']
  const presses = new Map()
  // The last release, from the pointer events that every press has (a page may cancel the mouse ones): whether it was
  // the primary button, whose click follows, or another, whose auxclick follows; and whether its press was the bar's.
  let lastRelease = null
  const pressKeys = (e)=> e.type.startsWith('touch') ? [...e.changedTouches].map((t) => `t${t.identifier}`) : [e.type.startsWith('pointer') ? `p${e.pointerId}` : 'm']
  const ours = (e, inBar)=> {
    // Dispatched by the page itself: judged by its target, and no press or key of the bar's is changed by it.
    if (!e.isTrusted) return inBar
    if (PRESS.includes(e.type)) { for (const k of pressKeys(e)) presses.set(k, inBar); return inBar }
    if (RELEASE.includes(e.type) || e.type === 'touchmove') {
      const keys = pressKeys(e).filter((k) => presses.has(k))
      const from = keys.length ? keys.some((k) => presses.get(k)) : inBar
      if (e.type === 'touchmove') return from
      for (const k of keys) presses.delete(k)
      if (e.type === 'pointerup') lastRelease = { primary: e.button === 0, from }
      return from
    }
    if (CLICKS.includes(e.type) && e.detail > 0 && lastRelease && lastRelease.primary === (e.type !== 'auxclick')) {
      const { from } = lastRelease
      if (e.type !== 'dblclick') lastRelease = null
      return from || inBar
    }
    if (e.type === 'keyup') return keysInBar.delete(e.code)
    if (e.type === 'keydown' && inBar) keysInBar.add(e.code)
    return inBar
  }
  let resize = null
  const setWidth = (w, keep = true)=> {
    width = clampW(w)
    docEl.style.setProperty('--svp-w', `${width}px`)
    edge.setAttribute('aria-valuenow', String(width))
    edge.setAttribute('aria-valuemax', String(maxW()))
    if (keep) try { if (width === W) localStorage.removeItem(WIDTH_KEY); else localStorage.setItem(WIDTH_KEY, String(width)) } catch { /* storage unavailable */ }
  }
  const finishResize = (e)=> {
    if (!resize || e.pointerId !== resize.id) return
    const from = resize; resize = null
    docEl.classList.remove('svp-resizing')
    try { edge.releasePointerCapture(from.id) } catch { /* capture already lost */ }
    if (!from.moved) return
    if (e.type === 'pointerup' && e.clientX < FOLD_AT) {
      setWidth(from.w); folded = true
      try { localStorage.setItem(foldKey, '1') } catch { /* storage unavailable */ }
      applyFold()
    } else setWidth(width)
  }
  const moveResize = (e)=> {
    if (!resize || e.pointerId !== resize.id) return
    if (!resize.moved && Math.abs(e.clientX - resize.x) < 3) return
    resize.moved = true
    setWidth(resize.w + e.clientX - resize.x, false)
    e.preventDefault(); e.stopImmediatePropagation()
  }
  const edgeKey = (e)=> {
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
    if (step) setWidth(width + step * (e.shiftKey ? 64 : 16))
    else if (e.key === 'Home') setWidth(MIN_W)
    else if (e.key === 'End') setWidth(maxW())
    else return
    e.preventDefault()
  }
  addEventListener('pointermove', moveResize, true)
  const shield = (e)=> {
    const t = e.target
    const inEdge = t instanceof Node && edge.contains(t)
    if (inEdge && e.type === 'pointerdown' && e.button === 0 && !resize) {
      e.preventDefault()
      resize = { id: e.pointerId, x: e.clientX, w: clampW(width), moved: false }
      try { edge.setPointerCapture(e.pointerId) } catch { /* synthetic pointer */ }
      docEl.classList.add('svp-resizing')
    }
    if (e.type === 'pointerup' || e.type === 'pointercancel') finishResize(e)
    if (inEdge && e.type === 'dblclick') setWidth(W)
    // Safari takes the focus from the text when a button is pressed. That would lay the phone's drawer out anew under the
    // finger and the press would miss, so the text keeps its focus and the keyboard stays.
    if (phone && e.type === 'mousedown' && t instanceof Element && t.closest('.svp__send button')) e.preventDefault()
    if (inEdge && e.type === 'keydown') edgeKey(e)
    const inMenu = t instanceof Node && !!menu?.el.contains(t)
    const inBar = inMenu || (t instanceof Node && root.contains(t))
    if (!ours(e, inBar)) return
    // Native legacy controls need their existing DOM listeners. Bubble is fenced at the root;
    // page capture listeners still observe them. The explicit panel API uses full isolation.
    if (t instanceof Node && extras.contains(t)) return
    if (e.type === 'change' && inBar) onPanelChange(e)
    if (e.type === 'pointerdown') outside(e)
    if (e.type === 'click' && inBar) (inMenu ? menu.onClick : onBarClick)(e)
    if (e.type === 'keydown' && inBar && !inMenu) { onStripKey(e); onListKey(e) }
    // The bar's Nudge controls stay away from the page, but Groundworks Nudge, which listens on the window too, must
    // still hear their trusted click to carry the choice.
    if (e.type === 'click' && t instanceof Element && t.closest('[data-nudge-send], [data-nudge-withdraw]')) { e.stopPropagation(); return }
    e.stopImmediatePropagation()
  }
  for (const type of ISOLATED) {
    addEventListener(type, shield, true)
    root.addEventListener(type, e => { if (e.target instanceof Node && extras.contains(e.target)) e.stopPropagation() })
  }
  for (const type of SCROLL) addEventListener(type, shield, { capture: true, passive: true })
  // A release can be lost (a context menu, focus leaving the window); a stale press must not claim later events.
  const forget = ()=> { if (resize) finishResize({ type: 'pointercancel', pointerId: resize.id }); presses.clear(); keysInBar.clear(); lastRelease = null }
  addEventListener('blur', forget)

  // ── room for the bar ──
  // The page's margin moves what flows; a layer the page pins full-width (an app bar, an app laid out with
  // `position: fixed; inset: 0`) ignores it. Such a layer gets the bar's width as its left edge — as a variable, so
  // folding moves it along — and its own values back when it stops being pinned and on destroy.
  // Which layers? The browser says what lies under the bar: every check asks for the elements at points down the bar's
  // right edge, so a layer is found however it got there (a class on <html>, a parent shown again, a slide-in that has
  // ended), and a check reads the styles of those few elements and of the layers moved before, not of the whole page.
  // Not found: layers thinner than the 6 px between points, layers with `pointer-events: none`, layers inside shadow DOM.
  const shifted = new Map()
  const PROPS = ['left', 'width']
  const inlineOf = (el)=> PROPS.map((p) => [p, el.style.getPropertyValue(p), el.style.getPropertyPriority(p)])
  const restore = (el, saved)=> { for (const [p, v, prio] of saved) { el.style.removeProperty(p); if (v) el.style.setProperty(p, v, prio) } }
  const outsideBar = (el)=> !root.contains(el) && !menu?.el.contains(el) && el !== document.body && el !== docEl
  /** Pinned at the left edge across most of the window, by the page's own styles. */
  const pinnedFullWidth = (el)=> {
    if (el.hasAttribute('popover') || el.matches('dialog')) return false
    const cs = getComputedStyle(el)
    if (cs.position !== 'fixed' || parseFloat(cs.left) !== 0) return false
    return parseFloat(cs.right) === 0 || el.getBoundingClientRect().width >= innerWidth * 0.6
  }
  /** Fixed to the window, not to an ancestor that holds its fixed descendants (a transform, filter or containment). */
  const toWindow = (el)=> {
    for (let a = el.parentElement; a && a !== docEl; a = a.parentElement) {
      const cs = getComputedStyle(a)
      if (cs.transform !== 'none' || cs.perspective !== 'none' || cs.filter !== 'none' || (cs.backdropFilter ?? 'none') !== 'none'
        || [cs.translate, cs.rotate, cs.scale].some((v) => v && v !== 'none')
        || /transform|translate|rotate|scale|perspective|filter/.test(cs.willChange) || /paint|layout|strict|content/.test(cs.contain)
        || (cs.containerType ?? 'normal') !== 'normal' || cs.contentVisibility === 'auto') return false
    }
    return true
  }
  /** Moves a layer beside the bar; returns what the bar wrote, to tell it apart from what the page writes later. */
  const shift = (el)=> {
    const wrote = { left: `var(--svp-w, ${W}px)` }
    // A layer as wide as the window narrows by the bar, so it does not run out on the right; a layer of its own width
    // (centred between left 0 and right 0) keeps it.
    if (el.getBoundingClientRect().width >= innerWidth - 1) wrote.width = `calc(100% - var(--svp-w, ${W}px))`
    for (const [p, v] of Object.entries(wrote)) el.style.setProperty(p, v, 'important')
    return wrote
  }
  const unchanged = (el, wrote)=> Object.entries(wrote).every(([p, v]) => el.style.getPropertyValue(p) === v && el.style.getPropertyPriority(p) === 'important')
  const makeRoom = ()=> {
    // On a phone the result stands in its own viewport: nothing to move.
    if (phone) return
    // Layers moved before: gone, rewritten by the page (forgotten; its new values are its own, and the search below
    // finds it again if it is still pinned), or no longer pinned (given back). A layer that keeps the bar's values is
    // only read, never touched, so its own transitions do not restart.
    for (const [el, { saved, wrote }] of shifted) {
      if (!el.isConnected) shifted.delete(el)
      else if (!unchanged(el, wrote)) {
        // Rewritten in part: what the page wrote stays, what the bar wrote goes back to the page's value.
        restore(el, saved.filter(([p]) => p in wrote && el.style.getPropertyValue(p) === wrote[p]))
        shifted.delete(el)
      } else if (getComputedStyle(el).position !== 'fixed') { restore(el, saved); shifted.delete(el) }
    }
    const edge = Math.max(1, root.getBoundingClientRect().width - 2)
    const seen = new Set()
    for (let y = 1; y < innerHeight; y += 6) {
      for (const el of document.elementsFromPoint(edge, y)) {
        if (seen.has(el) || shifted.has(el)) continue
        seen.add(el)
        if (!outsideBar(el) || !pinnedFullWidth(el) || !toWindow(el)) continue
        const saved = inlineOf(el)
        shifted.set(el, { saved, wrote: shift(el) })
      }
    }
    // The bar's own style changes are not page changes.
    watch.takeRecords()
  }
  const giveBack = ()=> { for (const [el, { saved }] of shifted) restore(el, saved); shifted.clear() }
  // At most one check per 120 ms, and never postponed: a page that changes on every frame still gets checked.
  let roomTimer
  const onResize = ()=> { if (!folded && !phone) { docEl.style.setProperty('--svp-w', `${clampW(width)}px`); edge.setAttribute('aria-valuenow', String(clampW(width))); edge.setAttribute('aria-valuemax', String(maxW())) } }
  addEventListener('resize', onResize)
  const soon = ()=> { if (!roomTimer) roomTimer = setTimeout(() => { roomTimer = undefined; makeRoom() }, 120) }
  const watch = new MutationObserver((records) => { if (records.some((m) => !root.contains(m.target) && !menu?.el.contains(m.target))) soon() })
  // A transition or animation that ends can leave a layer pinned where it was not before.
  const SETTLE = ['resize', 'transitionend', 'animationend']
  watch.observe(docEl, { childList: true, subtree: true, attributes: true })
  for (const type of SETTLE) addEventListener(type, soon, true)
  makeRoom()

  paintSeg(); paintList(0); paintRail(); mark(); paintPanel(); paintChosen(); applyFold()
  try { marks?.load(sessionStorage.getItem(draftKey) ?? '') } catch { /* private mode */ }
  if ((always || phone) && framed()) toStage(framed())
  marks?.refresh()
  // The preview's own server: when it stops answering, the bar says so instead of new rounds quietly not arriving.
  // Locally and in development only, never under tests.
  const downEl = document.createElement('p')
  downEl.className = 'svp__down'; downEl.setAttribute('role', 'status'); downEl.hidden = true
  downEl.textContent = 'Preview stopped: ask the agent to restart it. New rounds arrive only after that.'
  root.querySelector('.svp__head').after(downEl)
  let checking = false
  const checkPreview = async ()=> {
    if (checking || document.hidden) return
    checking = true
    try { const r = await fetch(location.pathname, { method: 'HEAD', cache: 'no-store' }); downEl.hidden = r.status < 500 && r.status !== 404 }
    catch { downEl.hidden = false } finally { checking = false }
  }
  const liveTimer = local && dev && import.meta.env?.MODE !== 'test' ? setInterval(() => { void checkPreview() }, 15000) : 0
  // A comparison address from before #232 is cleaned out.
  if (query.has('compare')) { const u = new URL(location.href); u.searchParams.delete('compare'); history.replaceState(history.state, '', u) }
  // The bar speaks for itself: Groundworks Nudge keeps its own toolbar out of sight here but stays on.
  if (!bare) docEl.setAttribute('data-nudge-chrome', 'quiet')
  if (!bare && sandbox && location.protocol === 'https:' && location.hostname.endsWith('.localhost') &&
      location.hostname.split('.').includes('sandbox') && !navigator.webdriver &&
      !window.__groundworksSandboxT3 && !docEl.hasAttribute('data-nudge-send-ready')) {
    connectLocalT3Sandbox(sandbox)
  }
  paintReach()
  document.dispatchEvent(new CustomEvent('groundworks-nudge:status-request'))
  // The current variant's row in view, without moving the page.
  root.querySelector('.svp__list [data-current]')?.scrollIntoView?.({ block: 'nearest' })
  if (carried && list) list.scrollTop = carried.scroll
  // The strip's widths change once the font has arrived: place the field again then.
  void document.fonts?.ready.then(glide)

  let destroyed = false
  let pollingReady = false
  const pictureProbes = new Map()
  const pollReadiness = async ()=> {
    if (pollingReady || document.hidden) return
    pollingReady = true
    try {
      const url = new URL('session.json', sessionBase(location.href, page))
      const response = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(2500) })
      if (!response.ok) return
      const session = await response.json()
      if (destroyed) return
      if (session.ready && typeof session.ready === 'object' && !Array.isArray(session.ready)) ready = session.ready
      if (Array.isArray(session.variants) && Array.isArray(session.history)) readLinkedRounds(session)
      paintSent()
      paintReadiness()
      if (o.thumbs && !sentSec?.hidden) {
        const keys = shownOrders().flatMap(order => {
          const build = linkedRound(order)
          return build && (ready == null || unfinished(build.round)) ? build.keys : []
        })
        for (const key of new Set(keys)) {
          if (pictures.has(key) || !/^[a-z]+$/.test(key) || pictureProbes.has(key)) continue
          const image = new Image()
          pictureProbes.set(key, image)
          image.onload = () => { pictureProbes.delete(key); pictures.add(key); paintSent() }
          image.onerror = () => pictureProbes.delete(key)
          image.src = `${o.thumbs}${key}.webp?v=${Date.now()}`
        }
      }
    } catch { /* retain the last observed readiness */ }
    finally { pollingReady = false }
  }
  // Probe more often while a requested round is in flight. Idle tabs keep the slow fallback.
  let lastProbe = 0
  const readinessTimer = local && (ready != null || o.history) ? window.setInterval(() => {
    const active = orders.some(order => order.intent?.id === 'round' && order.state !== 'done')
    if (active || Date.now() - lastProbe >= 4000) { lastProbe = Date.now(); void pollReadiness() }
  }, 1000) : 0
  const retries = [], probes = new Set()
  const seenKey = SEEN_KEY + sessionBase(location.href, page).pathname + ':' + (o.session ?? '')
  const askForThumbs = (r)=> {
    if (!o.thumbs) return
    for (const ms of THUMB_RETRY_MS) retries.push(setTimeout(() => {
      for (const v of inRound(r)) {
        if ([...root.querySelectorAll(`[data-svp-key="${CSS.escape(v.key)}"] .svp__thumb img`)].some(img => img.naturalWidth > 0)) continue
        const probe = new Image(), rev = Date.now()
        probes.add(probe)
        probe.onload = ()=> {
          probes.delete(probe)
          if (destroyed) return
          missingThumbs.delete(v.key); paintHint()
          thumbRev.set(v.key, rev); paintList(0); paintRail(); mark()
        }
        probe.onerror = ()=> probes.delete(probe)
        probe.src = `${o.thumbs}${v.key}.webp?v=${rev}`
      }
    }, ms))
  }
  const jumpToNewRound = ()=> {
    if (bare || !newestFirst.length) return
    const newest = newestFirst[0]
    let seen
    try {
      seen = sessionStorage.getItem(seenKey)
      sessionStorage.setItem(seenKey, String(Math.max(newest, Number(seen) || 0)))
    } catch { return }
    // First visit preserves the address. Only a round newer than this tab saw advances it.
    if (seen === null || newest <= Number(seen)) return
    const first = inRound(newest)[0]
    if (!first) return
    showRound(newest); askForThumbs(newest); go(first)
  }
  const shapeOf = (x, vs)=> JSON.stringify([x.param ?? 'variante', x.page ?? '', Boolean(x.frameHost && !x.onSelect),
    x.session ?? '', x.agent ?? '', x.title ?? '', x.sandbox ?? '', x.home ?? '/sandbox/', x.resetLabel ?? '', Boolean(x.onReset),
    !vs.length, roundStrip(roundsOf(vs)).standing.length > 0])
  const contentOf = (x, vs)=> JSON.stringify([vs, x.rounds ?? null, x.thumbs ?? null])
  const shape = shapeOf(opts, variants)
  let content = contentOf(opts, variants)
  const update = (next)=> {
    const vs = next.variants ?? []
    if (shapeOf(next, vs) !== shape) return false
    for (const v of vs) { if (v.href) safeLink(v.href); if (v.page) safeLink(v.page) }
    o = next
    ready = next.ready; readLinkedRounds(next); paintSent(); paintReadiness()
    const c = contentOf(next, vs)
    if (c !== content) {
      const scroll = list?.scrollTop ?? 0
      closeOlder(); content = c; variants = vs; derive()
      window.__sandboxVariants = { param, variants, page, base: sessionBase(location.href, page).href }
      if (!byKey(current)) current = currentVariant(variants, param, location.search, page)
      // The experiment ran again under the stage and painted what the address asks for.
      if (onStage && !always && new URL(homeAddress).pathname === location.pathname) homeKey = currentVariant(variants, param, location.search, page)
      curRound = byKey(current) ? roundOf(byKey(current)) : 0
      if (!newestFirst.includes(shown)) shown = curRound || newestFirst[0] || 1
      chosen = chosen.filter((k) => byKey(k))
      checkCompleteness(); paintSeg(); paintList(0); paintRail(); mark(); paintChosen()
      if ((always || phone) && byKey(current)) show(byKey(current))
      marks?.refresh()
      if (list) list.scrollTop = scroll
    }
    jumpToNewRound()
    paintPanel()
    return true
  }

  const self = { get current() { return current }, lift: 0, refreshPanel: paintPanel, destroy: () => {
    destroyed = true
    marks?.destroy()
    document.removeEventListener('groundworks-nudge:mark', startMarking)
    for (const img of thumbChecks) { img.onload = null; img.onerror = null }
    removeEventListener('message', onStageMessage); clearTimeout(warmTimer); clearInterval(liveTimer); clearInterval(readinessTimer)
    leaveStage(); for (const x of stages) x.el.remove(); stages = []; docEl.classList.remove('svp-hosting')
    for (const timer of retries) clearTimeout(timer)
    for (const probe of probes) { probe.onload = null; probe.onerror = null }
    probes.clear()
    for (const img of pictureProbes.values()) { img.onload = null; img.onerror = null }
    pictureProbes.clear()
    closeOlder()
    phoneMedia.removeEventListener('change', onPhone); viewport?.remove()
    window.visualViewport?.removeEventListener('resize', fitKeyboard); window.visualViewport?.removeEventListener('scroll', fitKeyboard)
    removeEventListener('popstate', onPop); removeEventListener('keydown', onKey, true)
    clearTimeout(noteTimer)
    document.removeEventListener('groundworks-nudge:status', onStatus); document.removeEventListener('groundworks-nudge:withdrawn', onWithdrawn)
    for (const type of [...ISOLATED, ...SCROLL]) removeEventListener(type, shield, true)
    removeEventListener('blur', forget); removeEventListener('pointermove', moveResize, true); removeEventListener('resize', onResize)
    resize = null
    watch.disconnect(); clearTimeout(roomTimer); for (const type of SETTLE) removeEventListener(type, soon, true); giveBack()
    for (const [note, nodes] of adopted) if (note.isConnected) note.append(...nodes)
    noteWatch.disconnect(); readyWatch.disconnect(); detailSize?.disconnect(); clearInterval(askTimer); clearInterval(noticeTimer); clearTimeout(asked); document.removeEventListener('visibilitychange', onVisible); cancelAnimationFrame(noteFrame); sheetRo.disconnect(); sendRo.disconnect(); root.removeEventListener('change', onPanelChange)
    segSize?.disconnect(); root.remove()
    docEl.classList.remove('svp-docked', 'svp-resizing', 'svp-phone', 'svp-open'); docEl.style.removeProperty('--svp-w'); docEl.style.removeProperty('--svp-h'); docEl.removeAttribute('data-nudge-chrome')
    // A picker that was already replaced leaves the current one's guard and announcement alone.
    if (window.__svpMounted?.handle === self) { delete window.__svpMounted; delete window.__sandboxVariants; document.getElementById('svp-style')?.remove() }
  } }
  window.__svpMounted = { handle: self, instance: INSTANCE, update, carry: ()=> ({ shown, scroll: list?.scrollTop ?? 0, sheetOpen }) }
  jumpToNewRound()
  if (!bare) warmNext()
  return self
}

// Local Portless sandboxes (including project Vite sandboxes) connect to the
// supervised T3 chooser on 127.0.0.1:14701 when enabled, with zero directory
// data exposed to the preview origin and no repeat noise when disabled.
function connectLocalT3Sandbox(initialSandbox) {
  if (window !== top || window.__groundworksSandboxT3) return
  const root = document.documentElement
  const attr = 'data-nudge-send-ready'
  if (root.hasAttribute(attr)) return
  window.__groundworksSandboxT3 = true
  let active = false, polling = false, busy = false, route = null, timer = 0
  const endpoint = new URL('/_groundworks-t3/sandbox/', 'http://127.0.0.1:14701')
  const sessionOf = () => initialSandbox || /(?:^|\/)sandbox\/([a-z0-9_-]+)(?:\/|$)/i.exec(location.pathname)?.[1]?.toLowerCase() ||
    document.querySelector('[data-nudge-unit-id^="sbx:"]')?.dataset.nudgeUnitId?.slice(4).split('/')[0]?.toLowerCase() || null
  const emit = (node, kind, value) => node.dispatchEvent(new CustomEvent('groundworks-nudge:' + kind, { bubbles: true, detail: JSON.stringify(value) }))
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
  const last = () => { try { return JSON.parse(sessionStorage.getItem(key())) } catch { return null } }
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
            emit(button, 'sent', { state: 'sent', id: order.id, label: order.label, recipient: 'T3', wake: 'push' })
            sessionStorage.setItem(key(), JSON.stringify({ ref: prior.ref, acknowledged: true }))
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
      const result = await request('stage', { draft, route, ref: action === 'review' ? prior?.ref : undefined, previous: prior?.ref })
      if (location.href !== here) throw Error('Preview changed')
      if (action === 'mark') sessionStorage.setItem(key(), JSON.stringify({ ref: result.ref, text: draft.text }))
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
  void refresh()
}
