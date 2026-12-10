#!/usr/bin/env node
/**
 * Capture the thumbnails of a sandbox's variants for the variant picker
 * (`variant-picker.mjs`), in the browser format of what they show: 16:10.
 * Headless Chromium opens the page once, reads the variants the picker
 * announced (`window.__sandboxVariants`), then opens every variant in the state
 * its `shot` names — with `svp=off`, so the page stands without the picker's
 * bar — waits for the network and the fonts, takes a 16:10 picture of the page,
 * scales it to 320×200 in the browser and writes `<out>/<key>.webp`. A variant
 * that is a page of its own (`href`) is captured from that page.
 *
 *   node groundworks/sandbox/capture.mjs <page-url> <out-dir> [flags]
 *   node groundworks/sandbox/capture.mjs http://localhost:4179/sandbox/navigation/ sandbox/navigation/public/variants
 *
 * --width  viewport width in page pixels (default 1440)
 * --top    pixels left out above the picture, e.g. a work bar that says nothing (default 0: the page as it opens)
 * --size   the picture's width in page pixels before scaling; its height is 10/16 of it (default: the viewport width)
 * --left   the picture's left edge (default: centred in the viewport)
 * --wait   extra milliseconds after network and fonts are quiet, for animations (default 800)
 * --only   comma-separated keys to capture; the rest stay as they are
 * --pdf    write `<key>.pdf` of a print desk's paginated sheets (`print-desk.mjs`) instead of a thumbnail:
 *          one PDF page per sheet at its own size
 *
 * A page with a print desk is captured once its sheets stand; its `focus` parameter in `shot` (`?focus=.total`)
 * brings that detail into the picture. A desk that failed to paginate writes nothing.
 *
 * When to re-capture: after any change that alters what a variant LOOKS like —
 * layout, a new state in its `shot`, a renamed or added variant. A thumbnail
 * that no longer matches its variant misleads more than a missing one, which
 * simply leaves the letter alone.
 *
 * The picker, its notes and the Nudge toolbar are hidden during the capture; the WebP quality is high, because a thumbnail is only useful while
 * it is sharp.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { createRequire } from 'node:module'
import { variantHref } from './variant-picker.mjs'

// Resolve the optional browser dependency from the caller's workspace, never from the Groundworks package.
let chromium
try { ({ chromium } = createRequire(join(process.cwd(), 'package.json'))('playwright')) }
catch { console.error('Thumbnail capture needs Playwright in this workspace. Use your existing browser tooling, or install Playwright deliberately.'); process.exit(1) }

const [url, outArg, ...rest] = process.argv.slice(2)
if (!url || !outArg) { console.error('usage: capture.mjs <page-url> <out-dir> [--width 1440] [--top 0] [--size 1440] [--left N] [--wait 800] [--only a,b] [--pdf]'); process.exit(2) }
const flag = (name) => {
  const i = rest.indexOf(`--${name}`)
  if (i < 0) return undefined
  const v = rest[i + 1]
  if (v === undefined || v.startsWith('--')) { console.error(`--${name} needs a value`); process.exit(2) }
  return v
}
const num = (name, dflt) => { const v = flag(name); if (v === undefined) return dflt; const n = Number(v); if (!Number.isFinite(n) || n < 0) { console.error(`--${name} needs a number, got "${v}"`); process.exit(2) } return n }
const WIDTH = num('width', 1440), TOP = num('top', 0), WAIT = num('wait', 800)
const SIZE = num('size', WIDTH), HEIGHT = Math.round(SIZE * 10 / 16), OUT_W = 320, OUT_H = 200
const LEFT = num('left', Math.max(0, Math.round((WIDTH - SIZE) / 2)))
const ONLY = flag('only')?.split(',').map((s) => s.trim()).filter(Boolean)
const PDF = rest.includes('--pdf')
if (LEFT + SIZE > WIDTH) { console.error(`The picture (left ${LEFT} + size ${SIZE}) does not fit the viewport width ${WIDTH}.`); process.exit(2) }
const out = resolve(outArg)
const shown = (f) => { const r = relative(process.cwd(), f); return !r ? '.' : r.startsWith('..') ? f : r }
mkdirSync(out, { recursive: true })

const HIDE = '.svp, .svp-stage, .svp-note, #groundworks-nudge-root, [data-groundworks-nudge] { display: none !important; }'

/** Network quiet, every font loaded, two frames painted, then the extra wait for animations. */
async function settle(page) {
  await page.waitForLoadState('networkidle')
  await page.evaluate(async () => { await document.fonts.ready; await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))) })
  // A print desk paginates after load: wait for its sheets, and never picture a desk that failed.
  const desk = await page.evaluate(async () => { const r = await window.__printDesk?.ready; return r ? { error: r.error, sheets: r.sheets.length } : null })
  if (desk?.error) throw new Error(`Print desk failed: ${desk.error}`)
  await page.waitForTimeout(WAIT)
}

const browser = await chromium.launch()
let failed = 0
try {
  const page = await browser.newPage({ viewport: { width: WIDTH, height: TOP + HEIGHT } })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  const bare = new URL(url)
  bare.searchParams.set('svp', 'off')
  try { await page.goto(bare.href, { waitUntil: 'networkidle' }) } catch (e) {
    console.error(`Cannot open ${url}: ${(e instanceof Error ? e.message : String(e)).split('\n')[0]} — is the dev server running?`)
    process.exit(1)
  }
  const meta = await page.evaluate(() => window.__sandboxVariants)
  if (!meta?.variants?.length) { console.error('No variants announced on this page (mountVariantPicker not called?).'); process.exitCode = 1 }
  else {
    const todo = meta.variants.filter((v) => !ONLY || ONLY.includes(v.key))
    if (ONLY) for (const k of ONLY) if (!meta.variants.some((v) => v.key === k)) { console.error(`${k}  unknown key — not on this page`); failed++ }
    if (PDF) console.log(`${todo.length} variant(s) · PDF of the print desk's sheets in ${shown(out)}`)
    else console.log(`${todo.length} variant(s) · viewport ${WIDTH}×${TOP + HEIGHT} · picture ${SIZE}×${HEIGHT} at (${LEFT}, ${TOP}) → ${OUT_W}×${OUT_H} WebP in ${shown(out)}`)
    for (const v of todo) {
      // The same address the picker links to: its own page (`href`), or its page (`page`, relative to the sandbox
      // folder; the given URL is the index page) with its parameter (`param`, else the session's).
      const u = new URL(variantHref(v, meta.param, meta.base ?? url, '', [], meta.variants), url)
      if (v.shot?.startsWith('#')) u.hash = v.shot.slice(1)
      else if (v.shot?.startsWith('?')) { for (const [k, value] of new URLSearchParams(v.shot.slice(1))) u.searchParams.set(k, value) }
      // The page alone: no bar beside it, the variants still announced.
      u.searchParams.set('svp', 'off')
      const target = u.href
      errors.length = 0
      try {
        // A blank page between variants: two variants that differ only after the `#` would otherwise share one load.
        await page.goto('about:blank')
        await page.goto(target, { waitUntil: 'networkidle' })
        await settle(page)
        // `shotAt`: what sets the variant apart lies further down — scroll it to the top first.
        if (PDF) {
          const html = await page.evaluate(() => window.__printDesk?.printableHtml())
          if (!html) throw new Error('No print desk on this page (mountPrintDesk not called?)')
          if (errors.length) throw new Error(`Page errors: ${errors.join(' | ')}`)
          const sheets = await browser.newPage()
          try {
            await sheets.setContent(html, { waitUntil: 'networkidle' })
            await sheets.evaluate(() => document.fonts.ready)
            const buf = await sheets.pdf({ preferCSSPageSize: true, printBackground: true })
            const file = join(out, `${v.key}.pdf`)
            writeFileSync(file, buf)
            console.log(`${v.key}  wrote ${shown(file)} (${(buf.length / 1024).toFixed(1)} KB) from ${target}`)
          } finally { await sheets.close() }
          continue
        }
        if (v.shotAt) { await page.evaluate((sel) => document.querySelector(sel)?.scrollIntoView({ block: 'start' }), v.shotAt); await page.waitForTimeout(WAIT) }
        await page.addStyleTag({ content: HIDE })
        const png = await page.screenshot({ clip: { x: LEFT, y: TOP, width: SIZE, height: HEIGHT } })
        const webp = await page.evaluate(async ({ b64, w, h }) => {
          const img = new Image()
          img.src = `data:image/png;base64,${b64}`
          await img.decode()
          const c = document.createElement('canvas')
          c.width = w; c.height = h
          const g = c.getContext('2d')
          g.imageSmoothingQuality = 'high'
          g.drawImage(img, 0, 0, w, h)
          return c.toDataURL('image/webp', 0.92).split(',')[1]
        }, { b64: png.toString('base64'), w: OUT_W, h: OUT_H })
        if (errors.length) throw new Error(`Page errors: ${errors.join(' | ')}`)
        const file = join(out, `${v.key}.webp`)
        const buf = Buffer.from(webp, 'base64')
        writeFileSync(file, buf)
        console.log(`${v.key}  wrote ${shown(file)} (${(buf.length / 1024).toFixed(1)} KB) from ${target}${errors.length ? `  — page errors: ${errors.join(' | ')}` : ''}`)
      } catch (e) {
        failed++
        console.error(`${v.key}  FAILED ${target}: ${e instanceof Error ? e.message : e}`)
      }
    }
  }
} finally {
  await browser.close()
}
if (failed) { console.error(`${failed} variant(s) not captured.`); process.exitCode = 1 }
