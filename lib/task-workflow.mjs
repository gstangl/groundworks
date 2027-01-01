import { inspectMerge, processBusy, released, retentionPlan } from './task-retention.mjs';
import { localSetting } from './worktree-capacity.mjs';
import fs from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import http from 'node:http';
import https from 'node:https';
import { confinedPath } from './references.mjs';
import { claimRetentionPass, prepareTask, loadTask, listTasks, updateTask, claimTask, setupTask, transitionTask, assertTaskWorktree, taskReadiness, taskGit, taskText, taskHash, taskBaseRef, taskStateFile, developmentProfile, remoteTaskHead, taskRepository, worktreePressure } from './task-environment.mjs';
import { previewStart, previewStatus, previewStop, previewOwnerAbsent, portlessExcluded } from './preview-workflow.mjs';
import { validateBrowserSource } from './task-preview-vite.mjs';
import { previewOrigin } from './task-preview-origin.mjs';
import { optimizationPrompt } from './task-optimization.mjs';
import { serviceBindings } from './task-services.mjs';
import { inspectPreviewService, previewLifecycleBindings } from './task-service-lifecycle.mjs';

const run = (root, executable, args) => execFileSync(executable, args, { cwd: root, encoding: 'utf8', timeout: 120000, maxBuffer: 8 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
export function selectTaskApp(task, id) {
  if (Array.isArray(id)) { if (id.length !== 1) throw new Error('Select exactly one task app for this operation.'); id = id[0]; }
  const app = id ? task.apps.find(app => app.id === id || app.path === id) : task.apps.length === 1 ? task.apps[0] : null;
  if (!app) throw new Error(`Select one of the task apps with --app: ${task.apps.map(item => item.id).join(', ') || 'this task has none'}. Non-web tasks need no preview.`);
  return app;
}
const appDirectory = (task, app) => app.path === '.' ? task.worktree : confinedPath(task.worktree, app.path, { mustExist: true, allowDirectory: true });
const appOptions = (task, app) => ({ name: app.name, exactName: true, script: app.script, route: app.route, task: task.id, app: app.id, services: serviceBindings(task.worktree, app, task.id) });
const previewSnapshot = value => Object.fromEntries(['url', 'state', 'task_id', 'app_id', 'source_launch', 'started_at', 'launch_revision', 'current_revision', 'app_port', 'supervisor_pid'].map(key => [key, value[key]]));
const cliPath = fileURLToPath(new URL('../bin/groundworks.mjs', import.meta.url));
const pause = ms => new Promise(done => setTimeout(done, ms));
// A reused launch keeps its detached record only while the same supervisor answers.
const keepDetached = (previous, live) => previous?.detached && previous.detached.pid === live.supervisor_pid ? { detached: previous.detached } : {};
function logTail(file) {
  try { const text = fs.readFileSync(file, 'utf8'); return text.slice(-2000).trim(); } catch { return ''; }
}
// The host's longest background command must not bound a preview's life. The
// detached supervisor runs the same checked foreground launch in its own process
// session, logs beside the task record and stops only through the authenticated path.
async function detachedPreview(root, task, app, directory, flags, options) {
  const stopCommand = `groundworks change preview --task ${task.id} --app ${app.id} --stop --write`;
  if (!options.write) return { state: 'plan', operation: 'detach', task: task.id, app: app.id, log: taskStateFile(root, task.id, `preview-${app.id}.log`), stop: stopCommand };
  const timeout = Number(options['timeout-ms'] ?? 30000);
  if (!Number.isInteger(timeout) || timeout < 1000 || timeout > 120000) throw new Error('--timeout-ms must be an integer from 1000 to 120000.');
  const live = await previewStatus(directory, flags);
  if (live.state === 'verified') {
    if (live.task_id !== task.id || live.app_id !== app.id) throw new Error('Existing preview belongs to another task; inspect it before reuse.');
    const { detached = null } = keepDetached(selectTaskApp(loadTask(root, task.id), app.id).preview, live);
    return { ...live, reused: true, detached, text: `Preview already running: ${live.url}${detached ? `\nDetached supervisor pid ${detached.pid}; log ${detached.log}` : ''}\nStop with: ${stopCommand}` };
  }
  const log = taskStateFile(root, task.id, `preview-${app.id}.log`);
  const out = fs.openSync(log, 'a', 0o600);
  let child, exited = null;
  try {
    fs.writeSync(out, `\n--- detached preview ${task.id}/${app.id} ${new Date().toISOString()} ---\n`);
    child = spawn(process.execPath, [cliPath, 'change', 'preview', '--task', task.id, '--app', app.id, '--project', task.worktree, '--timeout-ms', String(timeout), '--write', '--json'],
      { cwd: task.worktree, detached: true, windowsHide: true, stdio: ['ignore', out, out], env: { ...process.env, GROUNDWORKS_PREVIEW_DETACHED_LOG: log } });
  } finally { fs.closeSync(out); }
  child.once('error', error => { exited = { error: error.message }; });
  child.once('exit', (code, signal) => { exited = { code, signal }; });
  child.unref();
  const deadline = Date.now() + timeout + 15000;
  while (!exited && Date.now() < deadline) {
    const record = selectTaskApp(loadTask(root, task.id), app.id).preview;
    if (record?.detached?.pid === child.pid && record.state === 'verified') {
      const status = await previewStatus(directory, flags);
      if (status.state === 'verified' && status.supervisor_pid === child.pid) return { ...status, reused: false, detached: record.detached,
        text: `Preview ready: ${status.url}\nDetached supervisor pid ${child.pid}; it outlives this shell and the host's command limit.\nLog: ${log}\nStop with: ${stopCommand}` };
    }
    await pause(100);
  }
  if (!exited) { try { process.kill(process.platform === 'win32' ? child.pid : -child.pid, 'SIGTERM'); } catch { /* already gone */ } }
  throw new Error(`Detached preview ${exited ? `ended before it was ready (${JSON.stringify(exited)})` : 'did not become ready and was stopped'}. Log: ${log}\n${logTail(log)}`);
}
export async function taskPreview(root, id, options = {}, emit = () => {}) {
  const task = loadTask(root, id); assertTaskWorktree(task);
  const app = selectTaskApp(task, options.app), directory = appDirectory(task, app), flags = appOptions(task, app);
  if (options.stop && options.detach) throw new Error('Use --stop alone; it stops foreground and detached previews alike.');
  if (options.services && !options.stop) throw new Error('Use --services with --stop to retire declared task services.');
  if (options.detach) return detachedPreview(root, task, app, directory, flags, options);
  // Set only by detachedPreview for its own child; never inherited by the app.
  const detachedLog = process.env.GROUNDWORKS_PREVIEW_DETACHED_LOG; delete process.env.GROUNDWORKS_PREVIEW_DETACHED_LOG;
  const detached = detachedLog ? { detached: { pid: process.pid, log: detachedLog, started_at: new Date().toISOString() } } : {};
  if (options.stop) {
    const services = options.services ? previewLifecycleBindings(developmentProfile(task.worktree), app.id) : [];
    if (!options.write) return { state: 'plan', operation: 'stop', task: task.id, app: app.id,
      ...(options.services ? { service_lifecycle: await Promise.all(services.map(service => inspectPreviewService(task, service))) } : {}) };
    if (options.services && !services.length) throw new Error('No declared lifecycle services for this task app.');
    const readyToStop = () => {
      const latest = loadTask(root, id);
      const writer = latest.writer;
      if (latest.retired_at || latest.parked || latest.setup_running ||
          (writer && Date.parse(writer.expires_at) > Date.now() && writer.owner !== options.owner) ||
          latest.branch !== task.branch || latest.worktree !== task.worktree || latest.apps.some(candidate => candidate.preview_starting)) return false;
      assertTaskWorktree(latest);
      return JSON.stringify(previewLifecycleBindings(developmentProfile(latest.worktree), app.id)) === JSON.stringify(services);
    };
    if (options.services && !readyToStop()) {
      return { state: 'blocked', blockers: ['A task writer, setup or preview launch is active.'], task };
    }
    const control = options.services ? { ...flags, controlOnly: true } : flags;
    let live;
    try { live = await previewStatus(directory, control); }
    catch (error) { if (!services.length) throw error; }
    const owned = live?.task_id === task.id && live.app_id === app.id && (!options.services || live.state === 'owned');
    if (!owned && !services.length) throw new Error('No authenticated preview association for this task; preserve the other launch.');
    if (live?.task_id && (live.task_id !== task.id || live.app_id !== app.id)) throw new Error('The preview belongs to another task or app.');
    if (options.services && !owned && !previewOwnerAbsent(directory, app.name, task.id, app.id)) {
      return { state: 'blocked', preview_state: 'unverified', blockers: ['The frontend owner could not be verified or ruled out.'], task };
    }

    let result = { state: 'absent' };
    const registrations = new Map();
    if (owned) {
      if (options.services) {
        const preflight = await Promise.all(services.map(service => inspectPreviewService(task, service, {
          observe: record => registrations.set(service.id, record),
        })));
        if (preflight.some(service => ['blocked', 'unverified', 'unregistered', 'stopping'].includes(service.state))) {
          return { state: 'blocked', preview_state: 'retained', service_lifecycle: preflight,
            blockers: ['The service could not clear the frontend for shutdown.'], task };
        }
      }
      result = await previewStop(directory, options.services ? { ...control, expectedLaunch: live, authorizeStop: readyToStop } : control);
      updateTask(root, task.id, current => { const selected = selectTaskApp(current, app.id); if (selected.preview) selected.preview.state = result.state; return current; });
    }
    if (!options.services) return result;
    const current = loadTask(root, id);
    const service_lifecycle = await Promise.all(services.map(async service => {
      const canStop = () => readyToStop() && previewOwnerAbsent(directory, app.name, task.id, app.id);
      if (!canStop()) return { id: service.id, apps: service.apps, state: 'blocked', reason: 'Task activity or preview ownership changed.' };
      // Both the task state and the service's own consumers must still permit shutdown.
      return inspectPreviewService(current, service, { stop: true, canStop, expected: registrations.get(service.id) });
    }));
    const preview_state = result.state;
    const stopped = service_lifecycle.every(service => service.state === 'stopped');
    return { ...result, preview_state, state: !stopped ? 'blocked' : preview_state === 'stopped' ? 'stopped' : 'service-stopped', service_lifecycle,
      text: [`Preview ${app.id} · ${preview_state}`, ...service_lifecycle.map(service => `Service ${service.id} · ${service.state}${service.reason ? ' · ' + service.reason : ''}`)].join('\n') };
  }
  const checkSource = async ready => {
    if (app.source_adapter !== 'vite') return;
    const source = await liveSource(ready, `${app.route.replace(/\/$/, '')}/__groundworks/identity`);
    if (source.format !== 'groundworks-served-source' || source.task !== task.id || source.app !== app.id || source.launch !== ready.source_launch) throw new Error('App identity does not match the owned task launch; no browser handoff is ready.');
  };
  const launch = options.write ? randomUUID() : null;
  if (launch) updateTask(root, task.id, current => {
    if (current.retired_at || current.parked) throw new Error('This task checkout is no longer available for a preview.');
    assertTaskWorktree(current);
    const selected = selectTaskApp(current, app.id);
    if (selected.preview_starting) throw new Error('This preview has a recorded launch in progress. Inspect its owning process before retrying.');
    selected.preview_starting = { launch, pid: process.pid, at: new Date().toISOString() };
  });
  const clearStartup = selected => {
    if (selected.preview_starting?.launch === launch) delete selected.preview_starting;
  };
  return previewStart(directory, { ...flags, write: options.write, 'timeout-ms': options['timeout-ms'] }, async ready => {
    if (ready.task_id !== task.id || ready.app_id !== app.id) throw new Error('Existing preview belongs to another task; inspect it before reuse.');
    await checkSource(ready);
    updateTask(root, task.id, current => {
      const selected = selectTaskApp(current, app.id);
      selected.preview = { ...previewSnapshot(ready), ...detached };
      clearStartup(selected);
    });
    emit(ready);
  }).then(async result => {
    if (result.reused) {
      if (result.task_id !== task.id || result.app_id !== app.id) throw new Error('Existing preview has no matching task identity; stop its original session before task launch.');
      await checkSource(result);
      updateTask(root, task.id, current => { const selected = selectTaskApp(current, app.id); selected.preview = { ...previewSnapshot(result), ...keepDetached(selected.preview, result) }; return current; });
    }
    if (result.state === 'stopped') updateTask(root, task.id, current => { const selected = selectTaskApp(current, app.id); if (selected.preview) selected.preview.state = 'stopped'; return current; });
    return result;
  }).finally(() => {
    if (options.write && selectTaskApp(loadTask(root, task.id), app.id).preview_starting?.launch === launch) {
      updateTask(root, task.id, current => clearStartup(selectTaskApp(current, app.id)));
    }
  });
}
export function compactTask(task) {
  return Object.fromEntries(['id', 'title', 'state', 'branch', 'worktree', 'base_revision', 'intent', 'next_action', 'pr', 'writer', 'parked'].filter(key => task[key] !== undefined).map(key => [key, key === 'pr' ? { url: task.pr.url, head: task.pr.head } : task[key]]));
}
function contextText(context) {
  if (!context) return '';
  return ['Context: ' + (context.complete ? 'complete' : 'incomplete') + ` · check scope: ${context.check_scope}`,
    ...context.contents.map(item => `\n${item.path}\n${item.content}`),
    ...context.omissions.map(item => `Omitted: ${item.path} (${item.reason})`),
    ...context.findings.map(item => `Context finding: ${item.message}`)].join('\n');
}
function compactContext(context) {
  return { ...context, summary_only: true,
    contracts: context.contracts.map(({ id, defined_in }) => ({ id, defined_in })),
    checks: context.checks.map(({ id, defined_in }) => ({ id, defined_in })),
    detail: 'Resume without --brief for full register definitions. Read named source omissions before relying on incomplete context.' };
}
function jsonPacket(packet) { const { text, ...data } = packet; return data; }
const packetText = (task, context) => [taskText(task), contextText(context)].filter(Boolean).join('\n');
function handoverFacts(task, previews) {
  const backendApps = task.apps.filter(app => serviceBindings(task.worktree, app, task.id).length);
  const findings = backendApps.filter(app => previews.find(preview => preview.app === app.id)?.state !== 'verified')
    .map(app => ({ level: 'fail', message: 'App/backend handover is not ready for ' + app.id }));
  const handover = { ready: previews.length > 0 && previews.every(preview => preview.state === 'verified'),
    urls: previews.filter(preview => preview.state === 'verified').map(preview => {
      const url = new URL(task.apps.find(app => app.id === preview.app).route, preview.url);
      if (url.origin !== new URL(preview.url).origin) throw new Error('Handover route leaves the owned preview origin.');
      return { app: preview.app, url: url.href, origin: previewOrigin(task.worktree, task.id) };
    }) };
  return { handover, findings };
}
export async function startTask(root, id, options = {}, emit = () => {}) {
  const maxBytes = Number(options['max-bytes'] ?? 8192);
  if (!Number.isInteger(maxBytes) || maxBytes < 0) throw new Error('max-bytes must be a nonnegative integer');
  if (options.write && (typeof options.owner !== 'string' || !/^[\w:@.-]{1,120}$/.test(options.owner))) throw new Error('Use a stable host-session --owner before starting work.');
  const plan = prepareTask(root, id, { ...options, write: false, deferOwnership: Boolean(options.write) });
  if (options.detach && options['no-preview']) throw new Error('--detach starts a preview; drop --no-preview or --detach.');
  const wantsPreview = !options['no-preview'] && (options.app !== undefined || options.preview === true || options.detach === true);
  const defer = Boolean(options['no-install']) || (!wantsPreview && localSetting(root, 'deferInstall') === 'true');
  if (defer && wantsPreview) throw new Error('--no-install defers setup. Omit the preview request or select --no-preview.');
  const app = !wantsPreview || !plan.task.apps.length ? null : selectTaskApp(plan.task, options.app);
  if (plan.app_selection_needed && wantsPreview) throw new Error(`Select one affected app with --app: ${plan.available_apps.map(item => item.path).join(', ')}. Omit preview selection for non-visual preparation.`);
  if (!options.write) return { state: 'plan', task: compactTask(plan.task), app: app?.id ?? null, reused: plan.reused, steps: ['prepare', 'claim', ...(defer ? [] : ['setup']), 'context', ...(app ? [options.detach ? 'detached-preview' : 'preview'] : [])] };
  const automatic = !plan.reused && !options.checkout && plan.task.main === fs.realpathSync(root) &&
    localSetting(root, 'autoCleanup') === 'true';
  const cleanup = automatic ? await retireIdleTasks(root, plan.task.id, options.execute) : [];
  const prepared = prepareTask(root, id ?? plan.task.id, { ...options, write: true });
  if (prepared.state === 'partial') return { ...prepared, task: compactTask(prepared.task), cleanup };
  claimTask(root, prepared.task.id, options.owner);
  if (!defer) await setupTask(root, prepared.task.id, { write: true, owner: options.owner, ...(options.run ? { run: options.run } : {}) });
  const packet = await taskStatus(root, prepared.task.id, { resume: true, brief: true, maxBytes });
  if (defer) {
    packet.setup_deferred = true;
    packet.text += '\nSetup deferred. Run change setup --task ' + prepared.task.id + ' --owner ' + options.owner + ' --write before using dependencies.';
  }
  const summary = cleanup.map(item => `\nCleanup: ${item.id} · ${item.state}`).join('');
  if (cleanup.length) {
    packet.cleanup = cleanup;
    packet.text += summary;
  }
  if (!app) return { state: 'prepared', reused: prepared.reused, ...packet };
  if (packet.previews.some(item => item.app === app.id && item.state === 'disabled')) return { ...packet, state: 'prepared', reused: prepared.reused };
  const currentPacket = preview => {
    const task = loadTask(root, prepared.task.id);
    const previews = packet.previews.map(item => item.app === app.id ? { app: app.id, ...previewSnapshot(preview) } : item);
    return { ...packet, task: compactTask(task), text: packetText(task, packet.context) + summary,
      previews, ...handoverFacts(task, previews) };
  };
  const preview = await taskPreview(root, prepared.task.id, { write: true, app: app.id, detach: options.detach, 'timeout-ms': options['timeout-ms'] }, ready => emit({ ...currentPacket(ready), ...ready }));
  const { text: previewText, ...previewData } = preview;
  const result = { ...currentPacket(previewData), state: preview.state, reused: preview.reused ?? prepared.reused, preview: previewData };
  if (previewText) result.text += `\n${previewText}`;
  return result;
}
export async function taskStatus(root, id, { services = false, resume = false, brief = false, maxBytes = 65536 } = {}) {
  const task = loadTask(root, id);
  if (task.retired_at || task.parked) return { task, readiness: null, previews: [], text: taskText(task) };
  if (services) {
    assertTaskWorktree(task);
    const bindings = previewLifecycleBindings(developmentProfile(task.worktree));
    const facts = await Promise.all(bindings.map(service => inspectPreviewService(task, service)));
    return { task: brief ? compactTask(task) : task, service_lifecycle: facts,
      text: [taskText(task), ...facts.map(service => `Service ${service.id} · ${service.state}${service.reason ? ' · ' + service.reason : ''}`)].join('\n') };
  }
  const readiness = taskReadiness(task), previews = [];
  for (const app of task.apps) {
    try {
      const directory = appDirectory(task, app);
      previews.push(portlessExcluded(directory, task.worktree)
        ? { app: app.id, state: 'disabled', problems: ['Portless is explicitly excluded. Preserve and verify the alternative preview mapping.'] }
        : { app: app.id, ...await previewStatus(directory, appOptions(task, app)) });
    }
    catch (error) { previews.push({ app: app.id, state: 'unavailable', problems: [error.message] }); }
  }
  let context;
  if (resume) {
    const { contextResult } = await import('./workflow-cli.mjs');
    context = await contextResult(task.worktree, { 'max-bytes': maxBytes, ...(!task.intent.features.length && !task.intent.resume ? { 'changed-from': task.base_revision } : {}), ...(task.intent.features.length ? { feature: task.intent.features } : {}), ...(task.intent.resume ? { resume: task.intent.resume } : {}) });
    if (brief) context = compactContext(context);
  }
  const display = { ...task, apps: task.apps.map(app => ({ ...app, preview: previews.find(item => item.app === app.id)?.state === 'verified' ? previews.find(item => item.app === app.id) : null })) };
  return { task: brief ? compactTask(task) : task, readiness: brief ? { restoration_needed: readiness.restoration_needed, problems: readiness.problems } : readiness,
    ...handoverFacts(task, previews),
    previews: brief ? previews.map(item => Object.fromEntries(['app', 'state', 'url', 'task_id', 'app_id', 'problems'].filter(key => item[key] !== undefined).map(key => [key, item[key]]))) : previews,
    ...(context ? { context } : {}), text: [packetText(display, context), ...previews.filter(item => item.state === 'disabled').map(item => `${item.app}: ${item.problems.join(' ')}`)].join('\n'), meaning: 'Task and resource facts only; producer declarations, independent review and human acceptance remain separate.' };
}
function liveSource(preview, path) {
  const url = new URL(preview.url), tls = url.protocol === 'https:';
  const ca = tls ? fs.readFileSync(join(preview.proxy_state, 'ca.pem')) : undefined;
  return new Promise((done, reject) => {
    const req = (tls ? https : http).get({ host: '127.0.0.1', port: Number(url.port || (tls ? 443 : 80)), servername: url.hostname, headers: { Host: url.hostname }, path, ca, timeout: 3000 }, res => {
      let body = ''; res.on('data', chunk => { body += chunk; if (body.length > 1024 * 1024) req.destroy(new Error('Source identity response is too large.')); });
      res.on('end', () => { try { if (res.statusCode !== 200 || res.headers['x-portless'] !== '1') throw new Error('No live source identity through the owned route.'); done(JSON.parse(body)); } catch (error) { reject(error); } });
    });
    req.on('error', reject); req.on('timeout', () => req.destroy(new Error('Source identity timed out.')));
  });
}
export async function bindTaskBrowser(root, id, options = {}) {
  const task = loadTask(root, id); assertTaskWorktree(task);
  const app = selectTaskApp(task, options.app), preview = await previewStatus(appDirectory(task, app), appOptions(task, app));
  if (preview.state !== 'verified' || preview.task_id !== task.id || preview.app_id !== app.id) throw new Error('No verified preview for this task app.');
  const url = options.url ?? app.preview?.url;
  if (new URL(url).origin !== new URL(preview.url).origin) throw new Error('Browser URL does not match the task preview.');
  if (!options.browser || !options.tab || !/^[\w:@.-]{1,120}$/.test(options.browser) || typeof options.tab !== 'string' || options.tab.length > 200) throw new Error('Supply the observed --browser, --tab and --url from the browser host.');
  let source = { state: 'unverified', problems: ['No application-executed browser proof supplied.'] };
  if (options['proof-file']) {
    const proof = JSON.parse(fs.readFileSync(confinedPath(task.worktree, options['proof-file'], { mustExist: true }), 'utf8'));
    if (new URL(proof.url).href !== new URL(url).href) throw new Error('Browser proof and observed URL differ.');
    const served = await liveSource(preview, `${app.route.replace(/\/$/, '')}/__groundworks/identity`);
    source = validateBrowserSource(preview, { ...proof, served });
    if (source.state !== 'verified') throw new Error(source.problems.join(' '));
  }
  const browser = { browser: options.browser, tab: options.tab, url, observed_at: new Date().toISOString(), source,
    meaning: 'Browser observation supplied by the host; CLI route/source checks do not authenticate the caller.' };
  if (options.write) updateTask(root, task.id, current => { selectTaskApp(current, app.id).browser = browser; return current; });
  return { state: options.write ? 'recorded' : 'plan', browser };
}
function githubRepository(task) {
  const origin = taskGit(task.worktree, 'remote', 'get-url', 'origin');
  const match = origin.match(/^(?:https:\/\/github\.com\/|git@github\.com:)([\w.-]+\/[\w.-]+?)(?:\.git)?$/);
  if (!match) throw new Error('Task PR publication currently needs a GitHub origin remote.');
  return match[1];
}
// A reviewed body may live anywhere the person chose, including outside the
// repository; it is only read. Relative paths keep resolving in the worktree.
function reviewedBodyFile(task, file) {
  const path = isAbsolute(file) ? resolve(file) : confinedPath(task.worktree, file, { mustExist: true });
  let stat;
  try { stat = fs.statSync(path); } catch { throw new Error(`--body-file does not exist: ${file}`); }
  if (!stat.isFile()) throw new Error(`--body-file must be a regular file: ${file}`);
  const inside = relative(fs.realpathSync(task.worktree), fs.realpathSync(path));
  return { path, relative: inside && !inside.startsWith('..') && !isAbsolute(inside) ? inside.split(sep).join('/') : null };
}
function taskPullRequestBase(task, explicitBase) {
  const recorded = taskBaseRef(task.worktree, task.base_ref).replace(/^origin\//, '');
  const pinned = /^[a-f0-9]{4,64}$/i.test(recorded) && task.base_revision.startsWith(recorded.toLowerCase());
  if (!pinned) {
    if (explicitBase !== undefined && explicitBase !== recorded) throw new Error('The task already records its named PR base.');
    return { base: recorded, pinned };
  }
  const isBranch = (name, prefix) => spawnSync('git', ['show-ref', '--verify', '--quiet', prefix + name], { cwd: task.worktree }).status === 0;
  const remote = 'refs/remotes/origin/', local = 'refs/heads/';
  if (task.pr && explicitBase !== undefined && explicitBase !== task.pr.base) throw new Error('The task already has a pull request with a recorded base.');
  const named = task.pr?.base ?? explicitBase;
  if (named !== undefined) {
    if (typeof named !== 'string' || named === 'HEAD' || named === task.branch || (!isBranch(named, remote) && !isBranch(named, local))) {
      throw new Error('Select a known target branch with --base <branch>.');
    }
    return { base: named, pinned };
  }
  const atStart = prefix => taskGit(task.worktree, 'for-each-ref', '--format=%(refname)', '--points-at', task.base_revision, prefix)
    .split('\n').filter(Boolean).map(ref => ref.slice(prefix.length))
    .filter(name => name !== 'HEAD' && name !== task.branch);
  const tracked = atStart(remote);
  const candidates = tracked.length ? tracked : atStart(local);
  if (candidates.length !== 1) throw new Error(`The pinned start has ${candidates.length ? 'multiple target branches (' + candidates.join(', ') + ')' : 'no known target branch'}. Select one with --base <branch> before pushing.`);
  return { base: candidates[0], pinned };
}
export function taskPullRequest(root, id, options = {}, execute = run) {
  const task = loadTask(root, id); assertTaskWorktree(task);
  const kinds = ['feat', 'fix', 'chore', 'docs', 'refactor', 'test'];
  const kind = options.type ?? 'feat';
  if (!kinds.includes(kind)) throw new Error('Choose a conventional PR type.');
  // An explicit title is used as written when it already names its type.
  const subject = typeof options.title === 'string' ? options.title.trim() : '';
  if (options.title !== undefined && (!subject || /[\r\n]/.test(subject))) throw new Error('--title needs one non-empty line.');
  const typed = new RegExp(`^(?:${kinds.join('|')})(?:\\([^)]+\\))?!?: \\S`).test(subject);
  if (typed && options.type && !new RegExp(`^${options.type}[(!:]`).test(subject)) throw new Error('--type disagrees with the type named in --title.');
  const title = typed ? subject : `${kind}: ${subject || task.title}`;
  const validation = [].concat(options.validation ?? []);
  const bodyFile = options['body-file'] ? reviewedBodyFile(task, options['body-file']) : null;
  const body = bodyFile ? fs.readFileSync(bodyFile.path, 'utf8') :
    [`${task.title}.`, '', `Task: \`${task.id}\`.`, ...(task.intent.features.length ? ['', `Specifications: ${task.intent.features.join(', ')}.`] : []), '',
      'Validation:', '', ...(validation.length ? validation.map(item => `- ${item}`) : ['- Validation has not been supplied.']), '',
      'Local validation does not establish remote CI, independent review, human acceptance or deployment.'].join('\n');
  const head = taskGit(task.worktree, 'rev-parse', 'HEAD'), { base, pinned } = taskPullRequestBase(task, options.base);
  // The fallback for a legacy HEAD record is a guess; refuse it before any push unless that branch exists.
  if (task.base_ref === 'HEAD' && !['refs/heads/', 'refs/remotes/origin/'].some(prefix => spawnSync('git', ['show-ref', '--verify', '--quiet', prefix + base], { cwd: task.worktree }).status === 0))
    throw new Error(`This task recorded HEAD as its base and no project base branch "${base}" exists. Declare "base" in groundworks/development.json.`);
  if (!options.write) return { state: 'plan', title, body, head, base, branch: task.branch };
  // The reviewed body is publication input, not task work: an untracked body
  // inside the worktree does not count as uncommitted change.
  const pending = taskGit(task.worktree, 'status', '--porcelain', '--untracked-files=all').split('\n').filter(line => line && !(bodyFile?.relative && line === `?? ${bodyFile.relative}`));
  if (pending.length) throw new Error('Commit all task changes before PR publication.');
  if (!validation.length && !options['body-file']) throw new Error('Supply actual validation or a reviewed --body-file.');
  if (head === task.base_revision) throw new Error('The task has no committed change.');
  const repository = githubRepository(task);
  if (pinned) {
    try { execute(task.worktree, 'git', ['ls-remote', '--exit-code', 'origin', `refs/heads/${base}`]); }
    catch (error) { throw new Error(`Could not verify target branch "${base}" on origin before pushing: ${error.message}`); }
  }
  // Publication is the declaration of readiness; a separate state command only invited a forgotten step.
  if (!['review-ready', 'completed'].includes(task.state)) {
    try { transitionTask(root, task.id, 'review-ready', { owner: options.owner }); }
    catch (error) { throw new Error(`${error.message} Publishing marks the task review-ready; pass --owner <session> for a task you claimed.`); }
  }
  execute(task.worktree, 'git', ['push', 'origin', `HEAD:refs/heads/${task.branch}`]);
  updateTask(root, task.id, current => { current.pushed_head = head; return current; });
  const prs = JSON.parse(execute(task.worktree, 'gh', ['pr', 'list', '--repo', repository, '--head', task.branch, '--base', base, '--state', 'open', '--json', 'url,headRefOid,headRefName,baseRefName']));
  if (prs.length > 1) throw new Error('Multiple matching PRs need inspection.');
  let url = prs[0]?.url;
  if (prs[0] && prs[0].headRefOid !== head) throw new Error('Remote PR head does not match the pushed candidate; retry after observing its update.');
  if (!url) {
    const file = confinedPath(task.repository, `groundworks/tasks/${task.id}.pr-body.md`);
    fs.writeFileSync(file, body, { mode: 0o600 });
    url = execute(task.worktree, 'gh', ['pr', 'create', '--repo', repository, '--base', base, '--head', task.branch, '--title', title, '--body-file', file]);
  }
  if (!/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+$/.test(url)) throw new Error('PR creation returned no matching GitHub URL.');
  const result = { url, head, base, title, validation, repository };
  updateTask(root, task.id, current => { current.pr = result; return current; });
  return { state: 'published', reused: Boolean(prs.length), pr: result };
}
export function observeTaskIntegration(task, execute = run, { refresh = true, retained } = {}) {
  const cwd = task.parked ? retained : task.worktree;
  if (task.parked) {
    if (!retained || !task.pr || fs.existsSync(task.worktree)) throw new Error('Parked checkout state changed; inspect it before reconciling.');
  } else assertTaskWorktree(task);
  const tip = task.parked?.head ?? taskGit(cwd, 'rev-parse', 'HEAD');
  if (task.pr) {
    const pr = JSON.parse(execute(cwd, 'gh', ['pr', 'view', task.pr.url, '--repo', task.pr.repository, '--json', 'state,mergedAt,mergeCommit,headRefOid,baseRefName']));
    if (pr.state !== 'MERGED' || !pr.mergedAt || pr.baseRefName !== task.pr.base || !/^[a-f0-9]{40}$/.test(pr.headRefOid ?? '')) return { integrated: false, reason: 'The exact task PR is not confirmed merged.' };
    // Another session may have pushed further commits before the merge. What must
    // hold is that everything in this worktree is contained in the merged head.
    if (pr.headRefOid !== tip) {
      const number = task.pr.url.split('/').pop();
      if (refresh) {
        try { execute(cwd, 'git', ['fetch', '--no-tags', 'origin', `pull/${number}/head`]); } catch { /* an unavailable head keeps the task */ }
      }
      if (spawnSync('git', ['merge-base', '--is-ancestor', tip, pr.headRefOid], { cwd }).status !== 0) return { integrated: false, reason: 'This worktree holds commits that are not in the merged PR head.' };
    }
    const commit = pr.mergeCommit?.oid;
    if (!/^[a-f0-9]{40}$/.test(commit ?? '')) return { integrated: false, reason: 'No integration commit was observed.' };
    if (refresh) execute(cwd, 'git', ['fetch', '--no-tags', 'origin', task.pr.base]);
    if (spawnSync('git', ['merge-base', '--is-ancestor', commit, `origin/${task.pr.base}`], { cwd }).status !== 0) return { integrated: false, reason: 'The integration commit is not in the current target branch.' };
    return { integrated: true, commit, head: tip, target: `origin/${task.pr.base}` };
  }
  // A legacy HEAD base would compare the task tip with itself and always pass.
  const target = taskBaseRef(task.worktree, task.base_ref);
  if (refresh && target.startsWith('origin/')) execute(cwd, 'git', ['fetch', '--no-tags', 'origin', target.slice(7)]);
  const included = spawnSync('git', ['merge-base', '--is-ancestor', tip, target], { cwd }).status === 0;
  return { integrated: included, head: tip, target, reason: included ? 'Task tip is included in the target branch.' : 'Task tip is not integrated.' };
}
function cleanupBlockers(task, afterMerge = false, outputPaths = []) {
  assertTaskWorktree(task);
  const blockers = [];
  if (task.writer && Date.parse(task.writer.expires_at) > Date.now()) blockers.push('An active task writer remains. Pause or complete its work first.');
  if (task.setup_running) blockers.push('Setup is active or interrupted; inspect its recorded operation.');
  for (const app of task.apps) if (app.preview_starting) blockers.push(`Preview ${app.id} has a recorded launch in progress.`);
  if (task.state === 'active' || task.state === 'preparing') blockers.push('Active work stays.');
  if (afterMerge) {
    for (const app of task.apps) {
      const lock = confinedPath(appDirectory(task, app), `.groundworks/evidence/previews/${app.name}.lock`, { allowDirectory: true });
      if (fs.existsSync(lock) || (app.preview && app.preview.state !== 'stopped')) {
        blockers.push(`Preview ${app.id} may still be active. Confirm it has stopped before post-merge cleanup.`);
      }
    }
  }
  if (taskGit(task.worktree, 'status', '--porcelain', '--untracked-files=all')) blockers.push('Staged, unstaged or untracked work remains.');
  const ignored = taskGit(task.worktree, 'ls-files', '--others', '--ignored', '--exclude-standard', '-z').split('\0').filter(Boolean);
  const unknown = ignored.filter(file => {
    if (file.startsWith('node_modules/')) return false;
    if (outputPaths.some(path => file.startsWith(path + '/'))) return false;
    // `skills generate` records an installation baseline. One that still describes
    // the worktree's current files can be regenerated from them and holds nothing unique.
    if (file === '.groundworks/installation.json') {
      try {
        const entries = Object.entries(JSON.parse(fs.readFileSync(confinedPath(task.worktree, file, { mustExist: true }), 'utf8')).files);
        if (entries.length && entries.every(([path, entry]) => entry.hash === taskHash(fs.readFileSync(confinedPath(task.worktree, path, { mustExist: true }))))) return false;
      } catch { /* an unreadable or diverging baseline stays unknown */ }
    }
    const copied = task.copied_files?.find(item => item.path === file);
    if (copied) {
      try { if (copied.hash === taskHash(fs.readFileSync(confinedPath(task.worktree, file, { mustExist: true }))) && copied.hash === taskHash(fs.readFileSync(confinedPath(task.main, copied.source, { mustExist: true })))) return false; } catch { /* no recoverable original */ }
    }
    for (const app of task.apps) {
      const path = `${app.path === '.' ? '' : app.path + '/'}.groundworks/evidence/previews/${app.name}.json`;
      if (file !== path) continue;
      try {
        const record = JSON.parse(fs.readFileSync(confinedPath(task.worktree, file, { mustExist: true }), 'utf8'));
        if (record.format === 'groundworks-preview' && record.task_id === task.id && record.app_id === app.id && record.root === appDirectory(task, app) && record.script === app.script) return false;
      } catch { /* unknown ignored data stays */ }
    }
    return true;
  });
  if (unknown.length) blockers.push(`Unique or unknown ignored files remain: ${unknown.slice(0, 10).join(', ')}${unknown.length > 10 ? ' …' : ''}`);
  return { blockers, ignored: { reproducible: ignored.length - unknown.length, unknown } };
}
function cleanupOutputs(root, task) {
  const profile = developmentProfile(root);
  const configured = profile.cleanup_outputs ?? [];
  if (!Array.isArray(configured)) throw new Error('cleanup_outputs must list specific project-relative directories.');
  for (const path of configured) {
    if (typeof path !== 'string' || path.split('/').some(part => part.startsWith('.'))) throw new Error('Choose a specific non-hidden cleanup output directory.');
    confinedPath(task.worktree, path, { allowDirectory: true });
  }
  // Accept only exact dependency directories declared by the retained project.
  // A task cannot widen its own removal policy by editing its lock or profile.
  const scopes = new Set((profile.install_groups ?? []).map(group => group.path));
  const lock = confinedPath(root, 'package-lock.json');
  if (fs.existsSync(lock)) {
    const packages = JSON.parse(fs.readFileSync(lock, 'utf8')).packages ?? {};
    for (const key of Object.keys(packages)) {
      const index = key.indexOf('/node_modules/');
      if (index < 1 || key.startsWith('node_modules/')) continue;
      const path = key.slice(0, index);
      if (Object.hasOwn(packages, path)) scopes.add(path);
    }
  }
  const outputs = [...configured];
  for (const path of scopes) {
    if (typeof path !== 'string' || path.split('/').some(part => part.startsWith('.') || part === 'node_modules')) continue;
    if (!fs.existsSync(confinedPath(root, path + '/package.json')) || !fs.existsSync(confinedPath(task.worktree, path + '/package.json'))) continue;
    confinedPath(task.worktree, path + '/node_modules', { allowDirectory: true });
    outputs.push(path + '/node_modules');
  }
  return outputs;
}
function observeOpenTask(task, execute = run) {
  const head = taskGit(task.worktree, 'rev-parse', 'HEAD');
  const pr = JSON.parse(execute(task.worktree, 'gh', ['pr', 'view', task.pr.url, '--repo', task.pr.repository, '--json', 'state,headRefOid,headRefName,isCrossRepository']));
  if (pr.state !== 'OPEN' || pr.isCrossRepository !== false || pr.headRefName !== task.branch || pr.headRefOid !== head || remoteTaskHead(task.worktree, task.branch, execute) !== head) {
    throw new Error('An open PR and its origin branch must both name the exact local task head.');
  }
  return { head, branch: task.branch, pr: task.pr.url };
}
function reconcileParked(root, task, options) {
  let integration;
  try { integration = observeTaskIntegration(task, options.execute, { refresh: Boolean(options.write), retained: root }); }
  catch {
    return { state: 'blocked', blockers: ['Unable to verify this parked task. Retain its record and retry when the remote is available.'], task };
  }
  if (!integration.integrated) return { state: 'parked', reused: true, task, blockers: [integration.reason] };
  if (!options.write) return { state: 'plan', integration, task };
  const result = updateTask(root, task.id, current => {
    if (current.retired_at) return current;
    if (current.parked?.head !== integration.head || current.pr?.url !== task.pr.url || fs.existsSync(current.worktree) ||
        spawnSync('git', ['merge-base', '--is-ancestor', integration.commit, integration.target], { cwd: root }).status !== 0) {
      throw new Error('Parked task or integration changed; inspect the retained branch and reconcile again.');
    }
    delete current.parked;
    current.integration = integration;
    current.retired_at = new Date().toISOString();
    current.state = 'integrated';
    current.writer = null;
  });
  return { state: 'retired', task: result };
}
export async function cleanupTask(root, id, options = {}) {
  let task = loadTask(root, id);
  const observed = options.observedMerge;
  if (observed) {
    if (task.updated_at !== options.expectedUpdate || task.pr && task.pr.url !== observed.url) throw Error('Task changed after inspection.');
    task = { ...task, pr: observed };
  }
  if (options.idleBefore && !idleCandidate(task, options.idleBefore)) throw new Error('Task is no longer idle.');
  if (task.retired_at) return { state: 'retired', reused: true, task };
  if (task.parked) return options['after-merge'] ? reconcileParked(root, task, options) : { state: 'parked', reused: true, task };
  const park = Boolean(options.park);
  const afterMerge = Boolean(options['after-merge']);
  const outputs = cleanupOutputs(taskRepository(root).main, task);
  const { blockers, ignored } = cleanupBlockers(task, afterMerge || park, outputs);
  const next = 'Explicit cleanup checks confirmed integration before retiring only this task worktree.';
  if ((afterMerge || park) && !task.pr) blockers.push('This operation needs a recorded pull request.');
  if (park && task.writer) blockers.push('Release the task writer before parking.');
  if (blockers.length || (!options.write && !afterMerge && !park)) return { state: blockers.length ? 'blocked' : 'plan', blockers, ignored, task, next };
  if (options.write && fs.realpathSync(root) === task.worktree) throw new Error('Run cleanup from the main checkout or another retained directory.');
  let integration;
  try { integration = park ? observeOpenTask(task, options.execute) : observeTaskIntegration(task, options.execute, { refresh: Boolean(options.write) }); }
  catch (error) {
    if (park) return { state: 'blocked', blockers: ['Unable to verify an open PR and its exact origin head. Keep this checkout until both can be confirmed.'], task };
    if (!afterMerge) throw error;
    return { state: 'blocked', blockers: ['Unable to verify the merged PR or current target. Retain the checkout and retry when the remote is available.'], task };
  }
  if (observed && integration.head !== observed.head) return { state: 'blocked', blockers: ['PR head changed.'], task };
  if (!park && !integration.integrated) return { state: 'blocked', blockers: [integration.reason], ignored, task };
  if (!options.write) return { state: 'plan', blockers, ignored, task, ...(park ? { parking: integration } : { integration }), next, text: `${taskText(task)}\n${park ? 'Eligible to park at ' + integration.head : 'Eligible for post-merge cleanup against ' + integration.target}. Use --write to verify again and retire the checkout.` };
  for (const app of afterMerge || park ? [] : task.apps) {
    const status = await previewStatus(appDirectory(task, app), appOptions(task, app)).catch(() => null);
    if (status?.state === 'verified') {
      if (status.task_id !== task.id || status.app_id !== app.id) throw new Error('Preview is owned by another task.');
      await previewStop(appDirectory(task, app), appOptions(task, app));
      for (let attempt = 0; attempt < 50; attempt++) {
        const now = await previewStatus(appDirectory(task, app), appOptions(task, app)).catch(() => null);
        if (!now || now.state !== 'verified') break;
        await new Promise(done => setTimeout(done, 100));
        if (attempt === 49) throw new Error('Owned preview did not stop; retain the worktree.');
      }
    } else if (app.preview?.state === 'verified' || app.preview?.state === 'stopping') throw new Error('Saved preview has no verified live owner. Inspect stopped or orphaned state before cleanup.');
  }
  let alreadyRetired = false;
  const result = updateTask(root, task.id, current => {
    if (current.retired_at || current.parked) { alreadyRetired = true; return current; }
    if (observed) {
      if (current.updated_at !== options.expectedUpdate || current.pr && current.pr.url !== observed.url) throw Error('Task changed under lock.');
      current.pr = { ...current.pr, ...observed };
    }
    if (options.idleBefore && (!idleCandidate(current, options.idleBefore) || current.worktree !== task.worktree ||
        current.branch !== task.branch)) throw new Error('Task changed during automatic cleanup.');
    if (options.idleBefore) {
      const dir = taskGit(current.worktree, 'rev-parse', '--absolute-git-dir');
      const operations = ['config.worktree', 'info/sparse-checkout', 'locked', 'MERGE_HEAD', 'rebase-merge', 'rebase-apply', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'BISECT_LOG', 'index.lock', 'sequencer'];
      if (operations.some(name => fs.existsSync(join(dir, name))) ||
          taskGit(current.worktree, 'ls-files', '-v', '--stage', '-z').split('\0').some(file => file && !/^H (?:100644|100755|120000) [a-f0-9]{40} 0\t/.test(file))) {
        throw new Error('Git operation, lock or hidden index entries prevent automatic cleanup.');
      }
    }
    const { blockers: latest } = cleanupBlockers(current, afterMerge || park, cleanupOutputs(taskRepository(root).main, current));
    if (park && current.writer) latest.push('Release the task writer before parking.');
    if (latest.length) throw new Error(latest.join(' '));
    if (taskGit(current.worktree, 'rev-parse', 'HEAD') !== integration.head) throw new Error('Task changed before removal; retain its environment.');
    if (afterMerge && (current.pr?.url !== task.pr.url || current.pr?.base !== task.pr.base || current.pr?.repository !== task.pr.repository ||
      spawnSync('git', ['merge-base', '--is-ancestor', integration.commit, integration.target], { cwd: current.worktree }).status !== 0)) {
      throw new Error('Integration changed before removal; retain this checkout and verify again.');
    }
    if (park) {
      if (current.pr?.url !== task.pr.url || current.pr?.repository !== task.pr.repository || observeOpenTask(current, options.execute).head !== integration.head) {
        throw new Error('The PR or branch changed before parking. Keep this checkout and verify again.');
      }
      taskGit(root, 'worktree', 'remove', current.worktree);
      current.parked = { head: integration.head, branch: integration.branch, pr: integration.pr, at: new Date().toISOString() };
      current.state = 'paused';
      current.next_action = 'Start this task to restore its published checkout.';
      return current;
    }
    if (observed) {
      const admin = taskGit(current.worktree, 'rev-parse', '--absolute-git-dir');
      const confirmed = inspectMerge(root, current, options.execute ?? run);
      if (confirmed.head !== observed.head || confirmed.url !== observed.url || localSetting(root, 'autoCleanup') !== 'true' ||
          options.busy(current.worktree, admin)) throw Error('Activity or changed merge evidence prevents retirement.');
      const ref = 'refs/retention/groundworks/' + integration.head;
      if (!taskGit(root, 'for-each-ref', '--format=%(objectname)', ref)) taskGit(root, 'update-ref', ref, integration.head, '0'.repeat(40));
      if (taskGit(root, 'rev-parse', ref) !== integration.head || taskGit(current.worktree, 'rev-parse', 'HEAD') !== integration.head ||
          cleanupBlockers(current, true, outputs).blockers.length ||
          spawnSync('git', ['merge-base', '--is-ancestor', integration.commit, integration.target], { cwd: current.worktree }).status !== 0 ||
          fs.existsSync(join(admin, 'locked'))) throw Error('Checkout changed during retirement.');
      integration.recovery = ref;
    }
    taskGit(root, 'worktree', 'remove', current.worktree);
    current.state = 'integrated'; current.integration = integration;
    current.retired_at = new Date().toISOString(); current.writer = null; return current;
  });
  return { state: result.parked ? 'parked' : 'retired', ...(alreadyRetired ? { reused: true } : {}), ignored, task: result, branch_retained: task.branch, meaning: 'Task worktree retired; its branch, result and other tasks remain. No global repository cleanup or release is claimed.' };
}
function idleCandidate(task, cutoff) {
  return task.pr && released(task, cutoff);
}

export async function maintainTasks(root, { execute = run, write = false, busy = processBusy, only, offset, batch = 24 } = {}) {
  const now = Date.now();
  const candidates = retentionPlan(root, { now, only, offset });
  const results = [];
  for (const task of candidates.slice(0, batch)) {
    const entry = { id: task.id, state: 'retained' };
    results.push(entry);
    try {
      const observedMerge = inspectMerge(root, task, execute);
      if (busy(task.worktree, taskGit(task.worktree, 'rev-parse', '--absolute-git-dir'))) {
        entry.state = 'busy';
        continue;
      }
      const result = await cleanupTask(root, task.id, { 'after-merge': true, write, execute, idleBefore: now,
        expectedUpdate: task.updated_at, observedMerge, busy });
      entry.state = result.state;
      entry.reason = result.blockers?.[0]?.split(':')[0];
      entry.pr = observedMerge.url;
    } catch (error) {
      entry.reason = error.code ? 'Inspection unavailable' : error.message.split('\n')[0].slice(0, 130);
    }
  }
  return { eligibleForInspection: candidates.length, results };
}

async function retireIdleTasks(root, id, execute) {
  if (localSetting(root, 'maxIdleWorktrees')) {
    if (!claimRetentionPass(root, id)) return [];
    return (await maintainTasks(root, { write: true, execute, offset: parseInt(taskHash(id).slice(0, 8), 16), batch: 3 })).results;
  }
  const cutoff = Date.now() - 86400000;
  const candidates = listTasks(root).filter(task => idleCandidate(task, cutoff) && fs.existsSync(task.worktree));
  if (!candidates.length) return [];
  // Vary the starting point so blocked or open PRs cannot monopolize the batch.
  const start = parseInt(taskHash(id).slice(0, 8), 16) % candidates.length;
  const results = [];
  for (let i = 0; i < Math.min(3, candidates.length); i++) {
    const task = candidates[(start + i) % candidates.length];
    try {
      const result = await cleanupTask(root, task.id, { 'after-merge': true, write: true, execute, idleBefore: cutoff });
      results.push({ id: task.id, state: result.state, blockers: result.blockers ?? [] });
    } catch (error) {
      results.push({ id: task.id, state: 'blocked', blockers: [error.message] });
    }
  }
  return results;
}

async function reconcileTasks(root, options) {
  const tasks = listTasks(root).filter(task => task.pr);
  const results = [];
  for (const task of tasks) {
    if (!task.retired_at && !task.parked && (task.writer || task.setup_running || ['active', 'preparing'].includes(task.state))) {
      results.push({ id: task.id, worktree: task.worktree, state: 'blocked', blockers: ['Task still has an active or unreleased operation.'] });
      continue;
    }
    try {
      const result = await cleanupTask(root, task.id, { ...options, 'after-merge': true });
      results.push({ id: task.id, worktree: task.worktree, state: result.state, head: result.integration?.head ?? result.task.integration?.head ?? result.task.parked?.head ?? task.pr.head, ignored: result.ignored, blockers: result.blockers ?? [] });
    } catch (error) {
      results.push({ id: task.id, worktree: task.worktree, state: 'blocked', blockers: [error.message] });
    }
  }
  return { state: options.write ? 'reconciled' : 'plan', results, text: results.map(entry => `${entry.id} · ${entry.state} · ${entry.worktree}${entry.blockers.length ? '\n' + entry.blockers.join('\n') : ''}`).join('\n') || 'No recorded pull requests to reconcile.' };
}
export async function commandTask(root, command, sub, id, options = {}) {
  if (id && options.task && id !== options.task) throw new Error('Positional identity and --task disagree.');
  const selected = options.task ?? id;
  let data;
  if (sub === 'start') data = await startTask(root, selected, options, value => console.log(options.json ? JSON.stringify({ schema_version: 1, command: 'change start', event: 'ready', ...jsonPacket(value) }) : value.text));
  else if (sub === 'prepare') data = prepareTask(root, selected, options);
  else if (sub === 'setup') data = await setupTask(root, selected, options);
  else if (sub === 'claim') data = options.write ? { task: claimTask(root, selected, options.owner) } : { state: 'plan', task: loadTask(root, selected), owner: options.owner };
  else if (sub === 'state') {
    const before = loadTask(root, selected);
    data = options.write ? { task: transitionTask(root, selected, options.to, options) } : { state: 'plan', to: options.to, task: before };
    if (options.write && options.to === 'completed' && localSetting(root, 'maxIdleWorktrees') && taskRepository(root).main === fs.realpathSync(root)) {
      data.retention = await maintainTasks(root, { only: data.task.id, write: true });
      data.task = loadTask(root, data.task.id);
    }
    if (data.task.optimization_prompted_at && data.task.optimization_prompted_at !== before.optimization_prompted_at) data.optimization = { advisory: true, prompt: optimizationPrompt, guidance: 'docs/groundworks/optimization.md' };
  }
  else if (sub === 'preview') data = await taskPreview(root, selected, options, value => console.log(options.json ? JSON.stringify({ schema_version: 1, command: 'change preview', event: 'ready', ...value }) : taskText(loadTask(root, selected))));
  else if (sub === 'browser') data = await bindTaskBrowser(root, selected, options);
  else if (sub === 'pull-request' || sub === 'pr') {
    const before = loadTask(root, selected);
    data = taskPullRequest(root, selected, options);
    const after = loadTask(root, selected);
    if (after.optimization_prompted_at && after.optimization_prompted_at !== before.optimization_prompted_at) data.optimization = { advisory: true, prompt: optimizationPrompt, guidance: 'docs/groundworks/optimization.md' };
  }
  else if (sub === 'cleanup') data = await cleanupTask(root, selected, options);
  else if (sub === 'park') data = await cleanupTask(root, selected, { ...options, park: true });
  else if (sub === 'reconcile') data = await reconcileTasks(root, options);
  else if (sub === 'list') {
    const tasks = listTasks(root), worktrees = worktreePressure(root);
    data = { tasks, worktrees, text: [worktrees?.warning, ...tasks.map(taskText)].filter(Boolean).join('\n\n') };
  }
  else throw new Error('Unknown task operation.');
  if (data.task && !data.text) data.text = [taskText(data.task), ...(data.blockers ?? [])].join('\n');
  if (data.optimization) data.text += `\n${data.optimization.prompt}`;
  return { code: ['blocked', 'unverified'].includes(data.state) ? 1 : 0, data };
}
