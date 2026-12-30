import { localSetting } from './worktree-capacity.mjs';
import { withWorktreeCapacity } from './task-environment.mjs';
// Fresh-session verification: a detached review worktree for exactly one
// commit, the brief that goes with it, and the receipts that record verdicts.
import { appendFileSync, existsSync, mkdirSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { INDEPENDENCE, RECEIPTS_FILE, LEGACY_RECEIPTS_FILE } from './paths.mjs';
import { confinedPath } from './references.mjs';

export const VERDICTS = ['pass', 'fail', 'inconclusive'];
export const ACCEPTED_ON_PROOF = ['yes', 'no'];
export const CONTEXTS = ['fresh', 'inherited'];
const SHA_PATTERN = /^[0-9a-f]{7,40}$/;

export function createReviewWorktree(root, sha) {
  const project = resolve(root);
  const fullSha = resolveCommit(project, sha);
  const path = reviewPath(project, fullSha);
  if (existsSync(path)) {
    // A directory that is already there is the subject only while it still is
    // one; otherwise verify would name one commit and show another.
    assertHoldsCommit(project, path, fullSha);
  } else {
    const repo = { worktree: project, common: commonGitDir(project) };
    withWorktreeCapacity(repo, path, 'review-' + fullSha, () => {
      if (existsSync(path)) return assertHoldsCommit(project, path, fullSha);
      mkdirSync(dirname(path), { recursive: true });
      try {
        git(project, 'worktree', 'add', '--detach', path, fullSha);
      } catch (error) {
        // Git can register and populate a worktree before its checkout hook fails.
        // This path was absent on entry. Remove only residue still bound to this
        // repository and subject; preserve unknown or concurrently replaced paths.
        if (existsSync(path) && commonGitDir(path) === commonGitDir(project) && readHead(path) === fullSha) {
          try { removeReviewWorktree(project, fullSha); }
          catch (cleanupError) { error.message += `\nReview residue retained at ${path}: ${cleanupError.message}`; }
        }
        throw error;
      }
    });
  }
  const subject = git(project, 'log', '-1', '--format=%s', fullSha);
  return { path, sha: fullSha, subject, base: `${fullSha}^`, project };
}

export function removeReviewWorktree(root, sha, { force = false } = {}) {
  const project = resolve(root);
  const fullSha = resolveCommit(project, sha);
  const path = reviewPath(project, fullSha);
  if (!existsSync(path)) return path;
  if (!force) {
    if (commonGitDir(path) !== commonGitDir(project) || readHead(path) !== fullSha ||
        git(path, 'rev-parse', '--abbrev-ref', 'HEAD') !== 'HEAD') throw new Error('Review identity changed. Retain the checkout.');
    const changes = git(path, 'status', '--porcelain', '--ignored=matching');
    if (changes) {
      throw new Error(
        `the review worktree ${path} still holds uncommitted work:\n${changes}\n` +
          'Removing it would delete that work. Copy out what you want to keep — a receipt belongs in the project ' +
          `(npx groundworks receipt --project ${project} --sha ${fullSha} ...) — then remove it with ` +
          `\`groundworks verify ${fullSha} --remove --force\`.`,
      );
    }
  }
  git(project, 'worktree', 'remove', ...(force ? ['--force'] : []), path);
  return path;
}

export function reviewBrief({ path, sha, subject, base, project }) {
  return [
    `Review worktree: ${path}`,
    `Subject: ${sha} ${subject}`,
    `Base: ${base}`,
    'Run the groundworks-verify skill in a fresh agent session started from that directory.',
    'That worktree is disposable, so the receipt belongs to the project, not to it:',
    `npx groundworks receipt --project ${project} --sha ${sha} --verdict pass|fail|inconclusive --independence separate_session --accepted-on-proof yes|no`,
    'The legacy --accepted-on-proof flag rates evidence readiness; it does not record human acceptance.',
  ].join('\n');
}

function sharedLedger(root) {
  const common = commonGitDir(root);
  if (!common || localSetting(root, 'sharedReceipts') !== 'true') return null;
  return confinedPath(common, 'groundworks/evidence/receipts.jsonl');
}

export function appendReceipt(root, { sha, verdict, independence, accepted_on_proof, note = '', context, beyond_ci, criteria, findings } = {}) {
  const resolved = receiptSha(root, sha);
  requireOneOf('verdict', verdict, VERDICTS);
  requireOneOf('independence', independence, INDEPENDENCE);
  requireOneOf('accepted_on_proof', accepted_on_proof, ACCEPTED_ON_PROOF);
  if (context !== undefined && context !== '') requireOneOf('context', context, CONTEXTS);
  if (beyond_ci !== undefined && beyond_ci !== '') requireOneOf('beyond_ci', beyond_ci, ACCEPTED_ON_PROOF);
  // An inherited conversation is not a fresh session. Recording it at
  // separate_session or higher would claim an independence it did not have.
  if (context === 'inherited' && INDEPENDENCE.indexOf(independence) >= INDEPENDENCE.indexOf('separate_session')) {
    throw new Error(
      'context inherited cannot be recorded as separate_session or higher; use fresh context for that independence, or record same_session or below',
    );
  }

  const receipt = {
    date: new Date().toISOString().slice(0, 10),
    sha: resolved,
    verdict,
    independence,
    accepted_on_proof,
    note: String(note ?? ''),
  };
  if (context) receipt.context = context;
  if (beyond_ci) receipt.beyond_ci = beyond_ci;
  if (criteria) receipt.criteria = String(criteria);
  if (Array.isArray(findings) && findings.length) receipt.findings = findings.map((item) => String(item));
  // A review runner can collect a single isolated checkout's exact output
  // before transferring it. Another concurrent run cannot satisfy that runner.
  const isolated = process.env.GROUNDWORKS_REVIEW_CHECKOUT &&
    realpathSync(root) === realpathSync(process.env.GROUNDWORKS_REVIEW_CHECKOUT);
  const file = (!isolated && sharedLedger(root)) || confinedPath(root, RECEIPTS_FILE);
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  appendFileSync(file, `${JSON.stringify(receipt)}\n`, { mode: 0o600 });
  return receipt;
}

export function readReceipts(root) {
  // Historical tracked receipts stay untouched. New proof belongs beside
  // ignored execution evidence, so recording it cannot invalidate its subject.
  const files = [LEGACY_RECEIPTS_FILE, RECEIPTS_FILE].map(relative => confinedPath(root, relative));
  const ledger = sharedLedger(root);
  if (ledger) files.push(ledger);
  return files.flatMap(file => {
    if (!existsSync(file)) return [];
    return readFileSync(file, 'utf8').split('\n').filter(line => line.trim()).map(line => JSON.parse(line));
  });
}

// Keep historical JSON keys stable; this is reviewer-rated readiness, not a
// measurement of human acceptance or of the framework's effectiveness.
export function receiptsSummary(root) {
  const receipts = readReceipts(root);
  const count = receipts.length;
  const share = (predicate) => (count === 0 ? null : receipts.filter(predicate).length / count);
  return {
    count,
    last: receipts.slice(-3),
    fail_share: share((item) => item.verdict === 'fail'),
    accepted_on_proof_share: share((item) => item.accepted_on_proof === 'yes'),
    beyond_ci_count: receipts.filter((item) => item.beyond_ci === 'yes' && independentReceipt(item)).length,
  };
}

function independentReceipt(item) {
  return INDEPENDENCE.indexOf(item.independence) >= INDEPENDENCE.indexOf('separate_session') && item.context !== 'inherited';
}

// Two clones can hold the same commit, so the path carries the repository it
// came from: <tmp>/groundworks-verify/<repository key>/<sha12>.
function reviewPath(root, fullSha) {
  return join(tmpdir(), 'groundworks-verify', repositoryKey(root), fullSha.slice(0, 12));
}

function repositoryKey(root) {
  const common = commonGitDir(root);
  if (!common) throw new Error(`not a git repository: ${root}`);
  return createHash('sha256').update(common).digest('hex').slice(0, 8);
}

function assertHoldsCommit(root, path, fullSha) {
  const problems = [];
  const common = commonGitDir(path);
  if (!common) {
    problems.push('it is not a git worktree');
  } else if (common !== commonGitDir(root)) {
    problems.push(`it is a worktree of another repository (${common})`);
  } else {
    const head = readHead(path);
    if (head !== fullSha) problems.push(`its HEAD is ${head ?? 'unreadable'}`);
    const changes = worktreeChanges(path);
    if (changes === null) problems.push('its status cannot be read');
    else if (changes) problems.push(`it holds uncommitted work:\n${changes}`);
  }
  if (problems.length === 0) return;
  throw new Error(
    `${path} cannot serve as the review worktree for ${fullSha}: ${problems.join('; ')}. ` +
      `Remove it with \`groundworks verify ${fullSha} --remove\` (add --force to discard what is in it), ` +
      'then run verify again.',
  );
}

// The absolute, symlink-free path of the repository every worktree shares.
function commonGitDir(dir) {
  const result = spawnSync('git', ['rev-parse', '--git-common-dir'], { cwd: dir, encoding: 'utf8' });
  if (result.status !== 0) return null;
  const path = resolve(dir, result.stdout.trim());
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

function readHead(dir) {
  const result = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: dir, encoding: 'utf8' });
  return result.status === 0 ? result.stdout.trim() : null;
}

// '' when clean, the porcelain lines when not, null when it cannot be read.
function worktreeChanges(dir) {
  const result = spawnSync('git', ['status', '--porcelain'], { cwd: dir, encoding: 'utf8' });
  if (result.status !== 0) return null;
  return result.stdout.trim();
}

// A receipt names the commit it judged, so the sha has to be one. Outside a
// repository there is nothing to resolve against and the value stands as given.
function receiptSha(root, sha) {
  if (typeof sha !== 'string' || !SHA_PATTERN.test(sha)) {
    throw new Error(`sha must be 7 to 40 lowercase hex characters (got ${JSON.stringify(sha)})`);
  }
  if (spawnSync('git', ['rev-parse', '--git-dir'], { cwd: root, encoding: 'utf8' }).status !== 0) {
    return sha;
  }
  return resolveCommit(root, sha);
}

function resolveCommit(root, sha) {
  const check = spawnSync('git', ['cat-file', '-e', `${sha}^{commit}`], { cwd: root, encoding: 'utf8' });
  if (check.status !== 0) throw new Error(`not a commit: ${sha}`);
  return git(root, 'rev-parse', `${sha}^{commit}`);
}

function git(root, ...args) {
  const result = spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  if (result.status !== 0) {
    throw new Error(`git ${args.join(' ')} failed: ${(result.stderr || result.stdout || '').trim()}`);
  }
  return result.stdout.trim();
}

function requireOneOf(field, value, allowed) {
  if (!allowed.includes(value)) {
    throw new Error(`${field} must be one of ${allowed.join(', ')} (got ${JSON.stringify(value)})`);
  }
}
