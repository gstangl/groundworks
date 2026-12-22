// Release candidate records live in Git's shared directory: every worktree of
// the repository sees them, and writing them never changes a checked subject.
import { existsSync, linkSync, mkdirSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

export const SHA = /^[0-9a-f]{40}$/;

const VERSION = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
export const runnerIdentity = () => ({ node: process.versions.node.split('.')[0], platform: process.platform, arch: process.arch, groundworks: VERSION });

export function git(root, args, { allowFailure = false, raw = false, input } = {}) {
  const result = spawnSync('git', args, { cwd: root, input, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 120000 });
  if (result.status !== 0) {
    if (allowFailure) return null;
    throw new Error(result.stderr?.trim() || result.error?.message || `git ${args[0]} failed`);
  }
  return raw ? result.stdout : result.stdout.trim();
}

export const resolveCommit = (root, ref) => {
  const sha = git(root, ['rev-parse', '--verify', '--quiet', '--end-of-options', `${ref}^{commit}`], { allowFailure: true });
  return sha && SHA.test(sha) ? sha : null;
};

// True when ancestor equals descendant or precedes it.
export const isAncestor = (root, ancestor, descendant) =>
  spawnSync('git', ['merge-base', '--is-ancestor', ancestor, descendant], { cwd: root }).status === 0;

export function storeDirectory(root, target, kind) {
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(target)) throw new Error(`Invalid target name: ${target}`);
  const common = git(root, ['rev-parse', '--path-format=absolute', '--git-common-dir']);
  return join(common, 'groundworks', 'release-candidates', target, kind);
}

export function readRecords(root, target, kind) {
  const directory = storeDirectory(root, target, kind);
  if (!existsSync(directory)) return [];
  return readdirSync(directory).filter(name => name.endsWith('.json')).sort().flatMap(name => {
    try { return [{ ...JSON.parse(readFileSync(join(directory, name), 'utf8')), file: join(directory, name) }]; } catch { return []; }
  });
}

export function writeRecord(root, target, kind, name, record) {
  const directory = storeDirectory(root, target, kind);
  mkdirSync(directory, { recursive: true });
  const file = join(directory, `${name}.json`);
  writeNewRecord(file, record);
  return file;
}

export function writeNewRecord(file, record) {
  const pending = `${file}.${randomUUID()}.tmp`;
  writeFileSync(pending, `${JSON.stringify(record, null, 2)}\n`, { flag: 'wx', mode: 0o600 });
  try { linkSync(pending, file); }
  finally { unlinkSync(pending); }
}

export const stamp = (date = new Date()) => date.toISOString().replace(/[:.]/g, '-');

// The most recent nightly proof of one check on the candidate or an ancestor,
// within the deferral's age limit. Nightly proof never qualifies a candidate;
// it only answers for a check that was deliberately not executed.
export function nightlyProof(root, target, checkId, revision, { maxAgeHours = 36, now = Date.now(), policyHash, definition } = {}) {
  const relevant = readRecords(root, target, 'nightly')
    .filter(record => record.kind === 'groundworks-nightly-proof' && SHA.test(record.revision ?? '') &&
      (Object.hasOwn(record.checks ?? {}, checkId) || record.intended_checks?.includes(checkId)))
    .sort((a, b) => (Date.parse(b.started_at) || 0) - (Date.parse(a.started_at) || 0) ||
      Number(a.checks?.[checkId] === 'passed') - Number(b.checks?.[checkId] === 'passed') ||
      Date.parse(b.finished_at) - Date.parse(a.finished_at));
  for (const record of relevant) {
    if (!isAncestor(root, record.revision, revision)) continue;
    if (record.policy_hash !== policyHash) return { state: 'unknown', reason: `The nightly proof of ${checkId} uses a different gate policy` };
    if (JSON.stringify(record.runner) !== JSON.stringify(runnerIdentity())) return { state: 'unknown', reason: `The nightly proof of ${checkId} uses a different runner` };
    const ageHours = (now - Date.parse(record.finished_at)) / 3600000;
    if (!Number.isFinite(ageHours) || ageHours < -5 / 60 || !(Date.parse(record.started_at) <= Date.parse(record.finished_at))) return { state: 'unknown', reason: `Nightly proof of ${checkId} has an invalid run time` };
    if (ageHours > maxAgeHours) return { state: 'unknown', reason: `Nightly proof of ${checkId} on ${record.revision.slice(0, 12)} is ${Math.round(ageHours)} h old; the deferral allows ${maxAgeHours} h` };
    const result = record.checks?.[checkId];
    const where = `${record.revision === revision ? 'this candidate' : `ancestor ${record.revision.slice(0, 12)}`}, ${Math.max(0, Math.round(ageHours))} h ago`;
    if (record.schema_version !== 2 || record.evidence_revision !== record.revision || !record.evidence_run || !['passed', 'failed'].includes(result)) return { state: 'unknown', reason: `Deferred; the most recent nightly did not establish exact execution of ${checkId} on ${where}` };
    if (!definition || record.definitions?.[checkId] !== definition) return { state: 'unknown', reason: `The nightly proof of ${checkId} does not identify the current check definition and bound inputs` };
    if (result === 'failed') return { state: 'fail', reason: `Deferred; the most recent nightly proof failed on ${where}`, revision: record.revision };
    const deadline = record.deadlines?.[checkId];
    if (deadline !== null && !(deadline > now)) return { state: 'unknown', reason: `The nightly proof of ${checkId} is past its declared cadence` };
    return { state: 'pass', reason: `Deferred; not executed on this candidate. Nightly proof passed on ${where}`, revision: record.revision };
  }
  return { state: 'unknown', reason: 'Deferred; no nightly proof of this check on this candidate or an ancestor' };
}
