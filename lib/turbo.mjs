// Turborepo is a project development companion for workspace projects, not a
// Groundworks runtime dependency. Groundworks sets it up, gives every
// worktree one shared cache, records what it executed or replayed, and audits
// which files a task reads that its cache key does not cover.
import fs from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join, posix } from 'node:path';
import { confinedPath } from './references.mjs';
import { readTraceFiles, traceEnvironment, tracingSupport } from './observed-inputs.mjs';

export const TURBO_VERSION = '2.11.14';
const CHECK_SCRIPTS = ['test', 'lint', 'typecheck', 'type-check', 'check'];
const LOCKFILES = { 'package-lock.json': 'npm', 'npm-shrinkwrap.json': 'npm', 'pnpm-lock.yaml': 'pnpm', 'yarn.lock': 'yarn', 'bun.lock': 'bun', 'bun.lockb': 'bun' };
const MANUAL = {
  pnpm: `pnpm add --save-dev --save-exact --workspace-root turbo@${TURBO_VERSION}`,
  yarn: `yarn add --dev --exact turbo@${TURBO_VERSION}`,
  bun: `bun add --dev --exact turbo@${TURBO_VERSION}`,
};
const BUILD_OUTPUT = /^(?:\.\/)?(?:dist|build|out)\//;
// The package manager reads workspace metadata to start a script; Turborepo covers it through the lockfile and package graph.
const PACKAGE_MANAGER = /^(?:npm|npx|pnpm|yarn)(?:-cli)?(?:\.[cm]?js)?(?:\s|$)/;
const boundary = 'Turborepo hashes the files of each package and of its workspace dependencies. Files outside them, environment variables it does not declare and services are not part of its cache key; `groundworks turbo audit` finds undeclared file reads.';

const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const git = (root, ...args) => spawnSync('git', args, { cwd: root, encoding: 'utf8' });

/** Workspace patterns, package manager and packages of a project root. */
export function inspectWorkspace(root) {
  const project = readJson(confinedPath(root, 'package.json', { mustExist: true }));
  let patterns = Array.isArray(project.workspaces) ? project.workspaces : Array.isArray(project.workspaces?.packages) ? project.workspaces.packages : [];
  const pnpmFile = join(root, 'pnpm-workspace.yaml');
  if (!patterns.length && fs.existsSync(pnpmFile)) {
    const lines = fs.readFileSync(pnpmFile, 'utf8').split(/\r?\n/);
    const start = lines.findIndex(line => /^packages\s*:/.test(line));
    if (start >= 0) for (const line of lines.slice(start + 1)) {
      const match = line.match(/^\s+-\s*['"]?([^'"#]+?)['"]?\s*(?:#.*)?$/);
      if (match) patterns.push(match[1]); else if (/^\S/.test(line)) break;
    }
  }
  const lock = Object.keys(LOCKFILES).find(file => fs.existsSync(join(root, file)));
  const manager = project.packageManager?.split('@')[0] ?? (lock ? LOCKFILES[lock] : fs.existsSync(pnpmFile) ? 'pnpm' : 'npm');
  const directories = expand(root, patterns);
  const packages = directories.map(directory => {
    try {
      const value = readJson(join(root, directory, 'package.json'));
      const entries = [value.main, value.module, value.types, ...(typeof value.exports === 'string' ? [value.exports] : Object.values(value.exports ?? {}).flatMap(item => typeof item === 'string' ? [item] : Object.values(item ?? {})))].filter(item => typeof item === 'string');
      return { directory, name: value.name ?? directory, scripts: Object.keys(value.scripts ?? {}), dependencies: Object.keys({ ...value.dependencies, ...value.devDependencies, ...value.peerDependencies }),
        build_output: entries.some(entry => BUILD_OUTPUT.test(entry)) };
    } catch { return null; }
  }).filter(Boolean);
  return { project, patterns, manager, packages };
}

// Expand workspace patterns: literal segments, `*` for one directory level and `**` for any depth.
function expand(root, patterns) {
  const included = new Set();
  const walk = (base, segments, add) => {
    if (!segments.length) { if (fs.existsSync(join(root, base, 'package.json'))) add(base); return; }
    const [head, ...rest] = segments;
    const children = () => { try { return fs.readdirSync(join(root, base || '.'), { withFileTypes: true }).filter(entry => entry.isDirectory() && entry.name !== 'node_modules' && !entry.name.startsWith('.')).map(entry => entry.name); } catch { return []; } };
    if (head === '**') { walk(base, rest, add); for (const name of children()) walk(posix.join(base, name), segments, add); }
    else if (head.includes('*')) { const pattern = new RegExp(`^${head.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replaceAll('*', '[^/]*')}$`); for (const name of children()) if (pattern.test(name)) walk(posix.join(base, name), rest, add); }
    else walk(posix.join(base, head), rest, add);
  };
  for (const pattern of patterns.filter(item => !item.startsWith('!'))) walk('', posix.normalize(pattern).replace(/^\.\//, '').replace(/\/$/, '').split('/'), directory => included.add(directory));
  for (const pattern of patterns.filter(item => item.startsWith('!'))) walk('', posix.normalize(pattern.slice(1)).replace(/^\.\//, '').replace(/\/$/, '').split('/'), directory => included.delete(directory));
  return [...included].filter(directory => directory && directory !== '.').sort();
}

/** The locally installed Turborepo package, or null. */
export function installedTurbo(root) {
  const metadata = join(root, 'node_modules/turbo/package.json');
  if (!fs.existsSync(metadata)) return null;
  try {
    const value = readJson(metadata);
    const bin = typeof value.bin === 'string' ? value.bin : value.bin?.turbo;
    if (value.name !== 'turbo' || typeof bin !== 'string' || bin.split('/').includes('..')) return null;
    const executable = join(root, 'node_modules/turbo', bin);
    return fs.existsSync(executable) ? { version: value.version, executable } : null;
  } catch { return null; }
}

/** Whether Groundworks should treat this project as Turborepo-managed. */
export function turboProject(root) {
  const installed = installedTurbo(root);
  return fs.existsSync(join(root, 'turbo.json')) && installed ? installed : null;
}

export function sharedCacheDirectory(root) {
  const result = git(root, 'rev-parse', '--path-format=absolute', '--git-common-dir');
  return result.status === 0 && result.stdout.trim() ? join(result.stdout.trim(), 'groundworks', 'turbo-cache') : null;
}

function turboConfiguration(packages) {
  const scripts = CHECK_SCRIPTS.filter(script => packages.some(item => item.scripts.includes(script)));
  const tasks = { transit: { dependsOn: ['^transit'] } };
  for (const script of scripts) tasks[script] = { dependsOn: ['transit'], outputs: [] };
  return { scripts, content: `${JSON.stringify({ $schema: 'https://turborepo.com/schema.json', tasks }, null, 2)}\n` };
}

function npmVersion() {
  const result = spawnSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['--version'], { encoding: 'utf8', timeout: 20000 });
  return result.status === 0 && /^\d+\.\d+\.\d+/.test(result.stdout.trim()) ? result.stdout.trim() : null;
}

function ignoresTurbo(root) {
  const result = spawnSync('git', ['check-ignore', '-q', '--no-index', '.turbo/runs/summary.json'], { cwd: root });
  return result.status === 0;
}

export function planTurboSetup(root) {
  if (fs.lstatSync(root).isSymbolicLink()) throw new Error('Project root is a symlink; resolve ownership before companion installation.');
  root = fs.realpathSync(root);
  const workspace = inspectWorkspace(root);
  const plan = { type: 'groundworks-turbo-setup', root, version: TURBO_VERSION, manager: workspace.manager, status: 'preview', packages: workspace.packages.length, changes: [], problems: [], findings: [], proof_boundary: boundary };
  for (let parent = dirname(root); parent !== dirname(parent); parent = dirname(parent)) {
    if (!fs.existsSync(join(parent, 'package.json'))) continue;
    try { if (readJson(join(parent, 'package.json')).workspaces) plan.problems.push('This target is below a workspace root; set up Turborepo at the workspace root.'); }
    catch { plan.problems.push('Cannot inspect ancestor package ownership.'); }
    break;
  }
  if (!workspace.patterns.length || !workspace.packages.length) plan.problems.push('This is not a workspace project: Turborepo selects and caches checks between packages, and a single package gains nothing from it.');
  if (plan.problems.length) return { ...plan, status: 'blocked' };

  const configuration = turboConfiguration(workspace.packages);
  if (!fs.existsSync(join(root, 'turbo.json'))) {
    if (!configuration.scripts.length) plan.problems.push(`No workspace package has a check script (${CHECK_SCRIPTS.join(', ')}); write turbo.json for the project's own task names.`);
    else plan.changes.push({ kind: 'file', file: 'turbo.json', content: configuration.content, tasks: ['transit', ...configuration.scripts] });
  }
  const declared = workspace.project.devDependencies?.turbo ?? workspace.project.dependencies?.turbo ?? null;
  const installed = installedTurbo(root);
  if (!declared) {
    if (workspace.manager === 'npm') plan.changes.push({ kind: 'dependency', name: 'turbo', version: TURBO_VERSION, command: { executable: process.platform === 'win32' ? 'npm.cmd' : 'npm', args: ['install', '--prefix', root, '--global=false', '--save-dev', '--save-exact', '--ignore-scripts', '--no-audit', '--no-fund', `turbo@${TURBO_VERSION}`] } });
    else plan.problems.push(`Groundworks installs Turborepo automatically with npm only. Run \`${MANUAL[workspace.manager] ?? `turbo@${TURBO_VERSION} as an exact development dependency`}\` with the project's package manager, then run setup again.`);
  } else if (!installed) plan.problems.push(`Turborepo is declared as ${declared} but not installed; restore dependencies with the project's package manager.`);
  if (!workspace.project.packageManager && !workspace.project.devEngines?.packageManager) {
    const version = workspace.manager === 'npm' ? npmVersion() : null;
    if (version) plan.changes.push({ kind: 'package-manager', field: 'packageManager', value: `npm@${version}`, reason: 'Turborepo requires the package manager to be named.' });
    else plan.problems.push('Turborepo requires a packageManager field; add the project\'s package manager and version.');
  }
  if (!ignoresTurbo(root)) plan.changes.push({ kind: 'ignore', file: '.gitignore', line: '.turbo' });
  const names = new Set(workspace.packages.map(item => item.name));
  const consumed = workspace.packages.filter(item => item.build_output && workspace.packages.some(other => other.dependencies.includes(item.name)) && names.has(item.name));
  if (consumed.length) plan.findings.push(`Consumed through build output: ${consumed.map(item => item.name).join(', ')}. Their dependents' cached checks are only valid when a build task with declared outputs runs first; add "build": { "dependsOn": ["^build"], "outputs": [...] } and "dependsOn": ["^build", "transit"] to those checks.`);
  plan.findings.push('Tasks read only the environment variables declared in turbo.json (strict mode); a check that needs one fails visibly until it is declared under "env" or "passThroughEnv".');
  if (plan.problems.length) return { ...plan, status: 'blocked' };
  return { ...plan, status: plan.changes.length ? 'planned' : 'unchanged' };
}

export async function setupTurbo(root, { write = false, run } = {}) {
  const plan = planTurboSetup(root);
  if (!write || plan.status !== 'planned') return plan;
  run ??= (await import('./operations-upgrade.mjs')).runOperation;
  const written = [];
  for (const change of plan.changes) {
    if (change.kind === 'file') { fs.writeFileSync(confinedPath(plan.root, change.file), change.content, { flag: 'wx' }); written.push(change.file); }
    if (change.kind === 'ignore') {
      const file = confinedPath(plan.root, '.gitignore');
      const current = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
      fs.writeFileSync(file, `${current}${current && !current.endsWith('\n') ? '\n' : ''}${change.line}\n`);
      written.push('.gitignore');
    }
    if (change.kind === 'package-manager') {
      const file = confinedPath(plan.root, 'package.json', { mustExist: true });
      const text = fs.readFileSync(file, 'utf8');
      const value = JSON.parse(text);
      value.packageManager = change.value;
      fs.writeFileSync(file, `${JSON.stringify(value, null, text.match(/^\{\n(\s+)"/)?.[1] ?? 2)}\n`);
      written.push('package.json');
    }
  }
  const dependency = plan.changes.find(change => change.kind === 'dependency');
  let installation = null;
  if (dependency) {
    installation = await run(dependency.command.executable, dependency.command.args, { cwd: plan.root, timeout: 180000 });
    if (installation.code !== 0 || installation.timed_out) return { ...plan, status: 'failed', written, installation, problems: ['Turborepo installation failed. Inspect the project diff and package-manager output before retrying; partial package and lockfile changes may remain.'] };
  }
  const installed = installedTurbo(plan.root);
  const project = readJson(join(plan.root, 'package.json'));
  if (!installed || (dependency && (installed.version !== TURBO_VERSION || project.devDependencies?.turbo !== TURBO_VERSION))) return { ...plan, status: 'failed', written, installation, problems: ['The exact Turborepo development dependency and executable were not found after installation. Inspect package.json, the lockfile and node_modules.'] };
  const verification = await run(process.execPath, [installed.executable, '--version'], { cwd: plan.root, timeout: 30000 });
  if (verification.code !== 0 || verification.timed_out || verification.stdout.trim() !== installed.version) return { ...plan, status: 'failed', written, installation, verification, problems: ['The installed Turborepo executable did not report its version.'] };
  return { ...plan, status: 'installed', written, installation, verification: { version: verification.stdout.trim() } };
}

/**
 * Environment for a command check in a Turborepo project: one cache for all
 * worktrees, a run summary per invocation and, for target evidence, forced
 * execution. Returns null when the project does not use Turborepo.
 */
export function turboEnvironment(root, { exact = false, env = process.env } = {}) {
  if (!turboProject(root)) return null;
  const extra = {};
  const shared = sharedCacheDirectory(root);
  if (shared && !env.TURBO_CACHE_DIR) extra.TURBO_CACHE_DIR = shared;
  // Summaries are written below .turbo; only an ignored directory keeps the subject clean.
  if (ignoresTurbo(root)) extra.TURBO_RUN_SUMMARY = 'true';
  if (exact) extra.TURBO_FORCE = 'true';
  return { env: extra, summaries: Boolean(extra.TURBO_RUN_SUMMARY), shared_cache: Boolean(extra.TURBO_CACHE_DIR), forced: exact };
}

const summaryDirectory = root => join(root, '.turbo', 'runs');
export function summaryNames(root) {
  try { return new Set(fs.readdirSync(summaryDirectory(root)).filter(name => name.endsWith('.json'))); } catch { return new Set(); }
}

/** Read and remove the run summaries a command produced; they are temporary. */
export function collectSummaries(root, before, { attributed = true, forced = false } = {}) {
  const names = [...summaryNames(root)].filter(name => !before.has(name)).sort();
  const tasks = [];
  for (const name of names) {
    const file = join(summaryDirectory(root), name);
    // Ordering-only tasks such as transit have no command and never execute.
    try { for (const task of readJson(file).tasks ?? []) if (task.command !== '<NONEXISTENT>') tasks.push(task); } catch { /* an unreadable summary leaves the counts incomplete */ }
    if (attributed) fs.rmSync(file, { force: true });
  }
  if (!names.length) return null;
  if (!attributed) return { runs: names.length, attributed: false, meaning: 'Concurrent checks wrote summaries; executed and replayed tasks cannot be attributed to this check.' };
  const replayed = tasks.filter(task => task.cache?.status === 'HIT');
  return { runs: names.length, attributed: true, forced, tasks: tasks.length, executed: tasks.length - replayed.length, replayed: replayed.length,
    time_saved_ms: replayed.reduce((sum, task) => sum + (task.cache?.timeSaved ?? 0), 0),
    failed: tasks.filter(task => task.execution && task.execution.exitCode !== 0).map(task => task.taskId) };
}

function runTurbo(installed, root, args, env) {
  return new Promise(done => {
    const child = spawn(process.execPath, [installed.executable, ...args], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '', stderr = '';
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.once('close', code => done({ code, stdout, stderr }));
  });
}

const insideDirectory = (path, directory) => directory === '.' || path === directory || path.startsWith(directory + '/');
const outputPrefix = (directory, pattern) => posix.join(directory, pattern.replace(/^!/, '').split(/[*?{[]/)[0]).replace(/\/$/, '');

/**
 * Execute one task in every selected package under observation and report
 * the files each package read that its Turborepo cache key does not cover.
 */
export async function auditTurbo(root, { task = 'test', filters = [] } = {}) {
  root = fs.realpathSync(root);
  const installed = turboProject(root);
  if (!installed) throw new Error('No Turborepo project here: run groundworks turbo setup first.');
  const support = tracingSupport();
  if (!support.supported) throw new Error(support.reason);
  const scope = filters.flatMap(filter => ['--filter', filter]);
  const base = { ...process.env, ...turboEnvironment(root).env };
  const dry = await runTurbo(installed, root, ['run', task, '--dry=json', ...scope], base);
  if (dry.code !== 0) throw new Error(`turbo run ${task} --dry=json failed: ${dry.stderr.trim().split('\n').slice(-3).join(' ')}`);
  const plan = JSON.parse(dry.stdout);
  const byId = new Map(plan.tasks.map(item => [item.taskId, item]));
  const selected = plan.tasks.filter(item => item.task === task && item.command !== '<NONEXISTENT>' && !item.taskId.startsWith('//#'));
  const global = new Set(Object.keys(plan.globalCacheInputs?.files ?? {}));
  const covered = item => {
    const files = new Set(global), outputs = [], seen = new Set();
    const visit = id => {
      const current = byId.get(id);
      if (!current || seen.has(id)) return;
      seen.add(id);
      for (const input of Object.keys(current.inputs ?? {})) files.add(posix.normalize(posix.join(current.directory, input)));
      if (id !== item.taskId) for (const pattern of current.outputs ?? []) outputs.push(outputPrefix(current.directory, pattern));
      for (const dependency of current.dependencies ?? []) visit(dependency);
    };
    visit(item.taskId);
    return path => files.has(path) || outputs.some(prefix => prefix && insideDirectory(path, prefix));
  };

  const traces = fs.mkdtempSync(join(tmpdir(), 'groundworks-turbo-audit-'));
  let execution;
  const before = summaryNames(root);
  try {
    // Strict mode would withhold the observation's own variables from the tasks.
    execution = await runTurbo(installed, root, ['run', task, '--continue', '--env-mode=loose', '--output-logs=errors-only', ...scope], traceEnvironment(root, traces, { ...base, TURBO_FORCE: 'true', TURBO_RUN_SUMMARY: 'true' }));
    const summary = collectSummaries(root, before);
    const failedIds = new Set(summary?.failed ?? []);
    const directories = selected.map(item => item.directory).sort((a, b) => b.length - a.length);
    const owner = cwd => cwd === null || cwd === '' ? null : directories.find(directory => insideDirectory(cwd, directory)) ?? null;
    const processes = readTraceFiles(traces);
    const packages = selected.map(item => {
      const own = processes.filter(trace => owner(trace.cwd) === item.directory);
      const hashed = covered(item);
      const reads = [...new Set(own.filter(trace => !PACKAGE_MANAGER.test(trace.program ?? '')).flatMap(trace => trace.inputs.filter(input => input.kind === 'r').map(input => input.path)))].sort();
      const undeclared = reads.filter(path => !hashed(path) && !path.startsWith('.turbo/'));
      const unobserved = [...new Set(own.flatMap(trace => trace.open))].sort();
      const outside = undeclared.filter(path => !insideDirectory(path, item.directory));
      const suggestion = outside.length ? { [`${item.package}#${task}`]: { dependsOn: byId.get(item.taskId)?.resolvedTaskDefinition?.dependsOn ?? [], inputs: ['$TURBO_DEFAULT$', ...outside.map(path => `$TURBO_ROOT$/${path}`)] } } : null;
      const state = failedIds.has(item.taskId) ? 'failed' : !own.length ? 'unobserved' : undeclared.length ? 'undeclared' : 'clean';
      return { task: item.taskId, directory: item.directory, state, reads: reads.length, undeclared, unobserved, ...(suggestion ? { suggestion } : {}) };
    });
    const problems = packages.filter(item => item.state !== 'clean');
    return { schema_version: 1, type: 'groundworks-turbo-audit', task, turbo: installed.version, packages,
      result: problems.length || execution.code !== 0 ? 'findings' : 'clean',
      meaning: 'Observed file reads compared with Turborepo\'s cache key for each task. Reads by the package manager itself, unobserved programs, environment variables, time and network are not compared; a clean result covers what was observed in this execution.',
      text: auditText(task, packages, execution.code) };
  } finally { fs.rmSync(traces, { recursive: true, force: true }); }
}

function auditText(task, packages, code) {
  const lines = [`Audit of turbo task "${task}" in ${packages.length} package(s).`];
  for (const item of packages) {
    lines.push(`  ${item.state}: ${item.task} (${item.reads} files read)`);
    for (const path of item.undeclared.slice(0, 12)) lines.push(`    not in its cache key: ${path}`);
    if (item.undeclared.length > 12) lines.push(`    … and ${item.undeclared.length - 12} more (see --json)`);
    for (const reason of item.unobserved) lines.push(`    partly unobserved: ${reason}`);
    if (item.suggestion) lines.push(`    add to turbo.json "tasks": ${JSON.stringify(item.suggestion)}`);
  }
  if (code !== 0) lines.push(`turbo exited with ${code}; failed tasks cannot be fully audited.`);
  return lines.join('\n');
}

export async function commandTurbo(root, command, sub, id, flags = {}) {
  try {
    if (sub === 'setup') {
      const data = await setupTurbo(root, { write: Boolean(flags.write) });
      const lines = [`Turborepo ${data.version} setup: ${data.status}`, ...data.changes.map(change => `  ${change.kind === 'file' ? `write ${change.file} (tasks: ${change.tasks.join(', ')})` : change.kind === 'dependency' ? `install turbo@${change.version} as an exact development dependency` : change.kind === 'package-manager' ? `set package.json packageManager to ${change.value}` : `ignore ${change.line} in .gitignore`}`),
        ...data.problems.map(problem => `BLOCKED: ${problem}`), ...data.findings.map(finding => `NOTE: ${finding}`), ...(data.status === 'planned' ? ['Run again with --write to apply.'] : [])];
      return { data: { ...data, text: lines.join('\n') }, code: ['blocked', 'failed'].includes(data.status) ? 1 : 0 };
    }
    if (sub === 'audit') {
      const filters = flags.filter === undefined ? [] : Array.isArray(flags.filter) ? flags.filter : [flags.filter];
      const data = await auditTurbo(root, { task: flags.task ?? 'test', filters });
      return { data, code: data.result === 'clean' ? 0 : 1 };
    }
    throw new Error('Use turbo setup or turbo audit');
  } catch (error) { return { data: { schema_version: 1, error: error.message }, code: 1 }; }
}

