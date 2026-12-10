// Dev-only executed-module provenance. No Vite dependency or production output.
import fs from 'node:fs';
import { resolve, relative, isAbsolute, join } from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { previewOrigin, previewOriginScript } from './task-preview-origin.mjs';

const digest = bytes => createHash('sha256').update(bytes).digest('hex');
export function taskPreviewIdentity(options = {}) {
  const task = options.task ?? process.env.GROUNDWORKS_TASK_ID;
  const app = options.app ?? process.env.GROUNDWORKS_APP_ID;
  const launch = options.launch ?? process.env.GROUNDWORKS_SOURCE_LAUNCH ?? randomBytes(16).toString('hex');
  const modules = new Map();
  const inputs = new Map();
  let root, workspace, configSnapshot, configurations, endpoint, origin;
  const outside = new Set();
  const unsupported = new Set();
  const readHash = file => fs.existsSync(file) ? digest(fs.readFileSync(file)) : null;
  const configuration = () => Object.fromEntries(configurations.map(file => [file, readHash(file)]));
  const sourceFile = id => {
    const input = id.split('?')[0];
    return isAbsolute(input) && !input.includes('/node_modules/') && /\.[cm]?[jt]sx?$/.test(input) && fs.existsSync(input) ? fs.realpathSync(input) : null;
  };
  const capture = {
    name: 'groundworks-task-input', apply: 'serve', enforce: 'pre',
    transform(code, id) {
      const file = sourceFile(id);
      if (/\.(?:vue|svelte|mdx)(?:\?|$)/.test(id) && !id.includes('/node_modules/')) unsupported.add(id);
      if (!task || !app || !file) return;
      const token = randomBytes(16).toString('hex'), disk = readHash(file);
      inputs.set(token, { id, file, disk, current: disk === digest(code) });
      // A retained marker binds this transform to its actual input even when
      // two HMR generations or client/SSR pipelines overlap. Missing markers
      // remain unverified instead of guessing from current filesystem bytes.
      return { code: code + `\n/* @preserve groundworks-input:${token} */\n`, map: null };
    },
    transformIndexHtml: {
      order: 'pre',
      handler(html, context) {
        if (!task || !app || !context?.filename || !fs.existsSync(context.filename)) return;
        const file = fs.realpathSync(context.filename), disk = readHash(file), token = randomBytes(16).toString('hex');
        inputs.set(token, { file, disk, current: disk === digest(html) });
        return html + `\n<!-- groundworks-html-input:${token} -->\n`;
      },
    },
  };
  const execution = {
    name: 'groundworks-task-source', apply: 'serve', enforce: 'post',
    configResolved(config) {
      root = fs.realpathSync(resolve(config.root));
      try { workspace = execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { workspace = root; }
      origin = previewOrigin(root, task);
      configurations = [...new Set([config.configFile, ...config.configFileDependencies ?? [], resolve(root, 'package.json'),
        ...['package.json', 'package-lock.json', 'npm-shrinkwrap.json', 'pnpm-lock.yaml', 'yarn.lock', 'bun.lock', 'bun.lockb'].map(file => join(workspace, file)),
        ...['.env', '.env.local', `.env.${config.mode}`, `.env.${config.mode}.local`].map(file => resolve(config.envDir ?? root, file)), ...options.configFiles ?? []].filter(Boolean))];
      configSnapshot = configuration();
      endpoint = `${config.base.endsWith('/') ? config.base : config.base + '/'}__groundworks/identity`;
    },
    transform(code, id) {
      const file = sourceFile(id);
      if (!task || !app || !file) return;
      if (relative(workspace, file).startsWith('../') || isAbsolute(relative(workspace, file))) outside.add(id);
      const key = id;
      const source = digest(code);
      const token = code.match(/groundworks-input:([a-f0-9]{32})/)?.[1], input = inputs.get(token);
      inputs.delete(token);
      modules.set(key, { file, disk: input?.disk ?? null, source, current: Boolean(input?.current && input.id === id && input.file === file) });
      const identity = JSON.stringify({ task, app, launch });
      const receipt = `\n;{const i=${identity};let s=globalThis.__groundworksExecuted;if(!s||s.launch!==i.launch)s=globalThis.__groundworksExecuted={...i,modules:{}};s.modules[${JSON.stringify(key)}]=${JSON.stringify(source)};}\n`;
      return { code: code + receipt, map: null };
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (req.url?.split('?')[0] !== endpoint && req.url?.split('?')[0] !== '/__groundworks/identity') return next();
        if (req.method !== 'GET') { res.writeHead(405); res.end(); return; }
        const stale = [...modules].filter(([, value]) => value.disk !== readHash(value.file)).map(([id]) => id);
        const unknown = [...modules].filter(([, value]) => value.current === false).map(([id]) => id);
        const configCurrent = JSON.stringify(configSnapshot) === JSON.stringify(configuration());
        // Paths remain local-only; consumers show counts and hashes to people.
        const body = { format: 'groundworks-served-source', schema_version: 1, task, app, launch,
          state: task && app && modules.size && !stale.length && !unknown.length && configCurrent && !outside.size && !unsupported.size ? 'current' : 'unverified',
          modules: Object.fromEntries([...modules].map(([id, value]) => [id, value.source])), stale, config_current: configCurrent,
          outside_worktree: [...outside],
          unbound_inputs: unknown,
          unsupported_sources: [...unsupported],
          coverage: 'Executed local JavaScript modules, HTML and Vite configuration; styles, assets, backend and human acceptance remain separate.' };
        res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(body));
      });
    },
    transformIndexHtml(html, context) {
      const tags = origin ? [{ tag: 'script', attrs: { type: 'module' }, children: previewOriginScript(origin), injectTo: 'head' }] : [];
      if (!task || !app) return tags;
      const file = context?.filename;
      let documentReceipt = '';
      if (file && fs.existsSync(file)) {
        const key = file + '#html', source = digest(html);
        const token = html.match(/groundworks-html-input:([a-f0-9]{32})/)?.[1], input = inputs.get(token);
        inputs.delete(token);
        const actual = fs.realpathSync(file);
        if (relative(workspace, actual).startsWith('../') || isAbsolute(relative(workspace, actual))) outside.add(key);
        modules.set(key, { file: actual, disk: input?.disk ?? null, source, current: Boolean(input?.current && input.file === actual) });
        documentReceipt = `const i=${JSON.stringify({ task, app, launch })};let s=globalThis.__groundworksExecuted;if(!s||s.launch!==i.launch)s=globalThis.__groundworksExecuted={...i,modules:{}};s.modules[${JSON.stringify(key)}]=${JSON.stringify(source)};`;
      }
      tags.push({ tag: 'script', attrs: { type: 'module' }, children: `${documentReceipt}globalThis.__groundworksPreviewProbe=async()=>({url:location.href,executed:structuredClone(globalThis.__groundworksExecuted??null),served:await fetch(${JSON.stringify(endpoint)},{cache:'no-store'}).then(r=>r.json())});`, injectTo: 'body' });
      return tags;
    },
  };
  return [capture, execution];
}
export function validateBrowserSource(preview, proof) {
  const served = proof?.served, executed = proof?.executed;
  const problems = [];
  if (!served || served.format !== 'groundworks-served-source' || served.state !== 'current') problems.push('The app has no current served-source identity.');
  for (const [key, expected] of [['task', preview.task_id], ['app', preview.app_id], ['launch', preview.source_launch]]) {
    if (!expected || served?.[key] !== expected || executed?.[key] !== expected) problems.push(`Browser ${key} does not match the owned preview.`);
  }
  const modules = Object.entries(served?.modules ?? {});
  if (!modules.length) problems.push('No local JavaScript modules were observed.');
  for (const [id, source] of modules) if (executed?.modules?.[id] !== source) problems.push('Browser modules are missing or stale.');
  try { if (new URL(proof.url).origin !== new URL(preview.url).origin) problems.push('Browser URL belongs to another preview.'); } catch { problems.push('Browser URL is missing.'); }
  return { state: problems.length ? 'unverified' : 'verified', problems: [...new Set(problems)], module_count: modules.length, coverage: served?.coverage ?? null };
}
