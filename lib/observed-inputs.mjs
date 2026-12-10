// Observed inputs: which repository files a check actually depended on when
// it last passed. A check whose observed inputs are byte-identical need not
// run again for local feedback. This selects work; it never produces proof
// for a gate, a release or another subject.
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, readlinkSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import Module from 'node:module';

const TRACER = fileURLToPath(new URL('./input-tracer.cjs', import.meta.url));
// Dependency and runtime selection apply to every check without being read by it.
export const GLOBAL_FILES = ['package.json', 'package-lock.json', 'npm-shrinkwrap.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'yarn.lock', 'bun.lock', 'bun.lockb', '.npmrc', '.nvmrc', '.node-version'];
const SKIPPED = new Set(['.git', 'node_modules', '.groundworks']);
const KEPT_RECORDS = 16;
const sha = value => createHash('sha256').update(value).digest('hex');
const runtime = () => ({ node: process.versions.node.split('.')[0], platform: process.platform, arch: process.arch });

export function tracingSupport() {
  if (process.platform === 'win32') return { supported: false, reason: 'input tracing requires a POSIX host' };
  if (typeof Module.registerHooks !== 'function') return { supported: false, reason: `Node ${process.version} cannot observe module loading; use Node 22.15 or newer` };
  return { supported: true, reason: null };
}

/** Environment that makes every inheriting Node process record into `directory`. */
export function traceEnvironment(root, directory, env = process.env) {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const preload = `--require "${TRACER.replace(/(["\\])/g, '\\$1')}"`;
  return { ...env, NODE_OPTIONS: [env.NODE_OPTIONS, preload].filter(Boolean).join(' '), GROUNDWORKS_TRACE_ROOT: realpathSync(root), GROUNDWORKS_TRACE_DIR: directory };
}

/** Current content state of repository paths, computed once per path. */
export function inputState(root) {
  const cache = new Map();
  const memo = (key, compute) => { if (!cache.has(key)) cache.set(key, compute()); return cache.get(key); };
  const file = path => memo('r\0' + path, () => {
    try {
      const stats = lstatSync(join(root, path));
      if (stats.isSymbolicLink()) return 'link:' + sha(readlinkSync(join(root, path)));
      return stats.isDirectory() ? 'directory' : sha(readFileSync(join(root, path)));
    } catch { return 'absent'; }
  });
  const list = path => memo('l\0' + path, () => {
    try { return sha(JSON.stringify(readdirSync(join(root, path)).filter(name => !SKIPPED.has(name)).sort())); } catch { return 'absent'; }
  });
  const tree = path => memo('t\0' + path, () => {
    const rows = [];
    const walk = directory => {
      let entries;
      try { entries = readdirSync(join(root, directory), { withFileTypes: true }); } catch { rows.push([directory, 'absent']); return; }
      for (const entry of entries.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0)) {
        if (SKIPPED.has(entry.name)) continue;
        const child = directory === '.' ? entry.name : `${directory}/${entry.name}`;
        if (entry.isDirectory()) walk(child); else rows.push([child, file(child)]);
      }
    };
    walk(path);
    return sha(JSON.stringify(rows));
  });
  return {
    of(kind, path) {
      if (kind === 'l') return list(path);
      if (kind === 't') return tree(path);
      const state = file(path);
      if (kind === 'a') return state === 'absent' ? 'absent' : 'present';
      if (kind === 'd') return state === 'directory' ? 'directory' : 'other';
      return state;
    },
    globals: () => memo('globals', () => sha(JSON.stringify(GLOBAL_FILES.map(name => [name, file(name)])))),
  };
}

/** Each traced process separately, with the repository directory it ran in. */
export function readTraceFiles(directory) {
  return (existsSync(directory) ? readdirSync(directory).filter(item => item.endsWith('.jsonl')).sort() : []).map(name => {
    const lines = readFileSync(join(directory, name), 'utf8').split('\n').filter(Boolean);
    const inputs = new Map(), open = new Set();
    let cwd = null, program = null;
    for (const [index, line] of lines.entries()) {
      let row;
      try { row = JSON.parse(line); } catch { if (index !== lines.length - 1) open.add('an input trace is damaged'); continue; }
      const [kind, value] = row;
      if (kind === 'cwd') cwd = value;
      else if (kind === 'process') program = value;
      else if (kind === 'open') open.add(value);
      else if (['r', 'd', 'a', 'l', 't'].includes(kind) && typeof value === 'string') inputs.set(kind + '\0' + value, { kind, path: value });
    }
    return { cwd, program, inputs: [...inputs.values()], open: [...open] };
  });
}

/** Everything the traced processes reported, deduplicated. */
export function readTrace(directory) {
  const inputs = new Map();
  const open = new Set();
  let processes = 0;
  for (const name of existsSync(directory) ? readdirSync(directory).filter(item => item.endsWith('.jsonl')).sort() : []) {
    processes += 1;
    const lines = readFileSync(join(directory, name), 'utf8').split('\n').filter(Boolean);
    for (const [index, line] of lines.entries()) {
      let row;
      // A killed process can leave one unfinished final line; anything else is damage.
      try { row = JSON.parse(line); } catch { if (index !== lines.length - 1) open.add('an input trace is damaged'); continue; }
      const [kind, value] = row;
      if (kind === 'open') open.add(value);
      else if (['r', 'd', 'a', 'l', 't'].includes(kind) && typeof value === 'string') inputs.set(kind + '\0' + value, { kind, path: value });
    }
  }
  if (!processes) open.add('no Node process was observed');
  return { inputs: [...inputs.values()].sort((a, b) => a.path === b.path ? a.kind.localeCompare(b.kind) : a.path < b.path ? -1 : 1), open: [...open].sort(), processes };
}

/** Bind a finished, traced execution to the content it depended on. */
export function observe(root, command, directory, { durationMs = null, revision = null } = {}, state = inputState(root)) {
  const trace = readTrace(directory);
  const inputs = trace.inputs.map(input => ({ ...input, state: state.of(input.kind, input.path) }));
  const record = { schema_version: 1, kind: 'groundworks-observed-inputs', command, runtime: runtime(), globals: state.globals(), open: trace.open,
    processes: trace.processes, inputs, duration_ms: durationMs, revision, observed_at: new Date().toISOString(),
    meaning: 'Files this command depended on when it passed. Unchanged inputs permit skipping it for local feedback only.' };
  return { ...record, digest: sha(JSON.stringify([record.command, record.runtime, record.globals, record.inputs])) };
}

function store(root) {
  const result = spawnSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd: root, encoding: 'utf8' });
  // Linked worktrees share one store: the records are bound to content, not to a checkout.
  return result.status === 0 && result.stdout.trim() ? join(result.stdout.trim(), 'groundworks', 'observed-inputs') : join(root, '.groundworks', 'evidence', 'observed-inputs');
}
const commandKey = command => sha(JSON.stringify([command, runtime()]));

export function saveObservation(root, record) {
  // An open record is kept too: it explains why its check always runs.
  const directory = join(store(root), commandKey(record.command));
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const target = join(directory, `${record.digest}.json`);
  const pending = `${target}.${process.pid}.tmp`;
  writeFileSync(pending, `${JSON.stringify(record)}\n`, { mode: 0o600 });
  renameSync(pending, target);
  const kept = readdirSync(directory).filter(name => name.endsWith('.json')).map(name => ({ name, time: statSync(join(directory, name)).mtimeMs })).sort((a, b) => b.time - a.time);
  for (const old of kept.slice(KEPT_RECORDS)) rmSync(join(directory, old.name), { force: true });
  return target;
}

function records(root, command) {
  const directory = join(store(root), commandKey(command));
  if (!existsSync(directory)) return [];
  return readdirSync(directory).filter(name => name.endsWith('.json')).map(name => {
    try { const record = JSON.parse(readFileSync(join(directory, name), 'utf8')); return record.kind === 'groundworks-observed-inputs' && record.schema_version === 1 && record.command === command ? record : null; }
    catch { return null; }
  }).filter(Boolean).sort((a, b) => String(b.observed_at).localeCompare(String(a.observed_at)));
}

/** Whether changing, adding or removing `path` can alter what this input stands for. */
export const inputTouches = (input, path) => input.kind === 't' ? input.path === '.' || path === input.path || path.startsWith(input.path + '/')
  : input.kind === 'l' ? (dirname(path) === input.path || path === input.path)
    : input.path === path || path.startsWith(input.path + '/');

/**
 * Decide whether a command has to run. `touching` names paths to treat as
 * changed without editing them: the reverse question of the dependency graph.
 */
export function affectedBy(root, command, state = inputState(root), { touching = [] } = {}) {
  const known = records(root, command);
  if (!known.length) return { affected: true, reasons: ['no observed inputs yet'], record: null };
  const differences = record => {
    if (record.open.length) return record.open.map(reason => `cannot be skipped: ${reason}`);
    if (record.globals !== state.globals()) return ['dependency or runtime selection changed'];
    const assumed = touching.flatMap(path => record.inputs.some(input => inputTouches(input, path)) ? [`would be touched: ${path}`] : []);
    return [...assumed, ...record.inputs.filter(input => state.of(input.kind, input.path) !== input.state).map(input => `${input.kind === 'l' || input.kind === 't' ? 'entries changed' : input.kind === 'a' ? 'now exists' : 'changed'}: ${input.path}`)];
  };
  let nearest = null;
  for (const record of known) {
    const reasons = differences(record);
    if (!reasons.length) return { affected: false, reasons: [], record };
    if (!nearest || reasons.length < nearest.reasons.length) nearest = { reasons, record };
  }
  return { affected: true, reasons: nearest.reasons.slice(0, 8), omitted_reasons: Math.max(0, nearest.reasons.length - 8), record: nearest.record };
}

export function forgetObservation(root, record) {
  if (record?.digest) rmSync(join(store(root), commandKey(record.command), `${record.digest}.json`), { force: true });
}
