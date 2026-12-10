// Shared by the browser, collector and CLI. Plain JSON is the provider-neutral source of truth.
export const roundOf = v => v.round ?? 1;
export const roundsOf = variants => [...new Set(variants.map(roundOf))].sort((a, b) => a - b);
export const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
/** The one way to name a sandbox or a variant to an agent: `sbx:<sandbox>/<variant>`; `null` without a sandbox. */
export const sandboxId = (sandbox, variant) => sandbox ? `sbx:${sandbox}${variant ? `/${variant}` : ''}` : null;
/** A session's stable sandbox name: its recorded `id`, else its folder `name`. Titles never take part. */
export const sandboxName = session => session?.id ?? session?.name ?? null;
/** The starter's explanation: the current variant's name and description. */
export function starterPanel(session, key) {
  const v = session.variants.find(v => v.key === key);
  if (!v) return undefined;
  return { title: v.name, text: v.description };
}
export function letterAt(index) {
  let s = '';
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(97 + (n - 1) % 26) + s;
  return s;
}
export function letterIndex(key) {
  return [...key].reduce((n, c) => n * 26 + c.charCodeAt(0) - 96, 0) - 1;
}
// Session links stay within their own folder; a host decides how a preview is served.
export function safeLink(value) {
  if (typeof value !== 'string' || !value || /[\\\x00-\x20]/.test(value) || /^[a-z][a-z\d+.-]*:|^\//i.test(value)) throw new Error(`Unsafe session link: ${value}`);
  let decoded;
  try { decoded = decodeURIComponent(value.split(/[?#]/)[0]); } catch { throw new Error('Malformed session link'); }
  if (/[\\\x00-\x20%]/.test(decoded) || decoded.split('/').includes('..') || decoded.startsWith('/')) throw new Error(`Session link leaves its folder: ${value}`);
  return value;
}
const object = value => value && typeof value === 'object' && !Array.isArray(value);
const requiredText = (value, field) => { if (typeof value !== 'string' || !value.trim()) throw new Error(`${field} must be non-empty text`); };
const date = (value, field) => { if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(value) || !Number.isFinite(Date.parse(value))) throw new Error(`${field} must be an ISO timestamp`); };
export function validateSession(input) {
  if (!object(input)) throw new Error('session must be an object');
  if (input.schemaVersion !== undefined && input.schemaVersion !== 1) throw new Error('Unsupported session schemaVersion');
  requiredText(input.title, 'title');
  if (input.id !== undefined && (typeof input.id !== 'string' || !SLUG.test(input.id))) throw new Error('id must be a lower-case sandbox name, such as first-idea');
  for (const field of ['summary', 'heading', 'param', 'agent']) if (input[field] !== undefined && typeof input[field] !== 'string') throw new Error(`${field} must be text`);
  if (input.frameHost !== undefined && typeof input.frameHost !== 'boolean') throw new Error('frameHost must be boolean');
  if (!Array.isArray(input.variants) || !input.variants.length) throw new Error('session needs variants');
  const keys = new Set();
  let previousRound = 0;
  let previousLetter = -1;
  for (const v of input.variants) {
    if (!object(v) || typeof v.key !== 'string' || !/^[a-z]+$/.test(v.key) || keys.has(v.key)) throw new Error('Variant keys must be unique lower-case letters');
    requiredText(v.name, `${v.key}.name`);
    requiredText(v.description, `${v.key}.description`);
    const round = roundOf(v);
    if (!Number.isSafeInteger(round) || round < 1 || round < previousRound) throw new Error('Variants must follow numbered rounds');
    if (letterIndex(v.key) <= previousLetter) throw new Error('Variant letters must continue across rounds');
    keys.add(v.key); previousRound = round; previousLetter = letterIndex(v.key);
    for (const field of ['href', 'page']) if (v[field] !== undefined) safeLink(v[field]);
    for (const field of ['param', 'shot', 'shotAt']) if (v[field] !== undefined && typeof v[field] !== 'string') throw new Error(`${v.key}.${field} must be text`);
    if (v.verdict !== undefined && v.verdict !== 'final' && v.verdict !== 'rejected') throw new Error(`${v.key}.verdict must be final or rejected`);
    if (v.route !== undefined && (typeof v.route !== 'string' || !/^\?[^#]+$/.test(v.route) || [...new URLSearchParams(v.route).keys()].some(k => !k || ['svp', 'compare', v.param ?? input.param ?? 'variante'].includes(k)))) throw new Error(`${v.key}.route must be a query without picker keys`);
    if (v.shot && !/^[?#]/.test(v.shot)) throw new Error('shot must start with ? or #');
  }
  if (input.rounds !== undefined && !object(input.rounds)) throw new Error('rounds must map numbers to questions');
  for (const [r, question] of Object.entries(input.rounds ?? {})) {
    if (!/^[1-9]\d*$/.test(r) || !roundsOf(input.variants).includes(Number(r))) throw new Error('Round has no variants');
    requiredText(question, `rounds.${r}`);
  }
  if (input.ready !== undefined && !object(input.ready)) throw new Error('ready must map rounds to timestamps');
  for (const [round, value] of Object.entries(input.ready ?? {})) {
    if (!/^[1-9]\d*$/.test(round) || !roundsOf(input.variants).includes(Number(round))) throw new Error('Ready round has no variants');
    date(value, `ready.${round}`);
  }
  if (input.history !== undefined) {
    if (!Array.isArray(input.history)) throw new Error('history must be an array');
    let last = 0;
    for (const h of input.history) {
      if (!object(h) || !Number.isInteger(h.round) || h.round <= last || !roundsOf(input.variants).includes(h.round)) throw new Error('History must follow distinct existing rounds');
      date(h.createdAt, 'history.createdAt'); requiredText(h.question, 'history.question');
      if (h.nudge !== undefined && (typeof h.nudge !== 'string' || !/^(?:pin|nudge)_[1-9]\d*$/.test(h.nudge))) {
      throw new Error('Round history needs a durable Nudge ID such as nudge_107');
    }
    for (const k of ['observations', 'decision']) if (h[k] !== undefined && typeof h[k] !== 'string') throw new Error(`history.${k} must be text`);
      last = h.round;
    }
  }
  if (input.schemaVersion === 1) {
    for (const r of roundsOf(input.variants)) {
      if (!input.rounds?.[r] || !input.history?.some(h => h.round === r && h.question === input.rounds[r])) throw new Error(`Round ${r} needs its question and timestamped history`);
    }
  }
  return input;
}
