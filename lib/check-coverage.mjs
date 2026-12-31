// Count callers before they can disappear. The ordinary timing log remains
// the sole source of outcomes. Nothing here owns or releases a check slot.
import { randomUUID } from 'node:crypto';
import { closeSync, constants, createReadStream, fstatSync, lstatSync, mkdirSync,
  openSync, readdirSync, unlinkSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

const day = 86400000;
const limit = 4 * 1024 * 1024;
const date = ms => new Date(ms).toISOString().slice(0, 10);
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const modes = ['shared', 'exclusive'];
const privateOwner = stat => stat.uid === process.getuid() && !(stat.mode & 0o077);

function files(dir, now, writing) {
  if (writing) mkdirSync(dir, { recursive: true, mode: 0o700 });
  let stat;
  try { stat = lstatSync(dir); }
  catch (error) { if (error.code === 'ENOENT' && !writing) return []; throw error; }
  if (!stat.isDirectory() || !privateOwner(stat)) throw Error('Expected a private observation directory.');
  const first = date(now - 6 * day);
  const current = date(now);
  const paths = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isFile() || !/^\d{4}-\d{2}-\d{2}\.jsonl$/.test(entry.name)) continue;
    const key = entry.name.slice(0, 10);
    const path = join(dir, entry.name);
    if (key >= first && key <= current) paths.push(path);
    if (writing && key < first) {
      try { unlinkSync(path); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    }
  }
  return paths;
}

function openPrivate(path, flags) {
  const fd = openSync(path, flags | constants.O_NOFOLLOW | constants.O_NONBLOCK, 0o600);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || !privateOwner(stat) || stat.nlink !== 1) throw Error('Expected a private local log.');
    return { fd, size: stat.size };
  } catch (error) { closeSync(fd); throw error; }
}

export function observeAttempt(lockDir, kind, report = console.error) {
  try {
    if (!modes.includes(kind)) throw Error('Unknown check mode.');
    const now = Date.now();
    const dir = lockDir + '.observations';
    files(dir, now, true);
    const attemptId = randomUUID();
    const line = JSON.stringify({ attemptId, kind, pid: process.pid, requestedAt: new Date(now).toISOString() }) + '\n';
    const { fd, size } = openPrivate(join(dir, date(now) + '.jsonl'), constants.O_WRONLY | constants.O_APPEND | constants.O_CREAT);
    try {
      if (size + line.length > limit) throw Error('Daily observation limit reached.');
      if (writeSync(fd, line) !== line.length) throw Error('Incomplete observation.');
    } finally { closeSync(fd); }
    return attemptId;
  } catch (error) {
    report('Could not observe local check: ' + error.message);
    return undefined;
  }
}

async function read(path, receive) {
  let file;
  try { file = openPrivate(path, constants.O_RDONLY); }
  catch (error) { if (error.code === 'ENOENT') return 0; throw error; }
  const input = createReadStream(path, { fd: file.fd });
  const lines = createInterface({ input, crlfDelay: Infinity });
  let invalid = 0;
  try {
    for await (const line of lines) {
      if (!line) continue;
      let row;
      try { row = JSON.parse(line); } catch { invalid++; continue; }
      if (!row || typeof row !== 'object' || !receive(row)) invalid++;
    }
  } finally { lines.close(); input.destroy(); }
  return invalid;
}

function stats(times) {
  const n = times.length;
  if (!n) return { median: null, p95: null };
  times.sort((a, b) => a - b);
  return { median: (times[Math.floor((n - 1) / 2)] + times[Math.floor(n / 2)]) / 2,
    p95: times[Math.ceil(n * .95) - 1] };
}

const duration = n => Number.isSafeInteger(n) && n >= 0;
function classify({ pid, conflict, timing }) {
  if (conflict) return 'conflict';
  if (!timing) {
    // Existence alone does not distinguish an active caller from PID reuse.
    try { process.kill(pid, 0); } catch (error) { if (error.code === 'ESRCH') return 'missing'; }
    return 'unconfirmed';
  }
  const { waitMs, runMs, outcome, exitCode, waitMode } = timing;
  if (!duration(waitMs) || (runMs !== null && !duration(runMs))) return 'conflict';
  if (outcome === 'exited') {
    if (runMs === null || !Number.isInteger(exitCode)) return 'conflict';
    return exitCode === 0 ? 'passed' : 'failed';
  }
  if (['interrupted', 'error', 'checkout-changed'].includes(outcome)) return outcome;
  if (runMs !== null) return 'conflict';
  if (outcome === 'busy') return waitMode === 'probe' ? 'probeBusy' : 'busy';
  return ['joined', 'withdrawn', 'missing-prerequisite'].includes(outcome) ? outcome : 'conflict';
}

function targetBucket(outcome, timing, withinMs) {
  if (outcome === 'conflict') return 'conflicts';
  if (!timing) return 'unknown';
  if (timing.waitMode === 'probe') return 'probes';
  if (outcome === 'joined') return 'joined';
  const within = timing.waitMs <= withinMs;
  if (timing.runMs === null) return within ? 'endedWithinWithoutStart' : 'endedLateWithoutStart';
  return within ? 'startedWithin' : 'startedLate';
}

function summarize(requests, kind, withinMs) {
  let attempts = 0;
  const outcomes = {}, waits = [], runs = [];
  const target = withinMs === undefined ? undefined : {
    withinMs, startedWithin: 0, startedLate: 0, endedWithinWithoutStart: 0,
    endedLateWithoutStart: 0, unknown: 0, probes: 0, joined: 0, conflicts: 0,
  };
  for (const r of requests.values()) {
    if (r.kind !== kind) continue;
    attempts++;
    const outcome = classify(r);
    outcomes[outcome] = (outcomes[outcome] ?? 0) + 1;
    if (target) target[targetBucket(outcome, r.timing, withinMs)]++;
    if (outcome !== 'conflict' && duration(r.timing?.runMs)) {
      waits.push(r.timing.waitMs);
      runs.push(r.timing.runMs);
    }
  }
  return { attempts, executed: runs.length, outcomes, waitMs: stats(waits), runMs: stats(runs),
    ...(target && { target }) };
}

export async function checkCoverage(lockDir, withinMs) {
  if (withinMs !== undefined && !duration(withinMs)) throw Error('Expected a nonnegative millisecond target.');
  const requests = new Map();
  const now = Date.now();
  let invalidRows = 0;
  for (const path of files(lockDir + '.observations', now, false)) {
    invalidRows += await read(path, ({ attemptId, kind, pid, requestedAt }) => {
      if (typeof attemptId !== 'string' || !uuid.test(attemptId) || !modes.includes(kind) ||
          !Number.isSafeInteger(pid) || pid <= 0 || pid > 2147483647 ||
          typeof requestedAt !== 'string' || !Number.isFinite(Date.parse(requestedAt)) ||
          !path.endsWith(date(Date.parse(requestedAt)) + '.jsonl')) return false;
      const prior = requests.get(attemptId);
      if (prior) prior.conflict = true;
      else requests.set(attemptId, { kind, pid });
      return true;
    });
  }
  if (requests.size) invalidRows += await read(lockDir + '.timings.jsonl', row => {
    const r = requests.get(row.attemptId);
    if (r) {
      if (r.timing || r.kind !== row.kind || (row.pid !== undefined && r.pid !== row.pid)) r.conflict = true;
      else r.timing = row;
    }
    return true;
  });
  return { fromUTC: date(now - 6 * day), throughUTC: date(now), invalidRows,
    shared: summarize(requests, 'shared', withinMs), exclusive: summarize(requests, 'exclusive', withinMs) };
}
