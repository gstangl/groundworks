import { spawn, spawnSync } from 'node:child_process';
import { availableParallelism, freemem, homedir, totalmem } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { appendFileSync, existsSync, mkdirSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';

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
function checkout(directory) {
  const result = spawnSync('git', ['rev-parse', '--show-toplevel'], { cwd: directory, encoding: 'utf8' });
  return realpathSync(result.status === 0 ? result.stdout.trim() : directory);
}
function waitDescription({ holders, waiting }) {
  const live = holders.flatMap(holder => {
    const pids = holder.release_requested ? holder.survivors?.map(item => item.pid) ?? [] : [holder.pid];
    return pids.map(pid => {
      if (!Number.isInteger(pid) || pid <= 0) return null;
      try { process.kill(pid, 0); } catch (error) { if (error.code !== 'EPERM') return null; }
      return `${holder.label} (pid ${pid})`;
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

export async function runCheck(command, { cwd = process.cwd(), lockDir = defaultLock(), shared = false, slots, waitMs = 14400000, pollMs = 2000, report = message => console.error(message), label = command[0], requires = [] } = {}) {
  if (!command.length || !Number.isSafeInteger(waitMs) || waitMs < 0) throw new Error('Supply a command and a nonnegative wait duration.');
  if (process.platform === 'win32') throw new Error('Local check coordination requires POSIX Python 3.');
  const holder = { pid: process.pid, label, kind: shared ? 'shared' : 'exclusive', cwd, checkout: checkout(cwd), startedAt: new Date().toISOString() };
  const timing = { requestedAt: holder.startedAt, checkout: holder.checkout, label, kind: holder.kind };
  const missingPrerequisites = () => requires.filter(path => !existsSync(resolve(cwd, path)));
  const missingBefore = missingPrerequisites();
  if (missingBefore.length) {
    report(`Missing checkout prerequisites: ${missingBefore.join(', ')}. Prepare the checkout before retrying.`);
    saveTiming(lockDir, { ...timing, waitMs: 0, runMs: null, outcome: 'missing-prerequisite', exitCode: 2, missing: missingBefore }, report);
    return 2;
  }
  const deadline = Date.now() + waitMs;
  const requested = performance.now();
  let started, capacity, previous, child, missingAfter, interrupted = false;
  let outcome = 'error', exitCode = 1;
  const signals = ['SIGINT', 'SIGTERM', 'SIGHUP'];
  const handlers = new Map(signals.map(signal => [signal, () => { interrupted = true; child?.kill(signal); }]));
  for (const [signal, handler] of handlers) process.on(signal, handler);
  let acquired = false;
  try {
    while (!interrupted) {
      capacity = checkCapacity({ slots });
      acquired = owner(lockDir, 'acquire', { holder, shared, queue: !shared && waitMs > 0, capacity });
      if (acquired) break;
      const description = waitDescription(owner(lockDir, 'holders'));
      if (description !== previous) {
        report(`Waiting for a check slot. ${description}`);
        previous = description;
      }
      if (Date.now() >= deadline) {
        outcome = 'busy';
        exitCode = busyExit;
        return exitCode;
      }
      await delay(Math.min(pollMs, deadline - Date.now()));
    }
    if (interrupted) {
      outcome = 'interrupted';
      exitCode = 130;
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
        done(signal ? 130 : (code ?? 1));
      });
    });
    return exitCode;
  } finally {
    const finished = performance.now();
    for (const [signal, handler] of handlers) process.off(signal, handler);
    owner(lockDir, acquired ? 'release' : 'withdraw');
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
      status: { type: 'boolean' }, shared: { type: 'boolean' }, slots: { type: 'string' }, 'wait-ms': { type: 'string' }, label: { type: 'string' }, requires: { type: 'string', multiple: true },
    } });
    const options = { shared: values.shared, slots: values.slots === undefined ? undefined : Number(values.slots),
      waitMs: values['wait-ms'] === undefined ? undefined : Number(values['wait-ms']), label: values.label, requires: values.requires };
    if (values.status) {
      const status = checkStatus(options);
      console.log(`Available check capacity: ${status.capacity}. ${waitDescription(status)}`);
      return 0;
    }
    return await runCheck(split < 0 ? [] : args.slice(split + 1), options);
  } catch (error) { console.error(error.message); return 1; }
}
