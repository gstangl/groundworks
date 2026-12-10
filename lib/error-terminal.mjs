// Neutral terminal primitive shared by standalone HTTP errors and live compiler modals.
import { escapeHtml as esc, MIDNIGHT_TOKENS } from './system-report.mjs';
const token = key => `var(${MIDNIGHT_TOKENS[key][0]},${MIDNIGHT_TOKENS[key][1]})`;
export function terminalStyles(font) {
  return `@font-face{font-family:"Groundworks JetBrains Mono";src:url("${font}") format("woff2");font-display:swap}
.gw-error-page{margin:0;min-height:100dvh;background:${token('deep')};color:${token('ink2')};display:grid;place-items:center;padding:clamp(12px,3vw,32px);box-sizing:border-box;color-scheme:dark}
.gw-error-surface{width:100%;max-width:120ch;font:13px/1.62 "Groundworks JetBrains Mono",ui-monospace,SFMono-Regular,Menlo,monospace;color:${token('ink2')};min-width:0}
.gw-error-terminal{background:${token('bg2')};border-radius:10px;overflow:hidden;min-width:0}
.gw-error-head{display:flex;align-items:center;gap:12px;padding:14px 18px;flex-wrap:wrap}.gw-error-marks{display:flex;gap:6px}.gw-error-marks i{display:block;width:7px;height:7px;border-radius:50%;background:#4A5058}
.gw-error-source{color:#a9bccb;font-size:11px;overflow-wrap:anywhere}.gw-error-title{font:inherit;font-size:13px;font-weight:400;flex:1;min-width:0;margin:0;overflow-wrap:anywhere}
.gw-error-actions{display:flex;gap:8px}.gw-error-actions button{font:inherit;font-size:12px;background:transparent;color:inherit;border:1px solid #4A5058;border-radius:5px;padding:2px 9px;cursor:pointer}.gw-error-actions button:focus-visible,.gw-error-text:focus-visible{outline:2px solid #FAF9F8;outline-offset:-2px}
.gw-error-text{font:inherit;white-space:pre-wrap;overflow-wrap:anywhere;word-break:normal;margin:0;padding:4px 18px 20px;tab-size:2;max-height:75dvh;overflow:auto}
.gw-error-footer{font:12px/1.62 "Groundworks JetBrains Mono",ui-monospace,monospace;color:${token('faint')};text-align:center;margin:14px 0 0}
.gw-error-status{margin:0;padding:0 18px 12px;font-size:12px}.gw-error-status:empty{display:none}.gw-error-quiet{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
.gw-error-modal{box-sizing:border-box;border:0;background:transparent;padding:clamp(12px,3vw,32px);width:calc(100% - 16px);max-width:calc(120ch + 64px);max-height:100dvh;color:inherit}.gw-error-modal::backdrop{background:rgba(14,19,24,.88)}
@media(prefers-reduced-motion:reduce){.gw-error-surface *{scroll-behavior:auto!important}}`;
}
export function terminalMarkup({ source, title, text = '', close = false }) {
  return `<div class="gw-error-surface"><section class="gw-error-terminal" aria-label="${esc(source)} diagnostic"><header class="gw-error-head"><span class="gw-error-marks" aria-hidden="true"><i></i><i></i><i></i></span><span class="gw-error-source">${esc(source)}</span><h1 class="gw-error-title">${esc(title)}</h1><div class="gw-error-actions"><button type="button" data-gw-error-copy>Copy</button>${close ? '<button type="button" data-gw-error-close>Close</button>' : ''}</div></header><pre class="gw-error-text" tabindex="0" data-gw-error-text>${esc(text)}</pre><p class="gw-error-status gw-error-quiet" role="status" aria-live="polite" data-gw-error-status></p></section><p class="gw-error-footer">Groundworks</p></div>`;
}
// Self-contained so the same function can bootstrap an offline page or a virtual HMR client.
export function bindTerminalCopy(root) {
  const button = root.querySelector('[data-gw-error-copy]'), text = root.querySelector('[data-gw-error-text]'), status = root.querySelector('[data-gw-error-status]');
  let busy = false;
  const copy = async () => {
    if (busy) return; busy = true;
    try { await navigator.clipboard.writeText(text.textContent); status.classList.add('gw-error-quiet'); status.textContent = 'Text copied.'; }
    catch { const selection = getSelection(); selection?.removeAllRanges(); selection?.selectAllChildren(text); text.focus(); status.classList.remove('gw-error-quiet'); status.textContent = 'Copy unavailable. The diagnostic is selected for manual copying.'; }
    finally { busy = false; }
  };
  button.addEventListener('click', copy);
  return () => button.removeEventListener('click', copy);
}
