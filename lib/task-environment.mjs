// Local task ownership is shared by linked worktrees, never by unrelated clones.
import fs from 'node:fs';
import { basename, dirname, join, resolve, relative, isAbsolute } from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { confinedPath } from './references.mjs';
import { taskRuntimeEnvironment } from './task-runtime.mjs';
import { optimizationDue } from './task-optimization.mjs';

const ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
export function taskGit(root, ...args) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8', timeout: 30000, maxBuffer: 32 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] }).replace(/\r?\n$/, '');
}
// A task command resolves its own checkout and the shared task store without
// enumerating the repository's other worktrees: with hundreds of them, one
// `git worktree list` costs a noticeable part of a second (#279).
export function taskRepository(root) {
  const worktree = fs.realpathSync(taskGit(root, 'rev-parse', '--show-toplevel'));
  const common = fs.realpathSync(resolve(worktree, taskGit(worktree, 'rev-parse', '--git-common-dir')));
  // Git names the main worktree after the common directory without a trailing
  // `.git`; bare, separate-git-dir and submodule layouts keep the directory itself.
  return { worktree, common, main: basename(common) === '.git' ? dirname(common) : common };
}
// Whole-repository enumeration, reserved for the questions that need every
// worktree. Each call runs one `git worktree list`; never call it per task.
export function taskWorktrees(root) {
  return taskGit(root, 'worktree', 'list', '--porcelain', '-z').split('\0\0').filter(Boolean).map(block => {
    const fields = Object.fromEntries(block.split('\0').filter(Boolean).map(line => { const at = line.indexOf(' '); return at < 0 ? [line, true] : [line.slice(0, at), line.slice(at + 1)]; }));
    return { path: fields.worktree, branch: fields.branch?.replace(/^refs\/heads\//, ''), head: fields.HEAD, locked: fields.locked };
  });
}
function taskPath(repo, id) {
  if (!ID.test(id ?? '') || id.length > 70) throw new Error('Task identity must be short lowercase kebab-case.');
  return confinedPath(repo.common, `groundworks/tasks/${id}.json`);
}
function store(repo, task) {
  const file = taskPath(repo, task.id);
  fs.mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  taskPath(repo, task.id);
  const temp = confinedPath(repo.common, `groundworks/tasks/${task.id}.${randomBytes(8).toString('hex')}.tmp`);
  fs.writeFileSync(temp, JSON.stringify(task, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  fs.renameSync(temp, file);
}
// Task records are read from the shared store; one repository resolution serves them all.
function taskRecordNames(repo) {
  const folder = confinedPath(repo.common, 'groundworks/tasks', { allowDirectory: true });
  return fs.existsSync(folder) ? fs.readdirSync(folder).filter(name => name.endsWith('.json')).map(name => name.slice(0, -5)) : [];
}
function tasksIn(repo) {
  return taskRecordNames(repo).map(id => readTask(repo, id));
}
function readTask(repo, id) {
  const task = read(taskPath(repo, id));
  if (task.format !== 'groundworks-task' || task.schema_version !== 1 || task.id !== id || task.repository !== repo.common || !isAbsolute(task.worktree) || !task.branch || !Array.isArray(task.apps) || !Array.isArray(task.steps)) throw new Error('Invalid task association. Preserve the record and inspect its ownership.');
  return task;
}
// Aliases are keyed independently so unrelated branch/checkout reservations do
// not contend. Legacy records initialize the aliases once under the old lock.
function ownershipPath(repo, name) {
  return confinedPath(repo.common, `groundworks/tasks/ownership/${name}`);
}
const ownershipKey = (kind, identity) => `${kind}-${hash(identity)}`;
function readOwner(repo, key) {
  const file = ownershipPath(repo, key);
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim() : null;
}
function writeOwner(repo, key, id) {
  const target = ownershipPath(repo, key);
  const temporary = ownershipPath(repo, `${key}.${randomBytes(8).toString('hex')}.tmp`);
  fs.writeFileSync(temporary, id + '\n', { flag: 'wx', mode: 0o600 });
  fs.renameSync(temporary, target);
}
function assertUnassigned(repo, id, branch, checkout) {
  const ready = fs.existsSync(ownershipPath(repo, 'ready'));
  const keys = [ownershipKey('branch', branch), ownershipKey('checkout', checkout)];
  const candidates = ready ? [...new Set(keys.map(key => readOwner(repo, key)))].filter(owner => owner && owner !== id && fs.existsSync(taskPath(repo, owner))).map(owner => readTask(repo, owner)) : tasksIn(repo);
  const owner = candidates.find(task => task.id !== id && !task.retired_at && (task.branch === branch || task.worktree === checkout));
  if (owner) throw new Error(`Environment belongs to task ${owner.id}.`);
}
function reserveTask(repo, task) {
  if (!fs.existsSync(ownershipPath(repo, 'ready'))) withLock(repo, () => {
    if (fs.existsSync(ownershipPath(repo, 'ready'))) return;
    fs.mkdirSync(confinedPath(repo.common, 'groundworks/tasks/ownership', { allowDirectory: true }), { recursive: true, mode: 0o700 });
    const aliases = new Map();
    for (const existing of tasksIn(repo)) {
      if (existing.retired_at) continue;
      for (const key of [ownershipKey('branch', existing.branch), ownershipKey('checkout', existing.worktree)]) {
        if (aliases.has(key)) throw new Error('Multiple active records share a branch or checkout. Reconcile ownership before allocating tasks.');
        aliases.set(key, existing.id);
      }
    }
    for (const [key, owner] of aliases) writeOwner(repo, key, owner);
    writeOwner(repo, 'ready', '1');
  }, task.id, 'prepare.lock');
  const branch = ownershipKey('branch', task.branch), checkout = ownershipKey('checkout', task.worktree);
  withLock(repo, () => withLock(repo, () => {
    assertUnassigned(repo, task.id, task.branch, task.worktree);
    writeOwner(repo, branch, task.id);
    writeOwner(repo, checkout, task.id);
    store(repo, task);
  }, task.id, `${checkout}.lock`), task.id, `${branch}.lock`);
}
export function listTasks(root) {
  return tasksIn(taskRepository(root));
}
export function worktreePressure(root) {
  const repo = taskRepository(root);
  const threshold = developmentProfile(repo.main).worktree_warning_threshold ?? 50;
  if (threshold === false) return null;
  if (!Number.isSafeInteger(threshold) || threshold < 1) throw new Error('worktree_warning_threshold must be a positive integer or false.');
  const folder = confinedPath(repo.common, 'worktrees', { allowDirectory: true });
  const linked = fs.existsSync(folder) ? fs.readdirSync(folder, { withFileTypes: true }).filter(entry => entry.isDirectory()).length : 0;
  const registered = linked + 1;
  return { registered, threshold, ...(registered > threshold ? { warning: `${registered} Git worktrees are registered. Use change reconcile from a retained checkout to plan post-merge cleanup.` } : {}) };
}
function checkoutOwner(repo) {
  let id;
  if (fs.existsSync(ownershipPath(repo, 'ready'))) id = readOwner(repo, ownershipKey('checkout', repo.worktree));
  else {
    const branch = spawnSync('git', ['symbolic-ref', '--quiet', '--short', 'HEAD'], { cwd: repo.worktree, encoding: 'utf8' }).stdout?.trim();
    if (branch?.startsWith('task/')) id = branch.slice(5);
  }
  if (!id || !ID.test(id) || id.length > 70 || !fs.existsSync(taskPath(repo, id))) return null;
  const task = readTask(repo, id);
  return task.worktree === repo.worktree && !task.retired_at && !task.parked ? task : null;
}
export function indexedTaskForCheckout(root) {
  return checkoutOwner(taskRepository(root));
}
export function loadTask(root, id) {
  const repo = taskRepository(root);
  if (!id) {
    const indexed = checkoutOwner(repo);
    if (indexed) return indexed;
    const matches = fs.existsSync(ownershipPath(repo, 'ready')) ? [] :
      tasksIn(repo).filter(task => task.worktree === repo.worktree && !task.retired_at && !task.parked);
    if (matches.length !== 1) throw new Error('Select a task identity explicitly; this checkout has no unique task association.');
    return matches[0];
  }
  return readTask(repo, id);
}
// A held lock names its holder; a short peer operation is awaited instead of failing at once.
const alive = pid => { try { process.kill(pid, 0); return true; } catch (error) { return error.code === 'EPERM'; } };
function lockHolder(lock) {
  try { const value = read(join(lock, 'owner.json')); return Number.isInteger(value.pid) && value.pid > 0 ? value : null; } catch { return null; }
}
const holderText = holder => holder ? `task ${holder.task ?? 'unknown'} (pid ${holder.pid}${holder.started_at ? `, since ${holder.started_at}` : ''})` : 'an unnamed holder';
function lockWait() {
  const value = Number(process.env.GROUNDWORKS_TASK_LOCK_WAIT_MS ?? 60000);
  return Number.isInteger(value) && value >= 0 && value <= 600000 ? value : 60000;
}
function withLock(repo, operation, task, lockName = `${task}.operation.lock`, wait = lockWait()) {
  taskPath(repo, task);
  const folder = confinedPath(repo.common, 'groundworks/tasks', { allowDirectory: true });
  fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
  const lock = confinedPath(repo.common, `groundworks/tasks/${lockName}`, { allowDirectory: true });
  const deadline = Date.now() + wait;
  let announced;
  for (;;) {
    try { fs.mkdirSync(lock, { mode: 0o700 }); break; }
    catch (error) {
      if (error.code !== 'EEXIST') throw error;
      const holder = lockHolder(lock);
      if (holder && !alive(holder.pid)) throw new Error(`Task operation lock is held by ${holderText(holder)}, which is no longer running. Inspect its task before removing ${lock}.`);
      if (Date.now() >= deadline) throw new Error(`Task operation is already locked by ${holderText(holder)}. Retry after it finishes; inspect abandoned locks before removal.`);
      if (holder && announced !== holder.pid) { announced = holder.pid; process.stderr.write(`Waiting for ${holderText(holder)} to release the task operation lock.\n`); }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
    }
  }
  try { fs.writeFileSync(join(lock, 'owner.json'), JSON.stringify({ pid: process.pid, task, started_at: new Date().toISOString() }), { flag: 'wx', mode: 0o600 }); return operation(); }
  finally { fs.unlinkSync(join(lock, 'owner.json')); fs.rmdirSync(lock); }
}
// Per-task runtime state (detached preview logs) beside the task record, never in the worktree.
export function taskStateFile(root, id, name) {
  const repo = taskRepository(root); taskPath(repo, id);
  if (!/^[\w.-]{1,120}$/.test(name) || name.startsWith('.')) throw new Error('Invalid task state file name.');
  const folder = confinedPath(repo.common, `groundworks/tasks/${id}`, { allowDirectory: true });
  fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
  return confinedPath(repo.common, `groundworks/tasks/${id}/${name}`);
}
export function updateTask(root, id, change) {
  const repo = taskRepository(root);
  return withLock(repo, () => {
    const task = readTask(repo, id);
    const result = change(task, repo) ?? task;
    result.updated_at = new Date().toISOString();
    store(repo, result);
    return result;
  }, id);
}
export function assertTaskWorktree(task, root = task.worktree) {
  const repo = taskRepository(root);
  if (repo.common !== task.repository || repo.worktree !== fs.realpathSync(task.worktree) || taskGit(root, 'symbolic-ref', '--short', 'HEAD') !== task.branch) throw new Error('Task worktree or branch changed; inspect the association before writing.');
  return repo;
}
function checkWriter(task, owner) {
  if (task.writer && task.writer.owner !== owner && Date.parse(task.writer.expires_at) > Date.now()) throw new Error(`Task is claimed by ${task.writer.owner}; coordinate before writing or retiring it.`);
}
export function claimTask(root, id, owner) {
  if (typeof owner !== 'string' || !/^[\w:@.-]{1,120}$/.test(owner)) throw new Error('Use a stable host-session --owner without spaces or secrets.');
  return updateTask(root, id, task => {
    assertTaskWorktree(task); checkWriter(task, owner);
    if (task.retired_at || task.state === 'integrated') throw new Error('An integrated task cannot be claimed for new implementation.');
    task.state = 'active';
    task.writer = { owner, expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString() };
    return task;
  });
}
export function developmentProfile(root) {
  const file = confinedPath(root, 'groundworks/development.json');
  const value = fs.existsSync(file) ? read(file) : {};
  if (value.schema_version !== undefined && value.schema_version !== 1) throw new Error('Unsupported development profile version.');
  if (value.apps !== undefined && (!Array.isArray(value.apps) || value.apps.some(app => !app || typeof app.path !== 'string'))) throw new Error('Development apps must be an array of { path, script?, name? }.');
  return value;
}
export function discoverTaskApps(root) {
  const profile = developmentProfile(root);
  if (profile.apps) return profile.apps.map(app => inspectApp(root, app));
  const manifestFile = confinedPath(root, 'package.json');
  if (!fs.existsSync(manifestFile)) return [];
  const manifest = read(manifestFile), paths = ['.'];
  const workspaces = Array.isArray(manifest.workspaces) ? manifest.workspaces : manifest.workspaces?.packages ?? [];
  for (const pattern of workspaces) {
    if (typeof pattern !== 'string') continue;
    if (pattern.endsWith('/*')) {
      const parent = confinedPath(root, pattern.slice(0, -2), { allowDirectory: true });
      if (fs.existsSync(parent)) for (const name of fs.readdirSync(parent)) {
        if (fs.lstatSync(join(parent, name)).isDirectory()) paths.push(`${pattern.slice(0, -1)}${name}`);
      }
    } else if (!/[?*]/.test(pattern)) paths.push(pattern);
  }
  return [...new Set(paths)].flatMap(path => {
    const directory = path === '.' ? root : confinedPath(root, path, { allowDirectory: true });
    if (!fs.existsSync(join(directory, 'package.json'))) return [];
    const pkg = read(confinedPath(directory, 'package.json', { mustExist: true }));
    return pkg.scripts?.dev ? [inspectApp(root, { path })] : [];
  });
}
function inspectApp(root, app) {
  const directory = app.path === '.' ? root : confinedPath(root, app.path, { mustExist: true, allowDirectory: true });
  const pkg = read(confinedPath(directory, 'package.json', { mustExist: true }));
  const customFile = confinedPath(directory, 'portless.json');
  const custom = pkg.portless ?? (fs.existsSync(customFile) ? read(customFile) : {});
  const script = app.script ?? (typeof custom === 'object' ? custom.script : null) ?? 'dev';
  if (!/^[\w:.-]+$/.test(script) || typeof pkg.scripts?.[script] !== 'string') throw new Error(`No valid ${script} script in ${app.path}.`);
  const id = app.id ?? (app.path === '.' ? 'web' : app.path.replaceAll('/', '-'));
  if (!ID.test(id)) throw new Error('App identity must use lowercase kebab-case.');
  const name = app.name ?? (typeof custom === 'string' ? custom : custom.name) ?? pkg.name?.replace(/^@/, '').replaceAll('/', '-');
  if (!/^[a-z0-9][a-z0-9.-]*$/.test(name ?? '')) throw new Error(`No valid preview name for ${app.path}.`);
  if (typeof (app.route ?? '/') !== 'string' || !(app.route ?? '/').startsWith('/') || (app.route ?? '/').startsWith('//')) throw new Error('App route must stay on the local preview origin.');
  if (new URL(app.route ?? '/', 'http://local.invalid').origin !== 'http://local.invalid') throw new Error('App route must stay on the local preview origin.');
  if (app.source_adapter !== undefined && app.source_adapter !== 'vite') throw new Error('Unknown source adapter; use vite or leave source proof explicitly unavailable.');
  const namespace = app.namespace ?? (app.path.split('/').includes('sandbox') ? 'sandbox' : null);
  if (namespace !== null && namespace !== 'sandbox') throw new Error('App namespace must be sandbox or omitted.');
  return { id, path: app.path, name, explicit_name: Boolean(app.name ?? (typeof custom === 'string' ? custom : custom.name)), namespace, script, route: app.route ?? '/', source_adapter: app.source_adapter ?? null, preview: null, browser: null };
}
function taskAppName(app, task, available) {
  const peers = available.filter(candidate => candidate.namespace === app.namespace);
  const suffix = peers.length > 1 ? `.${app.id}` : '';
  const explicit = app.explicit_name ? `.${app.name.split('.').filter(label => label !== task).join('.')}` : `${suffix}${app.namespace === 'sandbox' ? '.sandbox' : ''}`;
  return { ...app, name: `${task}${explicit === '.' ? '' : explicit}` };
}
// Symbolic HEAD names no branch a PR can target or integration can be measured
// against. A new task resolves a requested or profile-declared HEAD to the
// branch checked out at `start`, which keeps that exact commit. A record that
// already stored HEAD has lost its branch and falls back to the project base.
export function taskBaseRef(root, requested, start) {
  const declared = developmentProfile(root).base, wanted = requested ?? declared;
  if (wanted && wanted !== 'HEAD') return wanted;
  if (wanted === 'HEAD' && start) {
    const branch = spawnSync('git', ['symbolic-ref', '--quiet', '--short', 'HEAD'], { cwd: start, encoding: 'utf8' });
    if (branch.status !== 0 || !branch.stdout.trim()) throw new Error('HEAD is detached and names no base branch; select a named --base.');
    return branch.stdout.trim();
  }
  if (declared && declared !== 'HEAD') return declared;
  return spawnSync('git', ['show-ref', '--verify', '--quiet', 'refs/remotes/origin/main'], { cwd: root }).status === 0 ? 'origin/main' : 'main';
}
export function remoteTaskHead(root, branch, execute = (directory, program, args) => taskGit(directory, ...args)) {
  return execute(root, 'git', ['ls-remote', '--exit-code', 'origin', `refs/heads/${branch}`]).trim().split('\t')[0];
}
function restoreParkedTask(repo, task) {
  const { head, branch } = task.parked;
  let remote;
  try { remote = remoteTaskHead(repo.worktree, branch); } catch { /* An unverifiable branch leaves the task parked. */ }
  if (remote !== head) throw new Error('The parked task remote branch moved or is unavailable. Verify its saved head before restoring the checkout.');
  if (taskGit(repo.worktree, 'rev-parse', '--verify', `refs/heads/${branch}`) !== head) throw new Error('The parked local branch changed. Preserve it and reconcile the saved task head.');
  if (!fs.existsSync(task.worktree)) {
    if (fs.realpathSync(dirname(task.worktree)) !== dirname(task.worktree)) throw new Error('The parked worktree parent moved. Restore it before resuming.');
    taskGit(repo.worktree, 'worktree', 'add', task.worktree, branch);
  }
  assertTaskWorktree(task);
  if (taskGit(task.worktree, 'rev-parse', 'HEAD') !== head || taskGit(task.worktree, 'status', '--porcelain')) throw new Error('The restored checkout changed. Preserve it and reconcile the saved task head.');
  delete task.parked;
  task.state = 'active';
  task.next_action = 'Restored the parked task at its published commit.';
  task.updated_at = new Date().toISOString();
  store(repo, task);
}
export function prepareTask(root, id, options = {}) {
  const repo = taskRepository(root);
  if (!id) return { state: 'existing', task: loadTask(root), reused: true };
  const record = taskPath(repo, id);
  const old = fs.existsSync(record) ? readTask(repo, id) : null;
  if (old?.retired_at) throw new Error('This task is retired. Use its result or explicitly choose a new identity.');
  // Repeating a recorded request reuses its task: a legacy HEAD record, or HEAD
  // asked again from inside the task's own worktree, keeps the recorded base.
  let requested = options.base === undefined || options.base === old?.base_ref ? options.base : taskBaseRef(repo.worktree, options.base, root);
  if (old && options.base === 'HEAD' && requested === old.branch) requested = old.base_ref;
  const base = requested ?? old?.base_ref ?? taskBaseRef(repo.worktree, undefined, root);
  const title = options.title ?? old?.title ?? id.replaceAll('-', ' ');
  if (typeof title !== 'string' || !title.trim() || title.length > 200 || /[\r\n\0]/.test(title)) throw new Error('Use a short single-line task title.');
  if (old && (base !== old.base_ref || title !== old.title)) throw new Error('Task title or base conflicts with its recorded identity; do not silently reuse a different task.');
  if (old?.intent.resume && options.resume && options.resume !== old.intent.resume) throw new Error('Task work record conflicts with its recorded scope.');
  const selected = options.app === undefined ? old?.apps.map(app => app.path) : Array.isArray(options.app) ? options.app : [options.app];
  const available = discoverTaskApps(old && fs.existsSync(old.worktree) ? old.worktree : repo.worktree);
  const requestedApps = selected ? selected.map(path => {
    const app = available.find(item => item.path === path);
    if (!app) throw new Error(`Unknown dev app ${path}. Available: ${available.map(item => item.path).join(', ') || 'none'}; declare others in groundworks/development.json.`);
    return old?.apps.find(item => item.id === app.id) ?? taskAppName(app, id, available);
  }) : available.length === 1 ? available.map(app => taskAppName(app, id, available)) : [];
  const apps = old ? [...old.apps, ...requestedApps.filter(app => !old.apps.some(existing => existing.id === app.id))] : requestedApps;
  if (new Set(apps.map(app => app.id)).size !== apps.length || new Set(apps.map(app => app.name)).size !== apps.length) throw new Error('Selected apps need distinct identities and preview names.');
  const checkout = options.checkout ? fs.realpathSync(options.checkout) : old?.worktree ?? join(dirname(repo.main), `${basename(repo.main)}-worktrees`, id);
  if (!old && !options.checkout && fs.existsSync(checkout)) throw new Error('An existing directory needs explicit --checkout adoption; preserve it.');
  if (old && checkout !== old.worktree) throw new Error('Task already has another worktree.');
  // An editor may create a linked checkout without a branch for one agent thread.
  // Explicit adoption names it task/<id> in place rather than adding a second worktree.
  const detached = Boolean(options.checkout) && spawnSync('git', ['symbolic-ref', '--quiet', 'HEAD'], { cwd: checkout }).status !== 0;
  const branch = old?.branch ?? (options.checkout && !detached ? taskGit(checkout, 'symbolic-ref', '--short', 'HEAD') : `task/${id}`);
  if (options.checkout && (taskRepository(checkout).common !== repo.common || ['main', 'master'].includes(branch))) throw new Error('Adopt only an isolated named branch from this repository.');
  // Measured against itself, a task would always count as integrated.
  if (!old && base === branch) throw new Error('A task cannot use its own branch as its base; name the branch it started from.');
  const task = old ? { ...old, apps, intent: { ...old.intent, features: [...new Set([...old.intent.features, ...[].concat(options.feature ?? [])])], resume: old.intent.resume ?? options.resume ?? null } } : { schema_version: 1, format: 'groundworks-task', id, title, repository: repo.common, main: repo.main, branch, worktree: checkout,
    base_ref: base, base_revision: taskGit(root, 'rev-parse', '--verify', '--end-of-options', `${base}^{commit}`), state: 'preparing',
    intent: { features: options.feature ? [].concat(options.feature) : [], resume: options.resume ?? null }, apps, steps: [], created_at: new Date().toISOString() };
  const adoptDetached = detached && !task.steps.includes('worktree');
  const assertDetached = revision => {
    if (checkout === repo.main) throw new Error('Adopt a linked checkout without a branch; the main checkout stays as it is.');
    if (taskGit(checkout, 'status', '--porcelain')) throw new Error('Detached checkout has uncommitted files; preserve them and adopt a clean checkout or a named branch.');
    if (spawnSync('git', ['merge-base', '--is-ancestor', 'HEAD', revision], { cwd: checkout }).status !== 0) throw new Error('Detached checkout has commits outside its base; name a branch for that work and adopt it explicitly.');
  };
  if (adoptDetached) assertDetached(task.base_revision);
  const assertAdoption = current => {
    // A remote base predating local framework adoption would strand the new
    // session on old commands/adapters. Do not copy dirty instructions into it.
    const currentPackage = fs.existsSync(join(repo.worktree, 'package.json')) ? read(confinedPath(repo.worktree, 'package.json', { mustExist: true })) : {};
    const dependency = pkg => pkg.devDependencies?.['@gstangl/groundworks'] ?? pkg.devDependencies?.groundworks ?? pkg.dependencies?.['@gstangl/groundworks'] ?? pkg.dependencies?.groundworks;
    if (dependency(currentPackage)) {
      let basePackage; try { basePackage = JSON.parse(taskGit(root, 'show', `${current.base_revision}:package.json`)); } catch { basePackage = {}; }
      if (dependency(currentPackage) !== dependency(basePackage)) throw new Error('The selected base does not include the current Groundworks adoption. Commit the accepted adoption and select that committed --base before starting the task.');
    }
    const manifest = confinedPath(repo.worktree, 'groundworks/skills.json');
    const ownsEnvironment = skill => ['groundworks-portless', 'groundworks-task'].includes(skill.name) && skill.source === 'package';
    if (fs.existsSync(manifest) && read(manifest).skills?.some(ownsEnvironment)) {
      let selected; try { selected = JSON.parse(taskGit(root, 'show', `${current.base_revision}:groundworks/skills.json`)); } catch { selected = {}; }
      if (!selected.skills?.some(ownsEnvironment)) throw new Error('The selected base does not include the current Portless/task environment adoption. Commit the accepted instructions/adapters and choose their committed --base.');
    }
  };
  if (!options.write) {
    if (!old && !options.deferOwnership) assertUnassigned(repo, id, branch, checkout);
    return { state: 'plan', task, available_apps: !apps.length ? available : apps, app_selection_needed: !apps.length && available.length > 1, reused: Boolean(old) };
  }
  return withLock(repo, () => {
    // Re-read under the lock. A stale pre-lock plan must never overwrite a peer.
    const exists = fs.existsSync(record), current = exists ? readTask(repo, id) : task;
    if (current.retired_at) throw new Error('This task is retired. Retain the completed record.');
    if (options.owner !== undefined) checkWriter(current, options.owner);
    if (current.worktree !== checkout || current.branch !== branch || current.title !== title || current.base_ref !== base) throw new Error('Another preparation established a different association. Inspect the task before retrying.');
    const combined = [...current.apps, ...apps.filter(app => !current.apps.some(existing => existing.id === app.id))];
    if (new Set(combined.map(app => app.name)).size !== combined.length) throw new Error('Selected apps need distinct preview names.');
    if (combined.length !== current.apps.length) { current.apps = combined; current.state = 'active'; }
    current.intent.features = [...new Set([...current.intent.features, ...[].concat(options.feature ?? [])])];
    current.intent.resume ??= options.resume ?? null;
    if (current.parked) {
      restoreParkedTask(repo, current);
      return { state: 'prepared', task: current, available_apps: apps.length ? apps : available, app_selection_needed: !apps.length && available.length > 1, reused: true };
    }
    const freshBase = !options.checkout || adoptDetached;
    if (!exists && !options.base && freshBase && base.startsWith('origin/')) {
      taskGit(root, 'fetch', '--no-tags', 'origin', base.slice('origin/'.length));
      current.base_revision = taskGit(root, 'rev-parse', '--verify', '--end-of-options', `${base}^{commit}`);
    }
    if (!exists && freshBase) assertAdoption(current);
    if (adoptDetached) assertDetached(current.base_revision);
    if (!exists) reserveTask(repo, current);
    else store(repo, current);
    let partial = null;
    if (fs.existsSync(checkout)) {
      if (adoptDetached) taskGit(checkout, 'switch', '--quiet', '-c', branch, current.base_revision);
      assertTaskWorktree(current);
      if (!current.steps.includes('worktree') && !options.checkout) {
        const ancestor = spawnSync('git', ['merge-base', '--is-ancestor', current.base_revision, 'HEAD'], { cwd: checkout });
        if (ancestor.status !== 0) throw new Error('Partial worktree has an unexpected base; retain it for inspection.');
      }
    } else {
      if (options.checkout || current.steps.includes('worktree')) throw new Error('Recorded worktree is missing; retain the task and inspect before rebuilding.');
      // Only an existing branch can be checked out elsewhere; only then is the one full listing needed.
      const branchExists = spawnSync('git', ['show-ref', '--verify', '--quiet', `refs/heads/${branch}`], { cwd: root }).status === 0;
      const attached = branchExists ? taskWorktrees(root).find(tree => tree.branch === branch) : null;
      if (attached) throw new Error(`Branch is already attached at ${attached.path}; adopt it explicitly.`);
      if (fs.existsSync(dirname(checkout)) && fs.realpathSync(dirname(checkout)) !== dirname(checkout)) throw new Error('Worktree parent is a symlink; select its real project-owned location.');
      fs.mkdirSync(dirname(checkout), { recursive: true });
      if (branchExists && !exists) throw new Error('A pre-existing branch needs explicit adoption; preserve its work.');
      if (branchExists && taskGit(root, 'rev-parse', branch) !== current.base_revision) throw new Error('Existing branch has unique work; adopt its environment explicitly.');
      const args = ['worktree', 'add', ...(branchExists ? [] : ['-b', branch]), checkout, branchExists ? branch : current.base_revision];
      try { taskGit(root, ...args); }
      catch (error) {
        // A timeout or post-checkout failure can leave a real environment.
        // Verify its exact association and clean base; never guess or erase it.
        try {
          assertTaskWorktree(current);
          if (taskGit(checkout, 'rev-parse', 'HEAD') !== current.base_revision || taskGit(checkout, 'status', '--porcelain')) throw new Error('Partial checkout is not at its clean expected base.');
        } catch { throw error; }
        partial = { command: ['git', ...args], error: error.message.slice(0, 2000), observed_revision: current.base_revision };
        current.preparation_warning = { ...partial, at: new Date().toISOString() };
        current.next_action = 'Worktree exists at its clean expected base after a failed Git operation. Resume the same task before preview handover.';
      }
    }
    if (!current.steps.includes('worktree')) current.steps.push('worktree');
    if (current.state === 'preparing') current.state = 'active';
    current.updated_at = new Date().toISOString();
    store(repo, current);
    return { state: partial ? 'partial' : 'prepared', task: current, available_apps: !current.apps.length ? available : current.apps, app_selection_needed: !current.apps.length && available.length > 1, reused: exists,
      ...(partial ? { warning: partial, resume_command: ['groundworks', 'change', 'start', current.id, '--project', current.main, '--owner', options.owner ?? '<session>', '--no-preview', '--write'] } : {}) };
  }, id);
}
export function taskReadiness(task) {
  assertTaskWorktree(task);
  const root = task.worktree, profile = developmentProfile(root), manifest = fs.existsSync(join(root, 'package.json')) ? read(confinedPath(root, 'package.json', { mustExist: true })) : null;
  const locks = ['package-lock.json', 'npm-shrinkwrap.json', 'pnpm-lock.yaml', 'yarn.lock', 'bun.lock', 'bun.lockb'].filter(file => fs.existsSync(join(root, file)));
  const manager = manifest?.packageManager?.split('@')[0] ?? (locks.some(file => file.startsWith('pnpm')) ? 'pnpm' : locks.includes('yarn.lock') ? 'yarn' : locks.some(file => file.startsWith('bun.')) ? 'bun' : 'npm');
  const dependencyCount = Object.keys({ ...manifest?.dependencies, ...manifest?.devDependencies }).length;
  const dependencies = !dependencyCount ? 'not-needed' : fs.existsSync(join(root, 'node_modules')) ? 'present-unverified' : 'missing';
  const install = profile.install ?? (manager === 'npm' ? ['npm', locks.some(file => ['package-lock.json', 'npm-shrinkwrap.json'].includes(file)) ? 'ci' : 'install', '--ignore-scripts', '--no-audit', '--no-fund'] : manager === 'pnpm' ? ['pnpm', 'install', '--frozen-lockfile', '--ignore-scripts'] : manager === 'bun' ? ['bun', 'install', '--frozen-lockfile', '--ignore-scripts'] : null);
  const inputs = [...new Set(['package.json', ...locks, ...task.apps.filter(app => app.path !== '.').map(app => `${app.path}/package.json`)])];
  const input_signature = hash(JSON.stringify([install, ...inputs.map(path => [path, fs.existsSync(join(root, path)) ? hash(fs.readFileSync(confinedPath(root, path, { mustExist: true }))) : null])]));
  const restoration_needed = dependencyCount > 0 && (dependencies === 'missing' || task.setup_signature !== input_signature);
  const environment = (profile.env_files ?? []).map(file => ({ ...file, present: fs.existsSync(confinedPath(root, file.to ?? file.from)) }));
  return { dependencies, manager, install, input_signature, restoration_needed, environment, services: (profile.services ?? []).map(service => ({ ...service, state: 'declared', managed_by: 'project' })), selected_apps: task.apps.map(app => ({ id: app.id, path: app.path, script: app.script })),
    problems: [...(restoration_needed ? ['Restore dependencies with change setup --write before starting apps.'] : []), ...environment.filter(file => !file.present).map(file => `Missing declared environment file ${file.to ?? file.from}.`)] };
}
export async function setupTask(root, id, { write = false, run, owner } = {}) {
  const task = loadTask(root, id), readiness = taskReadiness(task);
  const files = [...readiness.environment.filter(file => !file.present).map(file => ({ from: file.from, to: file.to ?? file.from }))];
  // Exact local package artifacts are dependencies, not a blanket ignored-file copy.
  const pkg = fs.existsSync(join(task.worktree, 'package.json')) ? read(join(task.worktree, 'package.json')) : {};
  for (const value of Object.values({ ...pkg.dependencies, ...pkg.devDependencies })) if (typeof value === 'string' && value.startsWith('file:')) {
    const path = value.slice(5); confinedPath(task.worktree, path);
    if (!fs.existsSync(join(task.worktree, path))) files.push({ from: path, to: path });
  }
  if (!write) return { state: 'plan', task, readiness, files };
  if (readiness.restoration_needed && (!Array.isArray(readiness.install) || !readiness.install.length || readiness.install.some(arg => typeof arg !== 'string' || arg.includes('\0')))) throw new Error('Declare an argv install command for the project package manager.');
  updateTask(root, task.id, current => { checkWriter(current, owner); if (current.setup_running) throw new Error('Setup is already running; inspect its journal before retrying.'); current.setup_running = { pid: process.pid, started_at: new Date().toISOString() }; return current; });
  try {
    for (const file of files) {
      const source = confinedPath(task.main, file.from, { mustExist: true });
      const destination = confinedPath(task.worktree, file.to);
      if (fs.existsSync(destination)) continue;
      fs.mkdirSync(dirname(destination), { recursive: true });
      confinedPath(task.worktree, file.to);
      fs.copyFileSync(source, destination, fs.constants.COPYFILE_EXCL); fs.chmodSync(destination, 0o600);
      updateTask(root, task.id, current => { current.copied_files ??= []; current.copied_files.push({ path: file.to, source: file.from, hash: hash(fs.readFileSync(destination)) }); return current; });
    }
    let installation;
    if (readiness.restoration_needed) {
      run ??= (await import('./operations-upgrade.mjs')).runOperation;
      installation = await run(readiness.install[0], readiness.install.slice(1), { cwd: task.worktree, timeout: 120000, env: taskRuntimeEnvironment() });
      if (installation.code !== 0 || installation.timed_out) {
        const log = confinedPath(task.repository, `groundworks/tasks/${task.id}.setup.log`);
        fs.writeFileSync(log, `${installation.stdout ?? ''}\n${installation.stderr ?? ''}`, { mode: 0o600 });
        updateTask(root, task.id, current => { current.setup_failure = { log, code: installation.code, timed_out: Boolean(installation.timed_out), at: new Date().toISOString() }; return current; });
        throw new Error(`Dependency restoration failed. Retain the task; inspect private installer log ${log} and retry setup.`);
      }
      installation = { code: installation.code, timed_out: Boolean(installation.timed_out) };
    }
    const observed = taskReadiness(loadTask(root, task.id));
    if (observed.dependencies === 'missing' || observed.environment.some(file => !file.present)) throw new Error('Restoration did not establish the declared dependency/environment files.');
    updateTask(root, task.id, current => { delete current.setup_failure; current.setup_signature = observed.input_signature; if (!current.steps.includes('setup')) current.steps.push('setup'); return current; });
    const after = taskReadiness(loadTask(root, task.id));
    return { state: 'prepared', task: loadTask(root, task.id), readiness: after, installation };
  } finally { updateTask(root, task.id, current => { delete current.setup_running; return current; }); }
}
// Migrate the optional advisory's history once. Ordinary completion reads one
// compact summary instead of reopening every task record.
function recordCompletion(repo, task, now) {
  const file = confinedPath(repo.common, 'groundworks/tasks/completion-summary');
  if (!task.finished_at && !fs.existsSync(file)) return;
  withLock(repo, () => {
    const history = fs.existsSync(file) ? read(file) : tasksIn(repo).filter(peer => peer.finished_at).map(completionEntry);
    const peers = history.filter(peer => peer.id !== task.id);
    if (task.finished_at && ['review-ready', 'completed'].includes(task.state) &&
        developmentProfile(task.worktree).optimization !== false && optimizationDue([...peers, task], Date.parse(now))) {
      task.optimization_prompted_at = now;
    }
    const temporary = confinedPath(repo.common, `groundworks/tasks/completion.${randomBytes(8).toString('hex')}.tmp`);
    fs.writeFileSync(temporary, JSON.stringify([...peers, completionEntry(task)]) + '\n', { flag: 'wx', mode: 0o600 });
    fs.renameSync(temporary, file);
  }, task.id, 'completion.lock', 0);
}
function completionEntry({ id, state, finished_at, optimization_prompted_at }) {
  return { id, state, finished_at, optimization_prompted_at };
}
export function transitionTask(root, id, state, { note, owner } = {}) {
  if (!['active', 'paused', 'review-ready', 'completed'].includes(state)) throw new Error('Use active, paused, review-ready or completed; integration is observed separately.');
  return updateTask(root, id, (task, repo) => {
    assertTaskWorktree(task); checkWriter(task, owner);
    if (task.retired_at || task.state === 'integrated') throw new Error('Integrated or retired work cannot silently become another task.');
    task.state = state;
    const now = new Date().toISOString();
    if (['review-ready', 'completed'].includes(state)) task.finished_at ??= now;
    // The advisory may return later after a competing completion, but it never
    // delays the task transition or prevents recording its actual outcome.
    try { if (task.finished_at) recordCompletion(repo, task, now); } catch { /* Optional local advice must not block a task. */ }
    if (note) task.next_action = note;
    if (state !== 'active') delete task.writer;
    return task;
  });
}
export function taskText(task) {
  return [`Task: ${task.id} · ${task.state}`, `Branch: ${task.branch}`, `Worktree: ${task.worktree}`,
    ...(task.apps ?? []).map(app => `${app.id}: ${app.preview?.url ?? 'preview pending'}${app.preview?.url && app.preview.state !== 'verified' ? ` (${app.preview.state})` : ''}${app.browser ? ` · tab ${app.browser.tab}` : ''}`),
    ...(task.pr ? [`PR: ${task.pr.url}`] : []), ...(task.next_action ? [`Next: ${task.next_action}`] : [])].join('\n');
}
export { hash as taskHash };
