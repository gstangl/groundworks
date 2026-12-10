// Explicit local developer adapters. Nothing in this module installs a production handler.
import { readFileSync, existsSync } from 'node:fs';
import { resolve, extname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { STATUS_CODES } from 'node:http';
import { escapeHtml as esc } from './system-report.mjs';
import { terminalStyles, terminalMarkup, bindTerminalCopy } from './error-terminal.mjs';
import { mountErrorController } from './error-overlay.mjs';
let css;
const styles = () => css ??= terminalStyles(`data:font/woff2;base64,${readFileSync(new URL('../kit/groundworks/system/fonts/JetBrainsMono-Regular.woff2', import.meta.url)).toString('base64')}`);
const MODULE_PATH = '/@groundworks/error-client.mjs', STATE_PATH = '/@groundworks/error-state.json';
const textOf = error => error instanceof Error ? error.stack ?? error.message : String(error ?? '');
export function renderTechnicalError({ source = 'Groundworks', title = 'Technical error', text = '', client = null } = {}) {
  const nonce = globalThis.crypto.randomUUID().replaceAll('-', '');
  const policy = `default-src 'none'; font-src data:; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'${client ? " 'self'" : ''}; connect-src 'self'; base-uri 'none'; form-action 'none'`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><meta http-equiv="Content-Security-Policy" content="${policy}"><title>${esc(source)} · ${esc(title)}</title><style nonce="${nonce}">${styles()}</style></head><body class="gw-error-page" data-gw-error-page>${terminalMarkup({ source, title, text })}<script nonce="${nonce}">(${bindTerminalCopy.toString()})(document)</script>${client ? `<script type="module" src="${esc(client)}"></script>` : ''}</body></html>`;
}
export function isErrorNavigation(req) {
  const dest = req.headers['sec-fetch-dest'];
  let path;
  try { path = decodeURIComponent((req.url ?? '/').split(/[?#]/)[0]); } catch { return false; }
  return req.method === 'GET' && !/(?:^|\/)api(?:\/|$)/i.test(path) && (dest === 'document' || dest === 'iframe' || dest === undefined && /text\/html/i.test(req.headers.accept ?? ''))
    && !(/\.[^/]+$/.test(path) && !['.html', '.htm'].includes(extname(path).toLowerCase()));
}
const bare = body => !/<\s*(?:!doctype|html|head|body|main|h[1-6]|section|article|nav|form|iframe)\b/i.test(body);
const headerPairs = headers => Array.isArray(headers) ? Array.from({ length: headers.length / 2 }, (_, i) => [headers[i * 2], headers[i * 2 + 1]]) : Object.entries(headers ?? {});
function nativeEligible(res) {
  const type = String(res.getHeader('Content-Type') ?? '');
  const charset = /;\s*charset\s*=\s*["']?([^;"'\s]+)/i.exec(type)?.[1]?.toLowerCase();
  return !res.headersSent && res.statusCode >= 400 && !res.getHeader('Content-Disposition') && !res.getHeader('Content-Encoding')
    && res.getHeader('X-Groundworks-Error') !== 'preserve' && (!type || /^text\/(?:plain|html)(?:;|$)/i.test(type))
    && (!charset || ['utf8', 'utf-8', 'us-ascii'].includes(charset));
}
/** Single-ended diagnostics can be adapted. First write/flush restores the untouched streaming path. */
export function technicalErrorMiddleware({ source = 'Groundworks', client = null, nativeDiagnostic = () => null } = {}) {
  return (req, res, next) => {
    if (!isErrorNavigation(req)) return next();
    const original = { end: res.end, write: res.write, writeHead: res.writeHead, flushHeaders: res.flushHeaders };
    let streaming = false;
    const restore = () => Object.assign(res, original);
    res.writeHead = function(status, message, headers) {
      // Delay headers only until the first body write/end. Streaming keeps its original timing.
      this.statusCode = status;
      if (typeof message === 'string') this.statusMessage = message; else headers = message;
      const merged = new Map();
      for (const [key, value] of headerPairs(headers)) { const name = key.toLowerCase(); const prior = merged.get(name); merged.set(name, { key, value: prior ? [prior.value, value].flat() : value }); }
      for (const { key, value } of merged.values()) this.setHeader(key, value);
      return this;
    };
    res.write = function(chunk, ...args) {
      const body = typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8');
      const native = source === 'Astro' && nativeEligible(this) ? nativeDiagnostic(body, this.statusCode) : null;
      if (native !== null) {
        restore(); this.removeHeader('Content-Length'); this.setHeader('Content-Type', 'text/html; charset=utf-8');
        return original.write.call(this, renderTechnicalError({ source, title: `HTTP ${this.statusCode} ${STATUS_CODES[this.statusCode] ?? 'Error'}`, text: native, client }), ...args);
      }
      streaming = true; restore(); return original.write.call(this, chunk, ...args);
    };
    res.flushHeaders = function(...args) { streaming = true; restore(); return original.flushHeaders.apply(this, args); };
    res.end = function(chunk, encoding, callback) {
      if (typeof chunk === 'function') { callback = chunk; chunk = undefined; encoding = undefined; }
      else if (typeof encoding === 'function') { callback = encoding; encoding = undefined; }
      restore();
      const type = String(this.getHeader('Content-Type') ?? '');
      const charset = /;\s*charset\s*=\s*["']?([^;"'\s]+)/i.exec(type)?.[1]?.toLowerCase();
      const preserve = Boolean(typeof chunk === 'string' && typeof encoding === 'string' && !['utf8', 'utf-8', 'ascii'].includes(encoding.toLowerCase())) || Boolean(charset && !['utf8', 'utf-8', 'us-ascii'].includes(charset)) || streaming || this.headersSent || this.statusCode < 400 || this.getHeader('Content-Disposition') || this.getHeader('Content-Encoding') || this.getHeader('X-Groundworks-Error') === 'preserve';
      if (chunk != null && typeof chunk !== 'string' && !(chunk instanceof Uint8Array)) return original.end.call(this, chunk, encoding, callback);
      let body;
      try { body = chunk == null ? '' : chunk instanceof Uint8Array ? new TextDecoder('utf-8', { fatal: true }).decode(chunk) : chunk; }
      catch { return original.end.call(this, chunk, encoding, callback); }
      const native = preserve ? null : nativeDiagnostic(body, this.statusCode);
      if (!preserve && (!type || /^text\/(?:plain|html)(?:;|$)/i.test(type)) && (native !== null || /^text\/plain(?:;|$)/i.test(type) || bare(body))) {
        const title = `HTTP ${this.statusCode} ${this.statusMessage || STATUS_CODES[this.statusCode] || 'Error'}`;
        const diagnostic = native ?? (body || `${title}\nNo diagnostic text was returned.`);
        this.removeHeader('Content-Length'); this.removeHeader('ETag');
        this.setHeader('Content-Type', 'text/html; charset=utf-8'); this.setHeader('Cache-Control', 'no-store'); this.setHeader('X-Content-Type-Options', 'nosniff');
        return original.end.call(this, renderTechnicalError({ source, title, text: diagnostic, client }), typeof encoding === 'function' ? encoding : callback);
      }
      return original.end.call(this, chunk, encoding, callback);
    };
    try { return next(); } catch (error) { return failTechnicalRequest(req, res, error); }
  };
}
function failTechnicalRequest(req, res, error) {
  if (res.headersSent) { res.destroy(error); return; }
  res.statusCode = Number.isInteger(error?.statusCode) && error.statusCode >= 400 && error.statusCode <= 599 ? error.statusCode : res.statusCode >= 400 && res.statusCode <= 599 ? res.statusCode : 500;
  res.removeHeader('Content-Encoding'); res.removeHeader('Content-Length'); res.removeHeader('ETag');
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.end(textOf(error));
}
/** Only attach to the new, task-owned Node server supplied by an explicit integration. */
export function attachTechnicalErrors(server, options) {
  if (!server || typeof server.listeners !== 'function') throw new Error('This preview does not expose the supported owned Node HTTP server. No handler installed.');
  const listeners = server.listeners('request');
  const adapt = technicalErrorMiddleware(options);
  for (const listener of listeners) server.removeListener('request', listener);
  const handle = (req, res) => adapt(req, res, () => {
    for (const listener of listeners) {
      const result = listener.call(server, req, res);
      if (result?.catch) result.catch(error => failTechnicalRequest(req, res, error));
    }
  });
  server.on('request', handle);
  return () => { server.removeListener('request', handle); for (const listener of listeners) server.on('request', listener); };
}
function astroNative(body, status) {
  // Exact native template markers of the qualified Astro7.4.2 host, never a generic authored-page rewrite.
  if (!/<\/html>\s*$/i.test(body) || !body.includes('class="astro-icon"') || !body.includes('class="statusCode"') || !body.includes('class="statusMessage"')) return null;
  const decode = value => value.replace(/<[^>]+>/g, '').replace(/&(amp|lt|gt|quot|#39);/g, (_, key) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" })[key]);
  const heading = body.match(/<h1>([\s\S]*?)<\/h1>/)?.[1] ?? `HTTP ${status}`;
  const diagnostic = [...body.matchAll(/<(?:pre|p)\b[^>]*>([\s\S]*?)<\/(?:pre|p)>/g)].map(match => decode(match[1]));
  return [decode(heading), ...diagnostic].join('\n\n');
}
// Astro static preview installs compression inside its request handler. Observe each
// subsequent end wrapper, before that wrapper encodes the known native template.
// Each closure binds one immutable function, so middleware composition cannot recurse.
function attachAstroNativePreview(server) {
  const handlers = server.listeners('request');
  for (const handler of handlers) server.removeListener('request', handler);
  server.on('request', (req, res) => {
    if (isErrorNavigation(req)) {
      let rendered = false;
      const wrap = end => function(chunk, ...args) {
        if (!rendered && nativeEligible(this) && typeof chunk === 'string' && !(typeof args[0] === 'string' && !['utf8', 'utf-8', 'ascii'].includes(args[0].toLowerCase()))) {
          const native = astroNative(chunk, this.statusCode);
          if (native !== null) {
            rendered = true; this.removeHeader('Content-Length'); this.removeHeader('ETag'); this.setHeader('Content-Type', 'text/html; charset=utf-8');
            chunk = renderTechnicalError({ source: 'Astro', title: `HTTP ${this.statusCode} ${STATUS_CODES[this.statusCode] ?? 'Error'}`, text: native });
          }
        }
        return end.call(this, chunk, ...args);
      };
      let current = wrap(res.end);
      Object.defineProperty(res, 'end', { configurable: true, get: () => current, set: end => { current = wrap(end); } });
    }
    for (const handler of handlers) handler.call(server, req, res);
  });
}

export function groundworksViteErrors({ source = 'Vite' } = {}) {
  const virtual = '\0groundworks-error-client';
  let active = false, base = '/', lastError = null, client = null;
  const options = () => ({ source, client, nativeDiagnostic: (body, status) => {
    if (source === 'Astro') {
      const text = astroNative(body, status); if (text !== null) return text;
      if (/^<title>[^<]*<\/title><script type="module" src="\/@vite\/client"><\/script>$/.test(body)) return body.match(/^<title>([^<]*)/)[1] + '\nWaiting for the compiler diagnostic.';
    }
    if (lastError && /(?:vite-error-overlay|new ErrorOverlay|astro-error-overlay)/.test(body)) return Object.entries(lastError).map(([key, value]) => `${key}: ${typeof value === 'object' ? JSON.stringify(value, null, 2) : value}`).join('\n\n');
    return null;
  } });
  return {
    name: 'groundworks:technical-errors', apply: 'serve', enforce: 'pre',
    config(config, env) {
      active = env.command === 'serve' && !env.isPreview && config.server?.hmr !== false && config.server?.hmr?.overlay !== false;
      if (active) return { server: { hmr: { overlay: false } } };
    },
    configResolved(config) { if (config.server?.hmr === false) active = false; base = config.base; client = active ? base + MODULE_PATH.slice(1) : null; },
    configureServer(server) {
      server.middlewares.use(technicalErrorMiddleware(options()));
      if (active) {
        const captures = [];
        for (const channel of new Set([server.ws, server.environments?.client?.hot].filter(Boolean))) {
          const original = channel.send;
          const send = function(...args) { const packet = args[0]; if (packet?.type === 'error') lastError = packet.err; if (['update', 'full-reload'].includes(packet?.type)) lastError = null; return original.apply(this, args); };
          channel.send = send; captures.push({ channel, original, send });
        }
        server.middlewares.use((req, res, next) => {
          if (![STATE_PATH, base + STATE_PATH.slice(1)].includes(req.url?.split('?')[0])) return next();
          res.setHeader('Content-Type', 'application/json'); res.setHeader('Cache-Control', 'no-store'); res.end(JSON.stringify({ error: lastError }));
        });
        server.httpServer?.once('close', () => { for (const { channel, original, send } of captures) if (channel.send === send) channel.send = original; });
      }
      return () => server.middlewares.use((error, req, res, next) => { if (!isErrorNavigation(req)) return next(error); failTechnicalRequest(req, res, error); });
    },
    configurePreviewServer(server) { server.middlewares.use(technicalErrorMiddleware({ source })); return () => server.middlewares.use((error, req, res, next) => { if (!isErrorNavigation(req)) return next(error); failTechnicalRequest(req, res, error); }); },
    transformIndexHtml: { order: 'pre', handler() { return active ? [{ tag: 'script', attrs: { type: 'module', src: MODULE_PATH }, injectTo: 'head-prepend' }] : []; } },
    resolveId(id) { if (id === MODULE_PATH || id === base + MODULE_PATH.slice(1)) return virtual; },
    load(id) { if (id !== virtual || !active) return; return `const bindCopy=${bindTerminalCopy.toString()};const controller=(${mountErrorController.toString()})(${JSON.stringify({ source, css: styles(), markup: terminalMarkup({ source, title: 'Compiler error', close: true }), stateUrl: base + STATE_PATH.slice(1) })},import.meta.hot,bindCopy);if(import.meta.hot){import.meta.hot.accept();import.meta.hot.dispose(()=>controller.destroy());}`; },
  };
}
export function groundworksAstroErrors() {
  return { name: 'groundworks:technical-errors', hooks: {
    'astro:config:setup'({ command, config, updateConfig, injectScript }) {
      if (command !== 'dev') return;
      const hmr = config.vite?.server?.hmr;
      if (hmr !== false && hmr?.overlay !== false) {
        const path = (config.base.endsWith('/') ? config.base : config.base + '/') + MODULE_PATH.slice(1);
        injectScript('head-inline', `{const script=document.createElement('script');script.type='module';script.src=${JSON.stringify(path)};document.head.append(script);}`);
      }
      updateConfig({ vite: { plugins: [groundworksViteErrors({ source: 'Astro' })] } });
    }
  } };
}
/** Programmatic static preview, not an automatic effect of the dev integration. Qualified Astro7.4.2 returns .server. */
export async function startAstroPreview(options = {}) {
  const { preview } = await import('astro');
  const instance = await preview(options);
  try {
    const rootURL = options.root instanceof URL ? options.root : pathToFileURL(resolve(options.root ?? '.') + '/');
    const outDir = new URL(options.outDir ?? 'dist/', rootURL);
    const authored404 = existsSync(new URL('404.html', outDir));
    attachTechnicalErrors(instance.server, { source: 'Astro', nativeDiagnostic: authored404 ? () => null : astroNative });
    if (!authored404) attachAstroNativePreview(instance.server);
  } catch (error) { await instance.stop(); throw error; }
  return instance;
}
