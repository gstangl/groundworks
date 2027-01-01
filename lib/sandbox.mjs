// Portable sandbox orchestration. No project code is executed by the preview server.
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { enabled, localOrigin, registerLocal } from './tailnet/t3-local.mjs';
import { sandboxT3Client } from './tailnet/t3-sandbox-client.mjs';
import { indexedTaskForCheckout } from './task-environment.mjs';
import { technicalErrorMiddleware } from './technical-errors.mjs';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, join, relative, resolve, sep } from 'node:path';
import { PACKAGE_DIR, SANDBOX_ASSETS } from './paths.mjs';
import { escapeHtml as esc, letterAt, letterIndex, roundOf, roundsOf, safeLink, sandboxId, sandboxName, validateSession } from '../kit/groundworks/sandbox/session.mjs';

export { SANDBOX_ASSETS } from './paths.mjs';
const SOURCE = join(PACKAGE_DIR, 'kit/groundworks/sandbox');
const slug = name => { if (typeof name !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name)) throw new Error('--name needs a lower-case folder name, such as first-idea'); return name; };
function contained(root, path) {
  const r = relative(root, path);
  return r !== '..' && !r.startsWith(`..${sep}`) && !r.startsWith(sep);
}
// Reject symlink ancestors, including dangling links, before writes. Read paths resolve separately.
function writePath(root, path) {
  const base = realpathSync(root), target = resolve(base, path);
  if (!contained(base, target)) throw new Error('Path leaves the project');
  let at = base;
  for (const part of relative(base, target).split(sep)) {
    at = join(at, part);
    try { if (lstatSync(at).isSymbolicLink()) throw new Error(`Refusing symlink: ${at}`); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  return target;
}
export function readable(root, path) {
  const base = realpathSync(root), target = realpathSync(resolve(base, path));
  if (!contained(base, target) || !lstatSync(target).isFile()) throw new Error('Not a readable sandbox file');
  return target;
}
function draftVariants(input) {
  const variants = input ?? [{ name: 'Starting point', description: 'Replace this starter with the first runnable idea.' }];
  if (!Array.isArray(variants) || variants.length < 1) throw new Error('--from must contain a non-empty JSON array of {name, description} variants');
  for (const v of variants) if (!v || typeof v.name !== 'string' || !v.name.trim() || typeof v.description !== 'string' || !v.description.trim()) throw new Error('Every variant needs a name and description');
  return variants;
}
function starter(session, variant) {
  // Each variant is a standalone editable snapshot. Imports only the stable Sandbox Kit.
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(variant.name)} · ${esc(session.title)}</title><link rel="icon" href="data:,"><style>
body { margin: 0; background: #f4f3f0; color: #282d32; font-family: -apple-system, BlinkMacSystemFont, 'Helvetica Neue', sans-serif; }
main { max-width: 760px; margin: 12vh auto; padding: 32px; } h1 { font-size: 36px; font-weight: 550; letter-spacing: -.03em; } p { line-height: 1.6; }
</style>
<!-- Keep this small picker entry render-blocking in head. Load heavy experiment modules separately in body.
     The standing frame host is the default; frameHost: false in session.json shows the opened page itself. -->
<script type="module" blocking="render" src="./${variant.key}.picker.mjs"></script></head><body><main><h1>Your experiment</h1><p>Build this variant here using your project's design system and fixtures.</p><button id="example">Try the interaction</button><p id="result" aria-live="polite"></p></main><script type="module">
// The host shell leaves experiment imports and initialization inside its result frame.
if (!document.documentElement.classList.contains('svp-hosting')) await import('./${variant.key}.mjs');
</script></body></html>\n`;
}
function pickerModule(session, variant) {
  return `import { fromSession, mountVariantPicker } from '../../../../groundworks/sandbox/variant-picker.mjs';
import { starterPanel } from '../../../../groundworks/sandbox/session.mjs';
import session from '../../session.json' with { type: 'json' };
mountVariantPicker({ ...fromSession(session, ${JSON.stringify(variant.page)}), frameHost: session.frameHost ?? true,
  thumbs: '../../public/variants/', home: '/sandbox/?session=${session.name}',
  panel: key => starterPanel(session, key)
});
if (import.meta.hot) import.meta.hot.accept();
`;
}
function starterModule() {
  return `// Keep heavy experiment imports here; the small head entry mounts the picker independently.
document.getElementById('example').onclick = () => { document.getElementById('result').textContent = 'The example responded.'; };
if (import.meta.hot) {
  import.meta.hot.accept();
  import.meta.hot.dispose(() => { document.getElementById('example').onclick = null; });
}
`;
}
function writeVariant(folder, session, variant) {
  const file = join(folder, variant.page);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, starter(session, variant), { flag: 'wx' });
  writeFileSync(file.replace(/\.html$/, '.picker.mjs'), pickerModule(session, variant), { flag: 'wx' });
  writeFileSync(file.replace(/\.html$/, '.mjs'), starterModule(session, variant), { flag: 'wx' });
}
function addRound(session, question, input, now, nudge) {
  if (typeof question !== 'string' || !question.trim()) throw new Error('--question states what this round explores');
  const r = session.variants.length ? Math.max(...session.variants.map(roundOf)) + 1 : 1;
  const next = session.variants.length ? letterIndex(session.variants.at(-1).key) + 1 : 0;
  const variants = draftVariants(input).map((v, i) => ({ key: letterAt(next + i), round: r, name: v.name, description: v.description, page: `rounds/${r}/${letterAt(next + i)}.html` }));
  const result = { ...session, rounds: { ...session.rounds, [r]: question }, variants: [...session.variants, ...variants], history: [...(session.history ?? []), { round: r, createdAt: now, question, ...(nudge === undefined ? {} : { nudge }) }] };
  validateSession(result);
  return { session: result, variants, round: r };
}
export function createSandbox(root, { name, title, question, variants, now = new Date().toISOString() }) {
  slug(name);
  if (typeof title !== 'string' || !title.trim()) throw new Error('--title needs the session title');
  const target = writePath(root, `sandbox/${name}`);
  if (existsSync(target)) throw new Error(`sandbox/${name} already exists; append a round instead`);
  if (collectCheckout(root).sessions.some(s => s.sandbox === name)) throw new Error(`${sandboxId(name)} already names another session in sandbox/; choose another --name`);
  // The ID is written once here and never derived from the title; renaming the title or folder keeps it.
  const result = addRound({ schemaVersion: 1, id: name, name, title, summary: question, rounds: {}, ready: {}, variants: [], history: [] }, question, variants, now);
  const temp = writePath(root, `sandbox/.${name}-${process.pid}-${Date.now()}`);
  mkdirSync(temp, { recursive: true });
  try {
    for (const v of result.variants) writeVariant(temp, result.session, v);
    writeFileSync(join(temp, 'session.json'), `${JSON.stringify(result.session, null, 2)}\n`, { flag: 'wx' });
    writeFileSync(join(temp, 'README.md'), `# ${title}\n\n${question}\n\nRun: \`npx groundworks sandbox serve\`. Open \`/sandbox/?session=${name}\`.\n\nEach variant has its own file in \`rounds/\`. Keep previous attempts; append rounds with \`groundworks sandbox round\`. Record observations, limits, and owner decisions in session.json history or here. Promotion keeps this session as its source record.\n`, { flag: 'wx' });
    renameSync(temp, target);
  } catch (error) { rmSync(temp, { recursive: true, force: true }); throw error; }
  return result;
}
function prepareSandboxRound(root, { name, question, variants, nudge, now = new Date().toISOString() }) {
  slug(name);
  const folder = writePath(root, `sandbox/${name}`), file = writePath(root, `sandbox/${name}/session.json`);
  const original = readFileSync(file, 'utf8');
  const prior = validateSession(JSON.parse(original));
  const result = addRound(prior, question, variants, now, nudge);
  const roundPath = writePath(root, `sandbox/${name}/rounds/${result.round}`);
  if (existsSync(roundPath)) throw new Error(`EEXIST: sandbox/${name}/rounds/${result.round} already exists; no files saved`);
  return { folder, file, original, result, roundPath };
}

// A preview is a snapshot, not a reservation. Append always reads the current
// session again under its lock, so intervening rounds cannot be overwritten.
export function previewSandboxRound(root, options) {
  const { original, result } = prepareSandboxRound(root, options);
  const prefix = `sandbox/${options.name}`;
  return {
    schema_version: 1, preview: true, ...result,
    based_on: { file: `${prefix}/session.json`, hash: createHash('sha256').update(original).digest('hex') },
    files: [
      ...result.variants.flatMap(variant => [variant.page, variant.page.replace(/\.html$/, '.mjs'), variant.page.replace(/\.html$/, '.picker.mjs')].map(file => ({ file: `${prefix}/${file}`, action: 'create' }))),
      { file: `${prefix}/session.json`, action: 'update' },
    ],
  };
}

export function appendSandboxRound(root, options) {
  const { name } = options;
  slug(name);
  // Exclusive lock prevents two agents from allocating the same next round/letters.
  const lock = writePath(root, `sandbox/${name}/.round-lock`);
  writeFileSync(lock, String(process.pid), { flag: 'wx' });
  let temp, roundPath, madeRound = false;
  try {
    const prepared = prepareSandboxRound(root, options);
    const { folder, file, original, result } = prepared;
    roundPath = prepared.roundPath;
    mkdirSync(dirname(roundPath), { recursive: true });
    mkdirSync(roundPath); madeRound = true;
    for (const v of result.variants) writeVariant(folder, { ...result.session, name }, v);
    temp = writePath(root, `sandbox/${name}/.session-${process.pid}-${Date.now()}.json`);
    writeFileSync(temp, `${JSON.stringify(result.session, null, 2)}\n`, { flag: 'wx' });
    if (readFileSync(file, 'utf8') !== original) throw new Error('Session changed concurrently; round not saved');
    renameSync(temp, file);
    return result;
  } catch (error) {
    if (temp) rmSync(temp, { force: true });
    if (madeRound) rmSync(roundPath, { recursive: true, force: true });
    throw error;
  } finally { rmSync(lock, { force: true }); }
}
export function setSandboxReadiness(root, { name, round, building = false, now = new Date().toISOString() }) {
  slug(name);
  const file = writePath(root, `sandbox/${name}/session.json`);
  const lock = writePath(root, `sandbox/${name}/.round-lock`);
  writeFileSync(lock, String(process.pid), { flag: 'wx' });
  let temp;
  try {
    const original = readFileSync(file, 'utf8');
    const session = validateSession(JSON.parse(original));
    const selected = round ?? Math.max(...roundsOf(session.variants));
    const variants = session.variants.filter(v => roundOf(v) === selected);
    if (!variants.length) throw new Error(`Unknown round ${selected}`);
    if (session.ready === undefined) throw new Error('This legacy session has no readiness map');
    if (building) delete session.ready[selected];
    else {
      for (const variant of variants) {
        try { readable(root, `sandbox/${name}/public/variants/${variant.key}.webp`); }
        catch (error) { throw new Error(`Thumbnail ${variant.key}.webp is not available`, { cause: error }); }
      }
      session.ready[selected] = now;
    }
    validateSession(session);
    temp = writePath(root, `sandbox/${name}/.session-${process.pid}-${Date.now()}.json`);
    writeFileSync(temp, `${JSON.stringify(session, null, 2)}\n`, { flag: 'wx' });
    if (readFileSync(file, 'utf8') !== original) throw new Error('Session changed concurrently; readiness not saved');
    renameSync(temp, file);
    return selected;
  } finally {
    if (temp) rmSync(temp, { force: true });
    rmSync(lock, { force: true });
  }
}
/** `validate` decides which sessions count; a reader that shows only part of a session may ask for less. */
export function collectCheckout(root, { validate = validateSession } = {}) {
  const data = { sessions: [], others: [], errors: [] }, base = join(root, 'sandbox');
  if (!existsSync(base)) return data;
  // A symlinked sandbox root could expose unrelated private files.
  if (lstatSync(base).isSymbolicLink()) return { ...data, errors: [{ name: 'sandbox', error: 'Symlinked sandbox root is not served' }] };
  for (const entry of readdirSync(base, { withFileTypes: true })) {
    if (!entry.isDirectory() || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(entry.name)) continue;
    const name = entry.name, dir = join(base, name);
    try {
      if (!existsSync(join(dir, 'session.json'))) {
        let title = name;
        try { title = /^#\s+(.+)$/m.exec(readFileSync(readable(dir, 'README.md'), 'utf8'))?.[1] ?? name; } catch { /* optional */ }
        let available = false; try { readable(dir, 'index.html'); available = true; } catch { /* no static entry */ }
        data.others.push({ name, title, available }); continue;
      }
      const session = validate(JSON.parse(readFileSync(readable(dir, 'session.json'), 'utf8')));
      const thumbs = [], available = [];
      for (const v of session.variants) {
        try { readable(dir, `public/variants/${v.key}.webp`); thumbs.push(v.key); } catch { /* optional */ }
        try { readable(dir, (v.href ?? v.page ?? 'index.html').split(/[?#]/)[0] || 'index.html'); available.push(v.key); } catch { /* truthfully unavailable */ }
      }
      data.sessions.push({ ...session, name, sandbox: sandboxName({ ...session, name }), thumbs, available });
    } catch (error) { data.errors.push({ name, error: error.message }); }
  }
  data.sessions.sort((a, b) => (Date.parse(b.history?.at(-1)?.createdAt) || 0) - (Date.parse(a.history?.at(-1)?.createdAt) || 0) || a.name.localeCompare(b.name));
  return data;
}
// Enumerate each checkout independently: ignored/private experiments are deliberately included.
// The overview lists every worktree once per request; a page that shows one
// local session asks for scope 'local' and lists none (#279).
export function collectSandbox(root, { scope = 'all', validate } = {}) {
  let trees = [{ path: realpathSync(root) }], tasks = [];
  try {
    const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'pipe'] }).trimEnd();
    if (realpathSync(git('rev-parse', '--show-toplevel')) !== realpathSync(root)) throw new Error('Preview root is a nested fixture');
    if (scope === 'local') {
      let branch; try { branch = git('symbolic-ref', '--quiet', '--short', 'HEAD') || undefined; } catch { /* detached */ }
      trees = [{ path: realpathSync(root), branch }];
      const task = indexedTaskForCheckout(root);
      if (task) tasks = [task];
    } else {
      trees = git('worktree', 'list', '--porcelain', '-z').split('\0\0').filter(Boolean).map(block => {
        const lines = block.split('\0'); return { path: lines.find(l => l.startsWith('worktree '))?.slice(9), branch: lines.find(l => l.startsWith('branch '))?.slice(7).replace(/^refs\/heads\//, '') };
      }).filter(t => t.path && existsSync(t.path));
      const common = resolve(root, git('rev-parse', '--git-common-dir')), folder = join(common, 'groundworks/tasks');
      if (existsSync(folder)) tasks = readdirSync(folder).filter(f => f.endsWith('.json')).flatMap(f => { try { return [JSON.parse(readFileSync(join(folder, f), 'utf8'))]; } catch { return []; } });
    }
  } catch { /* Non-git projects still have their own overview. */ }
  // Resolve each live task checkout once, not once per worktree.
  const taskAt = new Map();
  for (const t of tasks) if (t.worktree && !t.retired_at && existsSync(t.worktree)) { const at = realpathSync(t.worktree); if (!taskAt.has(at)) taskAt.set(at, t); }
  const data = { sessions: [], others: [], errors: [] };
  for (const tree of trees) {
    const here = realpathSync(tree.path), local = here === realpathSync(root);
    const task = taskAt.get(here);
    const preview = task?.apps?.find(a => (a.path === '.' || a.path?.startsWith('sandbox')) && a.preview?.state === 'verified')?.preview?.url;
    let origin;
    try { const u = new URL(preview); if (['http:', 'https:'].includes(u.protocol) && /^(localhost|127\.0\.0\.1|(?:[a-z0-9-]+\.)+localhost)$/.test(u.hostname) && !u.username && !u.password) origin = u.origin; } catch { /* no known preview */ }
    const found = collectCheckout(tree.path, { validate });
    for (const kind of ['sessions', 'others', 'errors']) for (const entry of found[kind]) {
      const identity = { id: `${tree.path}:${entry.name}`, worktree: tree.path, worktreeLabel: task?.id ?? tree.branch ?? basename(tree.path), task: task?.id, local, preview: origin };
      data[kind].push({ ...entry, ...identity, base: origin ? `${origin}/sandbox/${entry.name}/` : local ? `/sandbox/${entry.name}/` : null });
    }
  }
  data.sessions.sort((a, b) => (Date.parse(b.history?.at(-1)?.createdAt) || 0) - (Date.parse(a.history?.at(-1)?.createdAt) || 0) || a.name.localeCompare(b.name) || a.worktree.localeCompare(b.worktree));
  return data;
}

// `sbx:<sandbox>[/<variant>]` resolves within this checkout's sandbox/ only: the recorded `id`, else the folder.
// No match, several matches or an unknown variant are errors, never a guess. IDs are repository-local.
export function resolveSandboxRef(root, ref) {
  const m = /^sbx:([a-z0-9]+(?:-[a-z0-9]+)*)(?:\/([a-z]+))?$/.exec(typeof ref === 'string' ? ref.trim() : '');
  if (!m) throw new Error('A sandbox ID reads sbx:<sandbox> or sbx:<sandbox>/<variant>');
  const [, sandbox, key] = m, found = collectCheckout(root).sessions.filter(s => s.sandbox === sandbox);
  if (!found.length) throw new Error(`No session in sandbox/ is ${sandboxId(sandbox)}`);
  if (found.length > 1) throw new Error(`${sandboxId(sandbox)} is ambiguous: ${found.map(s => `sandbox/${s.name}`).join(', ')}`);
  const [session] = found, variant = key ? session.variants.find(v => v.key === key) : undefined;
  if (key && !variant) throw new Error(`${sandboxId(sandbox)} has no variant ${key}`);
  return { sandbox, folder: `sandbox/${session.name}`, session, variant };
}

// Authoring check used by every-sandbox tests. Check actual entry sources and files,
// never infer a captured preview from a letter fallback.
export function sandboxCompleteness(root) {
  const findings = [];
  for (const session of collectCheckout(root).sessions) {
    const folder = join(root, 'sandbox', session.name);
    for (const v of session.variants) {
      if (!session.thumbs.includes(v.key)) findings.push({ name: session.name, key: v.key, kind: 'thumbnail' });
      try {
        const page = (v.page ?? v.href ?? 'index.html').split(/[?#]/)[0];
        const html = readFileSync(readable(folder, page), 'utf8');
        const scripts = [...html.matchAll(/<script[^>]*src=["']([^"']+)["']/g)].flatMap(m => { try { return [readFileSync(readable(folder, join(dirname(page), m[1])), 'utf8')]; } catch { return []; } });
        if (!/\bpanel\s*:|\bsandboxNote\s*\(/.test([html, ...scripts].join('\n'))) findings.push({ name: session.name, key: v.key, kind: 'panel' });
      } catch { findings.push({ name: session.name, key: v.key, kind: 'panel' }); }
    }
  }
  return findings;
}
const TYPES = { '.html': 'text/html; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8', '.md': 'text/plain; charset=utf-8' };
export function sandboxServer(root, { t3 = Boolean(process.env.NUDGE_STORE) } = {}) {
  const assetPath = name => {
    const local = join(root, 'groundworks/sandbox', name);
    return existsSync(local) ? readable(root, `groundworks/sandbox/${name}`) : join(SOURCE, name);
  };
  const adapt = technicalErrorMiddleware({ source: 'Groundworks' });
  const server = createServer((req, res) => adapt(req, res, () => {
    res.setHeader('Cache-Control', 'no-store'); res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('Referrer-Policy', 'no-referrer');
    const end = (status, text) => { res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end(text); };
    if (!/^(?:localhost|(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/.test(req.headers.host ?? '')) return end(403, 'Local preview only');
    if (!['GET', 'HEAD'].includes(req.method)) return end(405, 'Read-only preview');
    try {
      const raw = decodeURIComponent((req.url ?? '/').split('?')[0]);
      if (raw.includes('\\') || raw.includes('\0') || raw.split('/').some(p => p === '..' || p.startsWith('.'))) return end(404, 'Not found');
      if (raw === '/') { res.writeHead(302, { Location: '/sandbox/' }); return res.end(); }
      if (raw === '/groundworks/sandbox/sessions.json') {
        res.setHeader('Content-Type', TYPES['.json']); return res.end(req.method === 'HEAD' ? '' : JSON.stringify(collectSandbox(root, { scope: new URLSearchParams((req.url ?? '').split('?')[1] ?? '').get('scope') === 'local' ? 'local' : 'all' })));
      }
      let file;
      if (raw === '/sandbox' || raw === '/sandbox/') file = assetPath('index.html');
      else if (raw.startsWith('/groundworks/sandbox/')) {
        const asset = raw.slice('/groundworks/sandbox/'.length);
        if (!SANDBOX_ASSETS.includes(asset)) return end(404, 'Not found');
        file = assetPath(asset);
      } else if (raw.startsWith('/sandbox/')) {
        const base = join(root, 'sandbox');
        if (lstatSync(base).isSymbolicLink()) return end(404, 'Not found');
        let path = raw.slice('/sandbox/'.length);
        // Session entry without index.html opens its latest preserved variant.
        if (/^[a-z0-9-]+\/?$/.test(path)) {
          const name = path.replace(/\/$/, '');
          if (!existsSync(join(base, name, 'index.html'))) {
            const s = collectCheckout(root).sessions.find(s => s.name === name);
            const v = s?.variants.find(v => roundOf(v) === roundsOf(s.variants).at(-1));
            if (v) { const target = safeLink(v.href ?? `${v.page ?? 'index.html'}?${v.param ?? s.param ?? 'variante'}=${v.key}`); res.writeHead(302, { Location: `/sandbox/${name}/${target}` }); return res.end(); }
          }
          path = `${name}/index.html`;
        } else if (path.endsWith('/')) path += 'index.html';
        file = readable(base, path);
        if (!TYPES[extname(file)]) return end(404, 'Unsupported preview file');
      } else return end(404, 'Not found');
      res.setHeader('Content-Type', TYPES[extname(file)] ?? 'application/octet-stream');
      if (t3 && raw === '/groundworks/sandbox/variant-picker.mjs' && enabled()) {
        const source = readFileSync(file,'utf8');
        return res.end(req.method === 'HEAD' ? '' : source + '\n;if (location.hostname.endsWith(".localhost") || ["localhost","127.0.0.1"].includes(location.hostname)) (' + sandboxT3Client + ')(' + JSON.stringify(localOrigin()) + ');\n');
      }
      res.end(req.method === 'HEAD' ? '' : extname(file) === '.html' ? readFileSync(file, 'utf8').replace('<html', '<html data-sandbox-dev="true"') : readFileSync(file));
    } catch { end(404, 'Not found'); }
  }));
  if (t3) registerLocal(server);
  return server;
}
const PICKER_PATHS = ['groundworks/sandbox/variant-picker.mjs', 'sandbox/_kit/variant-picker.ts'];

export function sandboxKitWarnings(root) {
  const git = (...args) => {
    try { return execFileSync('git', args, { cwd: root, timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] }); }
    catch { return null; }
  };
  const remoteHead = git('symbolic-ref', '--quiet', 'refs/remotes/origin/HEAD')?.toString().trim();
  const reference = [remoteHead, 'refs/remotes/origin/main', 'refs/heads/main'].find(ref => ref && git('rev-parse', '--verify', `${ref}^{commit}`));
  if (!reference) return [];
  const common = git('merge-base', 'HEAD', reference)?.toString().trim();
  if (!common) return [];
  return PICKER_PATHS.flatMap(path => {
    try {
      const current = readFileSync(readable(root, path));
      const previous = git('show', `${common}:${path}`);
      const latest = git('show', `${reference}:${path}`);
      if (!previous?.equals(current) || !latest || latest.equals(current)) return [];
      const branch = reference.replace(/^refs\/(?:heads|remotes)\//, '');
      return [`${path} is older than ${branch}. Review the kit update in this worktree before sending.`];
    } catch { return []; }
  });
}
export async function commandSandbox(root, sub, flags) {
  const allowed = sub === 'mcp' ? [] : sub === 'connect' ? ['remove', 'json'] : sub === 'serve' ? ['port'] : sub === 'new' ? ['name', 'title', 'question', 'from', 'json'] : sub === 'round' ? ['name', 'question', 'from', 'json', 'preview', 'nudge'] : ['ready', 'building'].includes(sub) ? ['name', 'round'] : [];
  if (!['new', 'round', 'ready', 'building', 'serve', 'mcp', 'connect'].includes(sub) || Object.keys(flags).some(f => !allowed.includes(f)) || ('preview' in flags && flags.preview !== true)) { console.error('Use sandbox new --name --title --question [--from variants.json], sandbox round --name --question [--from variants.json] [--nudge <id>] [--preview] [--json], sandbox ready|building --name [--round], sandbox serve [--port 4179], sandbox mcp, or sandbox connect [--remove] [--json].'); return 2; }
  try {
    if (sub === 'connect') {
      const { connectCard, connectText, connected } = await import('./sandbox-card/connect.mjs');
      const result = connectCard({ remove: flags.remove === true });
      console.log(flags.json ? JSON.stringify({ schema_version: 1, ...result }) : connectText(result));
      return connected(result) ? 0 : 1;
    }
    if (sub === 'mcp') {
      const { serveCard } = await import('./sandbox-card/server.mjs');
      await serveCard();
      return 0;
    }
    if (sub === 'serve') {
      const port = Number(flags.port ?? process.env.PORT ?? 4179);
      if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('--port must be 0–65535');
      const server = sandboxServer(root, { t3: true });
      await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve); });
      console.log(`Sandbox · http://localhost:${server.address().port}/sandbox/\nRead-only local preview. Stop with Ctrl+C.`);
      return 0;
    }
    if (sub === 'ready' || sub === 'building') {
      if (flags.round !== undefined && !/^[1-9]\d*$/.test(String(flags.round))) throw new Error('--round needs a positive integer');
      const round = setSandboxReadiness(root, { name: flags.name, round: flags.round === undefined ? undefined : Number(flags.round), building: sub === 'building' });
      console.log(`Round ${round} · ${sub}`);
      if (sub === 'ready') for (const warning of sandboxKitWarnings(root)) console.warn(warning);
      return 0;
    }
    const input = { name: flags.name, title: flags.title, question: flags.question, nudge: flags.nudge, variants: flags.from ? JSON.parse(readFileSync(resolve(root, flags.from), 'utf8')) : undefined };
    const result = sub === 'new' ? createSandbox(root, input) : flags.preview ? previewSandboxRound(root, input) : appendSandboxRound(root, input);
    const message = flags.preview
      ? `Preview · Round ${result.round} · ${result.variants.map(v => v.key.toUpperCase()).join(', ')}\n${result.files.map(item => `${item.action}: ${item.file}`).join('\n')}\nNo files saved. A later append reads the current session again.`
      : `Saved sandbox/${flags.name}/session.json · Round ${result.round} · ${result.variants.map(v => v.key.toUpperCase()).join(', ')}\nRun: npx groundworks sandbox serve`;
    console.log(flags.json ? JSON.stringify(result) : message);
    return 0;
  } catch (error) { console.error(`groundworks sandbox: ${error.message}`); return 1; }
}
