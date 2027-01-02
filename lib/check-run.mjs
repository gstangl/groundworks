import { isUtf8 } from 'node:buffer';
import { spawn, spawnSync } from 'node:child_process';
import { availableParallelism, freemem, homedir, totalmem } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { appendFileSync, existsSync, mkdirSync, readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { pendingCheck, untilChange } from './check-requests.mjs';
import { checkCoverage, observeAttempt } from './check-coverage.mjs';

const ownerScript = fileURLToPath(new URL('./check-owner.py', import.meta.url));
const gib = 1024 ** 3;
export const busyExit = 75;
const defaultLock = () => resolve(process.env.GROUNDWORKS_CHECK_LOCK ?? join(homedir(), '.groundworks', 'checks', 'heavy-run.lock'));

// OS-available memory includes reclaimable pages on macOS and Linux. Use the
// conservative free-page count only on older Node 20 builds without this API.
export function checkCapacity({ cpus = availableParallelism(), memory = totalmem(), available = process.availableMemory?.() ?? freemem(), slots } = {}) {
  if (slots !== undefined) {
    if (!Number.isInteger(slots) || slots < 1 || slots > 8) throw new Error('Choose a slot override from 1 to 8.');
    return slots;
  }
  const ceiling = Math.max(1, Math.min(4, Math.floor(cpus / 6), Math.floor(memory / (32 * gib))));
  return Math.min(ceiling, 1 + Math.max(0, Math.floor((available - 4 * gib) / (4 * gib))));
}

function owner(lockDir, operation, details = {}) {
  const cmd = spawnSync('python3', [ownerScript], { input: JSON.stringify({ lockDir, operation, pid: process.pid, ...details }), encoding: 'utf8', timeout: 10000 });
  if (cmd.error || cmd.status !== 0) throw new Error(`Check ownership failed: ${cmd.error?.message ?? cmd.stderr.trim()}`);
  return JSON.parse(cmd.stdout);
}
// Only Git's final line feed is framing. Whitespace can be part of a name.
function gitOutput(cwd, ...args) {
  const { status, stdout, error } = spawnSync('git', ['--no-optional-locks', ...args], { cwd });
  return !error && status === 0 && isUtf8(stdout) ? stdout.toString().replace(/\n$/, '') : null;
}
function checkout(directory) {
  return realpathSync(gitOutput(directory, 'rev-parse', '--show-toplevel') ?? directory);
}
function waitDescription({ holders, waiting }) {
  const live = holders.flatMap(holder => {
    const pids = holder.release_requested ? holder.survivors?.map(item => item.pid) ?? [] : [holder.pid];
    return pids.map(pid => {
      if (!Number.isInteger(pid) || pid <= 0) return null;
      try { process.kill(pid, 0); } catch (error) { if (error.code !== 'EPERM') return null; }
      return `${holder.label} (pid ${pid})` + (holder.resources?.length ? ` using ${holder.resources.join(', ')}` : '');
    }).filter(Boolean);
  });
  return [live.join(', ') || 'no live holder reported', ...(waiting ? [`exclusive check queued: ${waiting.label}`] : [])].join('. ');
}
export function checkStatus({ lockDir = defaultLock(), slots } = {}) {
  return { capacity: checkCapacity({ slots }), ...owner(lockDir, 'holders') };
}

function saveTiming(lockDir, record, report) {
  try {
    mkdirSync(dirname(lockDir), { recursive: true });
    appendFileSync(lockDir + '.timings.jsonl', JSON.stringify(record) + '\n', { mode: 0o600 });
  } catch (error) {
    report('Could not save local check timing: ' + error.message);
  }
}

// Read the branch and commit from the same status that checks for edits.
function phaseSubject(cwd, options) {
  const root = gitOutput(cwd, 'rev-parse', '--show-toplevel');
  if (!root) return null;
  const rows = gitOutput(cwd, ...options, 'status', '--porcelain=v2', '--branch', '--no-ahead-behind', '--untracked-files=normal', '-z')?.split('\0');
  if (!rows || rows.pop() !== '' || rows.some(row => !row.startsWith('# '))) return null;
  const field = prefix => rows.find(row => row.startsWith(prefix))?.slice(prefix.length);
  const revision = field('# branch.oid ');
  let branch = field('# branch.head ');
  if (!revision || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(revision) || !branch) return null;
  // Both porcelain markers are also legal branch names.
  if (branch === '(detached)' || branch === '(unknown)') {
    const name = gitOutput(cwd, 'branch', '--show-current');
    if (name !== branch && !(branch === '(detached)' && name === '')) return null;
    branch = name;
  }
  return { root, revision, branch };
}

// Keep the retry variant private. Project validators take no arguments.
const waitChecks = new WeakMap();

// The project may already own the queue. Its executor must check valid() at
// admission and release its allocation before resolving each call.
export async function runCheckPhases(phases, execute, { cwd = process.cwd(), expectedRevision, report = message => console.error(message) } = {}) {
  if (!Array.isArray(phases) || !phases.length) throw new Error('Declare at least one check phase.');
  let subject;
  const confirm = (...options) => {
    const current = phaseSubject(cwd, options);
    if (current && (expectedRevision === undefined || current.revision === expectedRevision)) {
      subject ??= current;
      if (current.root === subject.root && current.revision === subject.revision && current.branch === subject.branch) return true;
    }
    report('Check phases require the same clean Git checkout, branch and revision.');
    return false;
  };
  const valid = () => confirm();
  // Concurrent waiters can start hundreds of preload threads together. On
  // macOS limit the periodic read only. Keep the full status and admission.
  if (process.platform === 'darwin') {
    waitChecks.set(valid, () => confirm('-c', 'core.preloadIndex=false', '-c', 'index.threads=1'));
  }
  for (const phase of phases) {
    if (!valid()) return 2;
    const code = await execute(phase, { revision: subject.revision, branch: subject.branch, valid });
    if (code !== 0) return code;
  }
  return valid() ? 0 : 2;
}

function checkResources(resources, shared) {
  if (resources.length && !shared) throw new Error('Named resources require --shared.');
  for (const name of resources) {
    if (!/^[a-z0-9][a-z0-9:._-]{0,95}$/.test(name) ||
        (name.startsWith('port:') && (!/^port:[1-9][0-9]{0,4}$/.test(name) || Number(name.slice(5)) > 65535))) {
      throw new Error('Use a lowercase resource name or port:<1-65535> without leading zeros.');
    }
  }
  return [...new Set(resources)];
}

export async function runCheck(command, {
  cwd = process.cwd(), lockDir = defaultLock(), shared = false, slots, waitMs, keepWaiting = false, pollMs = 2000,
  report = message => console.error(message), label = command[0], requires = [], resources = [], revision, branch, valid, joinPending = false, admitted, requestId,
  requested = performance.now(), requestedAt = new Date().toISOString(), observe = false, attemptId,
} = {}) {
  if (keepWaiting && (waitMs !== undefined || process.env.CI)) throw new Error('Use --keep-waiting locally without --wait-ms.');
  const budget = keepWaiting ? Infinity : (waitMs === undefined ? 14400000 : waitMs);
  if (!command.length || (!keepWaiting && !Number.isSafeInteger(budget)) || budget < 0) throw new Error('Supply a command and a nonnegative wait duration.');
  if (process.platform === 'win32') throw new Error('Local check coordination requires POSIX Python 3.');
  const keys = checkResources(resources, shared);
  const holder = { pid: process.pid, label, kind: shared ? 'shared' : 'exclusive', cwd, checkout: checkout(cwd), startedAt: requestedAt };
  if (keys.length) holder.resources = keys;
  const waitMode = keepWaiting ? 'retained' : budget === 0 ? 'probe' : 'bounded';
  if (observe) attemptId = observeAttempt(lockDir, holder.kind, report);
  const timing = { requestedAt, checkout: holder.checkout, label, kind: holder.kind, revision, requestId, waitMode, attemptId };
  const missingPrerequisites = () => requires.filter(path => !existsSync(resolve(cwd, path)));
  const missingBefore = missingPrerequisites();
  if (missingBefore.length) {
    report(`Missing checkout prerequisites: ${missingBefore.join(', ')}. Prepare the checkout before retrying.`);
    saveTiming(lockDir, { ...timing, waitMs: 0, runMs: null, outcome: 'missing-prerequisite', exitCode: 2, missing: missingBefore }, report);
    return 2;
  }
  if (joinPending && budget > 0) {
    if (!shared || !revision || !valid) throw Error('Joining needs an isolated, revision-bound check.');
    return pendingCheck({
      directory: lockDir + '.pending', waitMs: budget, requested, report,
      subject: [holder.checkout, realpathSync(cwd), branch, revision, command, keys, requires, label, slots, keepWaiting ? 'retained' : budget],
      valid: () => valid() && !missingPrerequisites().length,
      joined: (request, code, elapsed) => saveTiming(lockDir, { ...timing, joined: request, outcome: 'joined',
        waitMs: elapsed, runMs: null, exitCode: code }, report),
      stopped: (outcome, exitCode, waitMs) => saveTiming(lockDir, { ...timing, outcome, exitCode, waitMs, runMs: null }, report),
    }, (grant, requestId) => runCheck(command, { cwd, lockDir, shared, slots, waitMs, keepWaiting, requested, requestedAt, pollMs, report, label, requires, resources,
      revision, branch, valid, requestId, admitted: grant, attemptId }));
  }
  const remaining = () => budget - (performance.now() - requested);
  const expected = valid && revision && typeof branch === 'string' ? { revision, branch } : undefined;
  let started, capacity, previous, child, missingAfter, interrupted = false;
  let outcome = 'error', exitCode = 1;
  const signals = ['SIGINT', 'SIGTERM', 'SIGHUP'];
  const handlers = new Map(signals.map(signal => [signal, () => { interrupted = true; child?.kill(signal); }]));
  for (const [signal, handler] of handlers) process.on(signal, handler);
  let acquired = false, queued = false, validateAt = 0;
  const busy = () => { outcome = 'busy'; exitCode = busyExit; return exitCode; };
  try {
    while (!interrupted) {
      if (budget && remaining() <= 0) return busy();
      if (valid && Date.now() >= validateAt) {
        const check = validateAt ? waitChecks.get(valid) ?? valid : valid;
        if (!check()) {
          outcome = 'checkout-changed';
          exitCode = 2;
          return exitCode;
        }
        validateAt = Date.now() + 10000;
      }
      capacity = checkCapacity({ slots });
      const queue = !shared && budget > 0;
      const decision = owner(lockDir, 'acquire', { holder, shared, queue, capacity, expected, immediate: true,
        deadlineMs: !keepWaiting && budget > 0 ? Date.now() + remaining() : undefined });
      acquired = decision === true;
      if (decision === false && queue) queued = true;
      if (decision === 'expired' || (budget && remaining() <= 0)) return busy();
      if (decision === 'changed') {
        report('The checkout changed before admission or could not be verified.');
        outcome = 'checkout-changed';
        exitCode = 2;
        return exitCode;
      }
      if (acquired) { admitted?.(); break; }
      if (!budget) return busy();
      const status = decision === 'contended' ? decision : owner(lockDir, 'holders', { immediate: true });
      const description = status === 'contended' ? 'Updating check ownership.' : waitDescription(status);
      if (description !== previous) {
        report(`Waiting for a check slot. ${description}`);
        previous = description;
      }
      if (remaining() <= 0) return busy();
      await untilChange(lockDir, Math.min(pollMs, remaining(), status === 'contended' ? 100 : Infinity));
    }
    if (interrupted) {
      outcome = 'interrupted';
      exitCode = 130;
      return exitCode;
    }
    if (valid && !valid()) {
      outcome = 'checkout-changed';
      exitCode = 2;
      return exitCode;
    }
    missingAfter = missingPrerequisites();
    if (missingAfter.length) {
      report(`Missing checkout prerequisites after waiting: ${missingAfter.join(', ')}. The slot will be released without running the check.`);
      outcome = 'missing-prerequisite';
      exitCode = 2;
      return exitCode;
    }
    exitCode = await new Promise((done, reject) => {
      child = spawn(command[0], command.slice(1), { cwd, stdio: 'inherit' });
      child.once('spawn', () => { started = performance.now(); });
      child.once('error', reject);
      child.once('exit', (code, signal) => {
        outcome = signal || interrupted ? 'interrupted' : 'exited';
        done(signal || interrupted ? 130 : (code ?? 1));
      });
    });
    if (exitCode === 0 && valid && !valid()) {
      outcome = 'checkout-changed';
      exitCode = 2;
    }
    return exitCode;
  } finally {
    const finished = performance.now();
    if (outcome !== 'exited') admitted?.(false);
    for (const [signal, handler] of handlers) process.off(signal, handler);
    if (acquired) owner(lockDir, 'release');
    else if (queued) owner(lockDir, 'withdraw', { immediate: outcome === 'busy' });
    const record = { ...timing,
      capacity, waitMs: Math.round((started ?? finished) - requested),
      runMs: started === undefined ? null : Math.round(finished - started), outcome, exitCode,
      ...(missingAfter?.length ? { missing: missingAfter } : {}) };
    saveTiming(lockDir, record, report);
  }
}

export async function checkRunCommand(args) {
  try {
    const split = args.indexOf('--');
    const { values } = parseArgs({ args: split < 0 ? args : args.slice(0, split), options: {
      report: { type: 'string' }, coverage: { type: 'boolean' }, 'within-ms': { type: 'string' },
      'keep-waiting': { type: 'boolean' }, observe: { type: 'boolean' },
      'join-pending': { type: 'boolean' }, 'then-shared': { type: 'string' }, 'then-exclusive': { type: 'string' }, resource: { type: 'string', multiple: true },
      status: { type: 'boolean' }, shared: { type: 'boolean' }, slots: { type: 'string' }, 'wait-ms': { type: 'string' }, label: { type: 'string' }, requires: { type: 'string', multiple: true },
    } });
    if (values.report !== undefined) {
      if (split !== -1 || Object.keys(values).length !== 1) {
        throw Error('Use check-run --report <evidence.json> on its own.');
      }
      const { summarizeFindings } = await import('./check-findings.mjs');
      const evidence = JSON.parse(readFileSync(values.report, 'utf8'));
      if (!evidence || typeof evidence !== 'object' || Array.isArray(evidence)) throw Error('Expected an evidence object.');
      console.log(JSON.stringify(summarizeFindings(evidence)));
      return 0;
    }
    const target = values['within-ms'];
    if (values.coverage || target !== undefined) {
      if (!values.coverage || split !== -1 || Object.keys(values).some(key => !['coverage', 'within-ms'].includes(key)) ||
          (target !== undefined && !/^\d+$/.test(target))) {
        throw Error('Use check-run --coverage [--within-ms <ms>] without a command or admission options.');
      }
      console.log(JSON.stringify(await checkCoverage(defaultLock(), target === undefined ? undefined : Number(target))));
      return 0;
    }
    const options = { shared: values.shared, observe: values.observe, keepWaiting: values['keep-waiting'], resources: values.resource, slots: values.slots === undefined ? undefined : Number(values.slots),
      waitMs: values['wait-ms'] === undefined ? undefined : Number(values['wait-ms']), label: values.label, requires: values.requires };
    if (values.status) {
      const status = checkStatus(options);
      console.log(`Available check capacity: ${status.capacity}. ${waitDescription(status)}`);
      return 0;
    }
    const command = split < 0 ? [] : args.slice(split + 1);
    const script = values['then-shared'];
    const finalScript = values['then-exclusive'];
    const joinPending = values['join-pending'];
    if (script === undefined) {
      if (finalScript !== undefined) throw Error('--then-exclusive needs --then-shared.');
      if (!joinPending) return await runCheck(command, options);
      if (!options.shared) throw Error('--join-pending needs --shared or --then-shared.');
      return await runCheckPhases([command], (argv, guard) => runCheck(argv, { ...options, ...guard, joinPending }));
    }
    const phases = [{ command }];
    for (const [name, shared] of [[script, true], [finalScript, false]]) {
      if (name === undefined) continue;
      if (!/^[a-zA-Z0-9][a-zA-Z0-9:._-]*$/.test(name)) throw new Error('Choose an npm script name.');
      phases.push({ command: ['npm', 'run', name], shared, joinPending: shared && joinPending, resources: [], label: name });
    }
    return await runCheckPhases(phases, ({ command, ...phase }, guard) =>
      runCheck(command, { ...options, ...phase, ...guard }));
  } catch (error) { console.error(error.message); return 1; }
}
