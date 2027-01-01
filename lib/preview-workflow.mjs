// Own the launch handle, not merely a saved PID or a plausible hostname.
import fs from 'node:fs';
import { dirname, join, resolve, relative } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { spawn, execFileSync } from 'node:child_process';
import http from 'node:http';
import https from 'node:https';
import { confinedPath } from './references.mjs';
import { inspectPortless, PORTLESS_VERSION } from './preview-tools.mjs';
import { taskRuntimeEnvironment } from './task-runtime.mjs';
import { checkServices, serviceEnvironment } from './task-services.mjs';

const proxyGuard = fileURLToPath(new URL('./preview-proxy-guard.mjs', import.meta.url));
const delay = ms => new Promise(done => setTimeout(done, ms));
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const boundary = 'Verified launch directory, live route ownership and HTTP reachability; compiled revision, application behavior, backend isolation and human acceptance are separate.';
function identity(root) {
  const worktree = fs.realpathSync(git(root, 'rev-parse', '--show-toplevel'));
  return { root: fs.realpathSync(root), worktree, branch: git(root, 'rev-parse', '--abbrev-ref', 'HEAD'), current_revision: git(root, 'rev-parse', 'HEAD') };
}
function filename(root, name) { return confinedPath(root, `.groundworks/evidence/previews/${name}.json`); }
export function portlessExcluded(root, worktree) {
  let directory = resolve(root);
  for (;;) {
    const file = join(directory, 'package.json');
    if (fs.existsSync(file) && read(confinedPath(directory, 'package.json', { mustExist: true })).groundworks?.portless === false) return true;
    if (directory === resolve(worktree)) return false;
    const parent = dirname(directory);
    if (parent === directory || !directory.startsWith(resolve(worktree) + '/')) throw new Error('App directory is outside its worktree.');
    directory = parent;
  }
}
function configuration(root, options) {
  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) throw new Error('Select an existing exact project directory.');
  const current = identity(root);
  const project = read(confinedPath(current.root, 'package.json', { mustExist: true }));
  const custom = project.portless ?? (fs.existsSync(join(current.root, 'portless.json')) ? read(confinedPath(current.root, 'portless.json', { mustExist: true })) : {});
  const defaultName = project.name?.replace(/^@/, '').replaceAll('/', '-');
  const sandbox = relative(current.worktree, current.root).split(/[\\/]/).includes('sandbox');
  const name = options.name ?? (typeof custom === 'string' ? custom : custom.name) ?? (sandbox ? `${defaultName}.sandbox` : defaultName);
  if (typeof name !== 'string' || !/^[a-z0-9][a-z0-9-]*(?:\.[a-z0-9][a-z0-9-]*)*$/.test(name) || name.length > 100) throw new Error('Choose a short lowercase --name containing hostname labels.');
  const script = options.script ?? (typeof custom === 'object' ? custom.script : null) ?? 'dev';
  if (!/^[\w:.-]+$/.test(script) || typeof project.scripts?.[script] !== 'string') throw new Error(`Project package script ${script} is missing or invalid.`);
  if (/\bportless\b/.test(project.scripts[script])) throw new Error('Select the underlying app script with --script; do not nest Portless launches.');
  if (portlessExcluded(current.root, current.worktree)) throw new Error('Portless is explicitly excluded in this project or workspace. Preserve its alternative preview mapping.');
  let owner = current.root, tool;
  for (;;) {
    const manifest = read(confinedPath(owner, 'package.json', { mustExist: true }));
    if (manifest.groundworks?.portless === false) throw new Error('Portless is explicitly excluded at the workspace root.');
    tool = inspectPortless(owner, manifest);
    if (tool.executable || owner === current.worktree) break;
    const parent = dirname(owner);
    if (parent === owner || !parent.startsWith(current.worktree + '/')) { owner = current.worktree; } else owner = parent;
    // Intermediate source directories need not contain a package manifest.
    while (owner !== current.worktree && !fs.existsSync(join(owner, 'package.json'))) owner = dirname(owner);
  }
  if (tool.state !== 'installed' || tool.installed_version !== PORTLESS_VERSION) throw new Error(`This launcher requires a declared local Portless ${PORTLESS_VERSION} and Node 24+. Restore dependencies or review the existing selection; do not overwrite it silently.`);
  const route = new URL(options.route ?? '/', 'http://local.invalid');
  if (route.origin !== 'http://local.invalid') throw new Error('Preview route must remain on its local origin.');
  return { ...current, name, script, route: route.pathname + route.search, services: options.services ?? [], exact_name: Boolean(options.exactName), executable: tool.executable, record_file: filename(current.root, name), proof_boundary: boundary };
}
// Portless's named-command mode retains native framework injection, route
// collisions and process cleanup without applying a second worktree prefix.
function scriptCommand(config) {
  for (let folder = config.root; ; folder = dirname(folder)) {
    const file = join(folder, 'package.json');
    const manager = fs.existsSync(file) ? read(file).packageManager?.split('@')[0] : null;
    if (['npm', 'pnpm', 'yarn', 'bun'].includes(manager)) return [manager, 'run', config.script];
    for (const [lock, pm] of [['pnpm-lock.yaml', 'pnpm'], ['yarn.lock', 'yarn'], ['bun.lockb', 'bun'], ['bun.lock', 'bun'], ['package-lock.json', 'npm']]) {
      if (fs.existsSync(join(folder, lock))) return [pm, 'run', config.script];
    }
    if (folder === config.worktree || dirname(folder) === folder) return ['npm', 'run', config.script];
  }
}
function request({ port, tls = false, hostname = 'localhost', path = '/', ca, method = 'GET' }) {
  return new Promise((done, reject) => {
    const req = (tls ? https : http).request({ host: '127.0.0.1', port, servername: hostname, path, method, ca, headers: { Host: hostname }, timeout: 2000 }, res => {
      // Reachability needs headers, not an unlimited project response body.
      const result = { status: res.statusCode, portless: res.headers['x-portless'] === '1' };
      res.destroy(); done(result);
    });
    req.on('error', reject); req.on('timeout', () => req.destroy(new Error('Local preview request timed out.'))); req.end();
  });
}
async function proxyConfiguration() {
  const dir = resolve(process.env.PORTLESS_STATE_DIR ?? join(homedir(), '.portless'));
  if (!fs.existsSync(join(dir, 'proxy.port'))) throw new Error('Start and configure the local Portless proxy first; this helper does not perform first-use machine setup.');
  const port = Number(fs.readFileSync(join(dir, 'proxy.port'), 'utf8').trim());
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid Portless proxy.port.');
  if (fs.existsSync(join(dir, 'proxy.lan'))) throw new Error('Select a local loopback Portless proxy, not LAN sharing.');
  const tls = fs.existsSync(join(dir, 'proxy.tls'));
  const ca = tls ? fs.readFileSync(join(dir, 'ca.pem')) : undefined;
  const response = await request({ port, tls, ca, method: 'HEAD' });
  if (!response.portless) throw new Error('The configured listener is not a live Portless proxy.');
  return { dir, port, tls, ca };
}
function launchEnvironment(proxy) {
  if (['0', 'false', 'skip'].includes(process.env.PORTLESS)) throw new Error('PORTLESS bypass is enabled; a bypass cannot establish this association.');
  for (const key of ['PORTLESS_LAN', 'PORTLESS_LAN_IP', 'PORTLESS_TAILSCALE', 'PORTLESS_FUNNEL', 'PORTLESS_NGROK']) {
    if (process.env[key] && !['0', 'false'].includes(process.env[key])) throw new Error(`${key} is incompatible with this local preview workflow.`);
  }
  // Match the existing proxy. The process-local preload guard blocks native
  // auto-start before any restart or trust setup can occur during a race.
  return { ...taskRuntimeEnvironment(), PORTLESS_STATE_DIR: proxy.dir, PORTLESS_PORT: String(proxy.port), PORTLESS_SYNC_HOSTS: '0', PORTLESS_HTTPS: proxy.tls ? '1' : '0', CI: '1' };
}
function saved(config) { return fs.existsSync(config.record_file) ? read(confinedPath(config.root, `.groundworks/evidence/previews/${config.name}.json`, { mustExist: true })) : null; }
function same(a, b) { return ['root', 'worktree', 'branch', 'name', 'script'].every(key => a[key] === b[key]) && (a.route ?? '/') === (b.route ?? '/') && Boolean(a.exact_name) === Boolean(b.exact_name) && JSON.stringify(a.services ?? []) === JSON.stringify(b.services ?? []); }
async function askSupervisor(record, { controlOnly = false } = {}) {
  if (record?.format !== 'groundworks-preview' || !Number.isInteger(record.controller_port) || record.controller_port < 1 || record.controller_port > 65535 || !/^[a-f0-9]{64}$/.test(record.nonce ?? '')) throw new Error('Invalid preview record.');
  return new Promise((done, reject) => {
    const req = http.get({ host: '127.0.0.1', port: record.controller_port, path: `/${record.nonce}${controlOnly ? '/owner' : ''}`, timeout: 3000 }, res => {
      let body = ''; res.on('data', chunk => { body += chunk; if (body.length > 32768) req.destroy(new Error('Invalid supervisor response.')); });
      res.on('end', () => { try { if (res.statusCode !== 200) throw new Error('Supervisor rejected the record.'); const value = JSON.parse(body); if (value.nonce !== record.nonce || value.portless_pid !== record.portless_pid) throw new Error('Supervisor identity mismatch.'); done(value); } catch (error) { reject(error); } });
    });
    req.on('error', reject); req.on('timeout', () => req.destroy(new Error('Preview supervisor is unavailable.')));
  });
}
function exited(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 1 || pid > 2147483647) return false;
  try { process.kill(pid, 0); return false; } catch (error) { return error.code === 'ESRCH'; }
}

export function previewOwnerAbsent(root, name, task, app) {
  const file = filename(root, name);
  const lock = confinedPath(root, `.groundworks/evidence/previews/${name}.lock`, { allowDirectory: true });
  if (fs.existsSync(lock)) return false;
  if (!fs.existsSync(file)) return true;
  const record = read(file);
  return record.format === 'groundworks-preview' && record.root === root && record.task_id === task &&
    record.app_id === app && exited(record.supervisor_pid) && exited(record.portless_pid);
}

function sameOwner(a, b) {
  return ['task_id','app_id','source_launch','supervisor_pid','portless_pid','controller_port'].every(key => a?.[key] === b?.[key]);
}

export async function previewStop(root, options = {}) {
  const config = configuration(root, options), record = saved(config);
  if (!record) {
    if (options.controlOnly) throw new Error('The task preview record disappeared before shutdown.');
    return { state: 'stopped', already_stopped: true, ...config };
  }
  if (!same(config, record)) throw new Error('Preview association changed; inspect its original worktree and session.');
  const owner = await askSupervisor(record, options); // Authenticate the live owner, never kill a saved PID.
  if (options.controlOnly && (!options.expectedLaunch?.source_launch || !sameOwner(record, options.expectedLaunch) ||
      !sameOwner(record, owner) || !sameOwner(record, saved(config)) || owner.state !== 'owned' ||
      !options.authorizeStop?.())) throw new Error('The task or preview owner changed before shutdown.');
  await new Promise((done, reject) => {
    const req = http.request({ host: '127.0.0.1', port: record.controller_port, path: `/${record.nonce}/stop`, method: 'POST', timeout: 3000 }, res => {
      res.resume(); res.on('end', () => res.statusCode === 202 ? done() : reject(new Error('Preview owner refused stop.')));
    });
    req.on('error', reject); req.on('timeout', () => req.destroy(new Error('Preview owner did not answer stop.'))); req.end();
  });
  for (let attempt = 0; attempt < 100; attempt++) {
    try { await askSupervisor(record, options); }
    catch {
      const confirmed = !options.controlOnly || previewOwnerAbsent(config.root, config.name, options.task, options.app);
      if (confirmed) return { state: 'stopped', root: config.root, url: record.url };
    }
    await delay(100);
  }
  throw new Error('Preview supervisor did not stop; retain its worktree.');
}
export async function previewStatus(root, options = {}) {
  const config = configuration(root, options);
  const record = saved(config);
  if (!record) return { state: 'unverified', ...config, problems: ['No saved launch; start this worktree preview first.'] };
  try {
    if (!same(config, record)) throw new Error('Worktree, branch or script changed; stop the original session and restart.');
    const result = await askSupervisor(record, options);
    if (!same(config, result)) throw new Error('Supervisor association does not match this worktree.');
    const { nonce, ...publicResult } = result;
    return publicResult;
  } catch (error) { return { state: 'unverified', ...config, launch_revision: record.launch_revision, problems: [error.message] }; }
}
export async function previewStart(root, options = {}, emit = () => {}) {
  const config = configuration(root, options);
  if (!options.write) return { state: 'plan', ...config, command: [process.execPath, '--import', proxyGuard, config.executable, '--name', '<resolved-name>', ...scriptCommand(config)], name_resolution: config.exact_name ? 'get --no-worktree' : 'get with repeated leading label removed', next: 'Use --write in a persistent foreground process session, then preview status before handover.' };
  const timeout = Number(options['timeout-ms'] ?? 30000);
  if (!Number.isInteger(timeout) || timeout < 1000 || timeout > 120000) throw new Error('--timeout-ms must be an integer from 1000 to 120000.');
  const proxy = await proxyConfiguration();
  const env = launchEnvironment(proxy);
  const old = saved(config);
  if (old) {
    let existing;
    try { existing = await askSupervisor(old); } catch { /* stale receipt, no process is killed */ }
    if (existing) {
      if (!same(config, existing) || existing.state !== 'verified') throw new Error('An existing supervisor needs inspection; stop its original session before restarting.');
      const { nonce, ...publicResult } = existing;
      return { ...publicResult, reused: true };
    }
  }
  // Ask the pinned native CLI for normalization/proxy settings. Deduplicate
  // only identical leading labels; unrelated native prefixes remain intact.
  const nativeUrl = execFileSync(process.execPath, [config.executable, 'get', config.name, ...(config.exact_name ? ['--no-worktree'] : [])], { cwd: config.root, env, encoding: 'utf8', timeout: 10000, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const address = new URL(nativeUrl), labels = address.hostname.split('.');
  if (!config.exact_name && labels[0] === labels[1]) labels.shift();
  address.hostname = labels.join('.');
  const url = address.href.replace(/\/$/, '');
  const parsed = new URL(url);
  if (!['http:', 'https:'].includes(parsed.protocol) || !parsed.hostname.endsWith('.localhost') || Number(parsed.port || (parsed.protocol === 'https:' ? 443 : 80)) !== proxy.port || (parsed.protocol === 'https:') !== proxy.tls) throw new Error('Expected a local .localhost URL matching the configured proxy.');
  const folder = dirname(config.record_file);
  fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
  filename(config.root, config.name); // recheck newly created parent ownership
  const lock = confinedPath(config.root, `.groundworks/evidence/previews/${config.name}.lock`, { allowDirectory: true });
  try { fs.mkdirSync(lock, { mode: 0o700 }); } catch { throw new Error(`Launch lock exists: ${lock}. Inspect its original session before deliberately removing a stale lock.`); }
  let child, controller, stopped = false, record, appPort;
  const nonce = randomBytes(32).toString('hex');
  const sourceLaunch = randomBytes(16).toString('hex');
  const stop = () => { stopped = true; if (child && child.exitCode === null && child.signalCode === null) child.kill('SIGTERM'); };
  const route = () => {
    const routes = read(join(proxy.dir, 'routes.json'));
    const selected = routes.find(item => item.hostname === parsed.hostname);
    if (selected && routes.some(item => item.hostname !== parsed.hostname && item.port === selected.port && item.pid > 0 && item.pid !== child.pid)) throw new Error('App port is shared with a different route owner.');
    return selected;
  };
  const check = async () => {
    const now = identity(config.root);
    const base = { ...record, current_revision: now.current_revision, proof_boundary: boundary };
    try {
      if (!same(config, { ...now, name: config.name, script: config.script, route: config.route, services: config.services, exact_name: config.exact_name })) throw new Error('Worktree or branch changed; restart the preview.');
      if (stopped || child.exitCode !== null || child.signalCode !== null) throw new Error('The owned Portless process stopped.');
      const current = route();
      if (!current || current.pid !== child.pid || (appPort !== undefined && current.port !== appPort)) throw new Error('Route is missing or has a different owner or port.');
      if (!Number.isInteger(current.port) || current.port < 1 || current.port > 65535) throw new Error('Invalid app port.');
      const response = await request({ ...proxy, hostname: parsed.hostname, path: config.route });
      const after = route();
      if (!response.portless || response.status < 200 || response.status >= 400) throw new Error(`Preview HTTP response is not ready (${response.status}).`);
      if (!after || after.pid !== child.pid || after.port !== current.port || child.exitCode !== null || child.signalCode !== null || stopped) throw new Error('Route or process changed during the HTTP check.');
      appPort = current.port;
      const services = await checkServices(config.services, { ca: proxy.ca });
      const final = route();
      if (!final || final.pid !== child.pid || final.port !== appPort || child.exitCode !== null || child.signalCode !== null || stopped) throw new Error('Route or process changed during backend health verification.');
      return { ...base, state: 'verified', app_port: appPort, http_status: response.status, backend_health: services };
    } catch (error) { return { ...base, state: 'unverified', problems: [error.message] }; }
  };
  try {
    child = spawn(process.execPath, ['--import', proxyGuard, config.executable, '--name', parsed.hostname.slice(0, -'.localhost'.length), ...scriptCommand(config)], { cwd: config.root, env: { ...env, ...serviceEnvironment(config.services), GROUNDWORKS_TASK_ID: options.task ?? '', GROUNDWORKS_APP_ID: options.app ?? '', GROUNDWORKS_SOURCE_LAUNCH: sourceLaunch }, stdio: ['ignore', 'pipe', 'pipe'] });
    child.stdout.pipe(process.stderr, { end: false }); child.stderr.pipe(process.stderr, { end: false });
    const ended = new Promise(done => { child.once('error', error => done({ error: error.message })); child.once('exit', (code, signal) => done({ code, signal })); });
    process.on('SIGTERM', stop); process.on('SIGINT', stop); process.on('SIGHUP', stop);
    controller = http.createServer(async (req, res) => {
      if (req.url === `/${nonce}/owner` && req.method === 'GET') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ...record, state: stopped ? 'stopping' : 'owned' }));
        return;
      }
      if (req.url === `/${nonce}/stop` && req.method === 'POST') { res.writeHead(202); res.end(); stop(); return; }
      if (req.url !== `/${nonce}` || req.method !== 'GET') { res.writeHead(404); res.end(); return; }
      try { const value = await check(); res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(value)); } catch { res.writeHead(503); res.end(); }
    });
    await new Promise((done, reject) => { controller.once('error', reject); controller.listen(0, '127.0.0.1', done); });
    record = { format: 'groundworks-preview', ...config, url, task_id: options.task ?? null, app_id: options.app ?? null, source_launch: sourceLaunch, proxy_state: proxy.dir, portless_pid: child.pid, supervisor_pid: process.pid, controller_port: controller.address().port, nonce, launch_revision: config.current_revision, started_at: new Date().toISOString() };
    delete record.executable; delete record.record_file;
    let result;
    const deadline = Date.now() + timeout;
    do {
      result = await check();
      if (result.state === 'verified') break;
      if (stopped || child.exitCode !== null || child.signalCode !== null) break;
      await delay(100);
    } while (Date.now() < deadline);
    if (result.state !== 'verified') throw new Error(`Preview did not become ready: ${result.problems?.join(' ')}`);
    const target = filename(config.root, config.name);
    const temporary = confinedPath(config.root, `.groundworks/evidence/previews/${config.name}.${nonce}.tmp`);
    fs.writeFileSync(temporary, JSON.stringify(record, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    fs.renameSync(temporary, target);
    if (process.env.T3CODE_THREAD_ID) {
      // Preview availability is independent of the optional Nudge binding.
      try {
        const { resolveStoreDir } = await import('../nudge/agent/runtime.mjs');
        const { t3ControlSecret } = await import('../nudge/bridge/t3-control.mjs');
        const store = resolveStoreDir();
        if (t3ControlSecret(store)) {
          const { registerT3Preview } = await import('../nudge/agent/t3-preview-binding.mjs');
          registerT3Preview(store, { url, proxyState: proxy.dir, pid: child.pid, appPort,
            threadId: process.env.T3CODE_THREAD_ID });
        }
      } catch (error) { console.error('Nudge preview binding unavailable:', error.message); }
    }
    const { nonce: privateNonce, ...publicResult } = result;
    await emit(publicResult);
    const exit = await ended;
    return { state: 'stopped', root: config.root, branch: config.branch, url, exit, proof_boundary: boundary };
  } finally {
    stop();
    if (child && child.exitCode === null && child.signalCode === null) {
      for (let i = 0; i < 50 && child.exitCode === null && child.signalCode === null; i++) await delay(100);
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    }
    controller?.closeAllConnections(); controller?.close();
    process.removeListener('SIGTERM', stop); process.removeListener('SIGINT', stop); process.removeListener('SIGHUP', stop);
    fs.rmdirSync(lock);
  }
}
export async function commandPreview(root, command, sub, arg, options) {
  const emit = value => console.log(options.json ? JSON.stringify({ schema_version: 1, command: 'preview start', event: 'ready', ...value }) : `Preview ready: ${value.url}\nBranch: ${value.branch}\nWorktree: ${value.worktree}\nProject: ${value.root}\nKeep this foreground session alive; run preview status before handover.`);
  const data = sub === 'start' ? await previewStart(root, options, emit) : sub === 'stop' ? await previewStop(root, options) : await previewStatus(root, options);
  return { code: data.state === 'unverified' ? 1 : data.state === 'stopped' && data.exit?.code ? 1 : 0, data };
}
