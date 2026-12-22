// Production candidates: qualify a deployed staging revision early, keep the
// result for an exact range, and recheck it in seconds after an explicit
// approval. Nothing here approves on its own, migrates or publishes.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { loadRegister, runContracts, treeState } from './contracts.mjs';
import { loadGates, evaluateGate, governingDefinitions, nightlyDefinition } from './gates.mjs';
import { matchesPath } from './specs.mjs';
import { digest } from './evidence.mjs';
import { confinedPath } from './references.mjs';
import { git, isAncestor, nightlyProof, readRecords, resolveCommit, runnerIdentity, SHA, stamp, storeDirectory, writeRecord } from './release-store.mjs';

const HOUR = 3600000;
const short = sha => sha ? sha.slice(0, 12) : 'none';
const range = (base, candidate) => `${base ? short(base) : 'missing'}..${short(candidate)}`;
const sameConfiguration = (record, current) => record.config_digest === current.config_digest &&
  record.policy_hash === current.policy_hash && record.definitions_digest === current.definitions_digest;

export async function candidateSettings(root, targetName) {
  const register = await loadRegister(root);
  if (register.error) throw new Error(register.error);
  const gates = loadGates(root, register.contracts);
  const failure = gates.findings.find(item => item.level === 'fail');
  if (failure) throw new Error(failure.message);
  const target = gates.policy?.targets?.[targetName];
  if (!target) throw new Error(`Unknown declared target: ${targetName}`);
  if (!target.candidates) throw new Error(`Target ${targetName} declares no candidates in groundworks/gates.json`);
  const ids = [...target.contracts, ...target.checks.map(item => item.id)];
  const entries = ids.map(id => register.contracts.find(entry => entry.id === id));
  const definitions_digest = governingDefinitions(root, entries);
  const settings = { qualification_hours: 96, publication_minutes: 120, attention: {}, prepare: null, ...target.candidates };
  const command_ids = entries.filter(entry => entry.harness.kind === 'command').map(entry => entry.id);
  return { settings, ids, entries, command_ids, level: target.level, definitions_digest, config_digest: digest({ candidates: settings, deferrals: target.deferrals ?? [] }), policy_hash: gates.policy_hash, deferrals: target.deferrals ?? [] };
}

function shell(command, cwd, timeout) {
  const result = spawnSync('/bin/sh', ['-c', command], { cwd, encoding: 'utf8', timeout, maxBuffer: 16 * 1024 * 1024 });
  return { code: result.status ?? 1, timed_out: result.error?.code === 'ETIMEDOUT', output: `${result.stdout ?? ''}${result.stderr ?? ''}`.slice(-4000) };
}

// A missing remote branch is different from both a cached tracking ref and a
// transport error. Resolve each remote's branches in one advertisement.
function refSnapshot(root, refs, fetch) {
  const remotes = new Set(git(root, ['remote']).split('\n').filter(Boolean));
  const revisions = new Map(), upstream = new Map();
  for (const ref of refs) {
    const [remote, ...rest] = ref.replace(/^refs\/remotes\//, '').split('/');
    if (!rest.length || !remotes.has(remote)) revisions.set(ref, resolveCommit(root, ref));
    else {
      if (!upstream.has(remote)) upstream.set(remote, []);
      upstream.get(remote).push([ref, `refs/heads/${rest.join('/')}`]);
      if (!fetch) revisions.set(ref, resolveCommit(root, ref));
    }
  }
  if (fetch) for (const [remote, branches] of upstream) {
    const advertised = new Map(git(root, ['ls-remote', '--refs', '--', remote, ...branches.map(([, branch]) => branch)])
      .split('\n').filter(Boolean).map(line => line.split('\t').reverse()));
    for (const [ref, branch] of branches) {
      const revision = advertised.get(branch) ?? null;
      if (revision) {
        if (!SHA.test(revision)) throw new Error(`Unexpected Git object for ${ref}`);
        if (!resolveCommit(root, revision)) git(root, ['fetch', '--quiet', '--no-tags', '--', remote, revision]);
        if (resolveCommit(root, revision) !== revision) throw new Error(`${ref} does not identify a commit`);
        const tracking = `refs/remotes/${remote}/${branch.slice('refs/heads/'.length)}`;
        if (resolveCommit(root, tracking) !== revision) git(root, ['update-ref', tracking, revision]);
      }
      revisions.set(ref, revision);
    }
  }
  return { revisions, offline: !fetch && upstream.size > 0 };
}

function deploymentState(root, settings, revision) {
  if (settings.deployment === 'unchecked') return { state: 'unchecked', reason: 'The project declares deployment as unchecked' };
  const outcome = shell(settings.deployment.replaceAll('{revision}', revision), root, 120000);
  return outcome.code === 0 ? { state: 'confirmed', checked_at: new Date().toISOString() } : { state: 'not-confirmed', reason: outcome.timed_out ? 'The deployment command timed out' : `The deployment command exited ${outcome.code}`, output: outcome.output };
}

function changedFiles(root, base, candidate) {
  const args = base ? ['diff', '--name-only', '-z', '--no-renames', base, candidate] : ['ls-tree', '-rz', '--name-only', candidate];
  return git(root, args, { raw: true }).split('\0').filter(Boolean);
}

function attention(groups, files) {
  return Object.fromEntries(Object.entries(groups).map(([name, patterns]) => [name, files.filter(file => patterns.some(pattern => matchesPath(pattern, file)))]).filter(([, matched]) => matched.length));
}

// Why a record cannot be reused or published now; empty when it still can.
function staleness(record, { base, config_digest, policy_hash, definitions_digest, runner, now }) {
  const reasons = [];
  if (record.base !== base) reasons.push(`The destination is now ${short(base)}, not the qualified base ${short(record.base)}`);
  if (!(Date.parse(record.expires_at) > now)) reasons.push(`The qualification expired at ${record.expires_at}`);
  if (record.schema_version !== 2) reasons.push('The qualification predates exact proof recording');
  if (record.config_digest !== config_digest) reasons.push('The candidate configuration or its deferrals changed since qualification');
  if (record.policy_hash !== policy_hash) reasons.push('The gate policy changed since qualification');
  if (record.definitions_digest !== definitions_digest) reasons.push('The effective production requirements changed since qualification');
  if (JSON.stringify(record.runner) !== JSON.stringify(runner)) reasons.push(`The runner changed since qualification (${JSON.stringify(record.runner)} → ${JSON.stringify(runner)})`);
  return reasons;
}

function deferredProofGaps(root, targetName, record, configured, now) {
  return record.conditions.flatMap(condition => {
    if (condition.disposition !== 'deferred' || condition.blocking === false) return [];
    const deferral = configured.deferrals.find(item => item.id === condition.id);
    if (!deferral) return [`The deferral for ${condition.id} is no longer declared`];
    const proof = nightlyProof(root, targetName, condition.id, record.candidate, {
      maxAgeHours: deferral.max_age_hours ?? 36, policyHash: configured.policy_hash, definition: condition.deferral?.proof_definition, now,
    });
    return proof.state === 'pass' ? [] : [`${condition.id}: ${proof.reason}`];
  });
}

function decisionProofGaps(root, record) {
  if (!Array.isArray(record.decisions)) return ['The qualification has no decision proof manifest'];
  return record.decisions.flatMap(({ id, file, fingerprint, sources }) => {
    try {
      if (digest(JSON.parse(readFileSync(confinedPath(root, file), 'utf8'))) !== fingerprint) throw new Error('Decision changed');
    } catch {
      return [`The decision for ${id} is missing or changed; requalify with current decision proof`];
    }
    if (!Array.isArray(sources)) return [`The qualification did not identify local evidence for ${id}`];
    return sources.flatMap(([source, expected]) => {
      try {
        if (digest(readFileSync(confinedPath(root, source, { mustExist: true }))) === expected) return [];
      } catch { /* Missing or unreadable evidence cannot support publication. */ }
      return [`The local evidence ${source} for ${id} is missing or changed`];
    });
  });
}

function proofGaps(root, target, record, configuration, base, now) {
  return [
    ...staleness(record, { ...configuration, base, now, runner: runnerIdentity() }),
    ...decisionProofGaps(root, record),
    ...deferredProofGaps(root, target, record, configuration, now),
  ];
}

const sameRange = (base, candidate) => record => record.kind === 'groundworks-candidate' && record.base === base && record.candidate === candidate;
const newest = records => [...records].sort((a, b) => Date.parse(b.finished_at) - Date.parse(a.finished_at) ||
  Number(a.verdict === 'eligible') - Number(b.verdict === 'eligible'));

async function targetChecks(worktree, name, governing) {
  let actual;
  try { actual = await candidateSettings(worktree, name); }
  catch (error) { throw new InvalidSubject(`The candidate gate cannot be loaded: ${error.message}`); }
  if (actual.policy_hash !== governing.policy_hash || actual.definitions_digest !== governing.definitions_digest) {
    throw new InvalidSubject('The candidate and governing checkout declare different gate policies or effective production requirements');
  }
  return actual;
}

function holderBusy(current) {
  if (!Number.isInteger(current?.pid) || current.pid <= 0) throw new Error('The qualification lock has no valid owner');
  try { process.kill(current.pid, 0); return true; }
  catch (error) { return error.code !== 'ESRCH'; }
}

function acquire(root, target, holder) {
  // An older runner may still be active. A dead holder and its recovery
  // directory need no modification to use the compare-and-swap lock.
  try {
    const legacy = JSON.parse(readFileSync(join(storeDirectory(root, target, 'locks'), 'qualification.json'), 'utf8'));
    if (holderBusy(legacy)) return { busy: legacy };
  }
  catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const ref = `refs/groundworks/candidate-locks/${target}`;
  const readLock = () => git(root, ['rev-parse', '--verify', '--quiet', ref], { allowFailure: true });
  const token = git(root, ['hash-object', '-w', '--stdin'], { input: JSON.stringify({ ...holder, token: randomUUID() }) });
  for (;;) {
    const previous = readLock();
    if (previous) {
      const current = JSON.parse(git(root, ['cat-file', 'blob', previous]));
      if (holderBusy(current)) return { busy: current };
    }
    const expected = previous ?? '0'.repeat(token.length);
    try {
      git(root, ['update-ref', ref, token, expected]);
      return { release: () => git(root, ['update-ref', '-d', ref, token]) };
    } catch (error) {
      if (readLock() === previous) throw error;
    }
  }
}

// The worktree and its logs are removed afterwards; keep the end of each failed check's output for diagnosis.
function failureOutput(worktree, evidence) {
  const tail = file => { try { return file ? readFileSync(join(worktree, file), 'utf8').slice(-2000) : ''; } catch { return ''; } };
  return evidence.results.filter(item => item.result !== 'passed').map(item => ({ id: item.id, exit_code: item.exit_code ?? null, timed_out: Boolean(item.timed_out), output: `${tail(item.stdout_file)}${tail(item.stderr_file)}`.slice(-3000) }));
}

// Run the target's checks in a detached worktree at the exact revision.
class InvalidSubject extends Error {}

async function runInWorktree(root, revision, prepare, work) {
  const parent = mkdtempSync(join(tmpdir(), 'groundworks-candidate-'));
  const worktree = join(parent, 'checkout');
  const assertSubject = () => {
    if (resolveCommit(worktree, 'HEAD') !== revision || git(worktree, ['symbolic-ref', '--quiet', 'HEAD'], { allowFailure: true }) !== null ||
        treeState(worktree, { exact: true }) !== 'clean') throw new InvalidSubject('Preparation and checks must leave the exact detached candidate revision clean');
    // Lowercase flags mean assume-unchanged, and S marks a skipped path.
    // Neither can establish that the tracked worktree really matches HEAD.
    const entries = git(worktree, ['ls-files', '-v', '-z'], { raw: true }).split('\0');
    if (entries.some(item => item && !item.startsWith('H '))) throw new InvalidSubject('The exact candidate must expose every tracked path to Git status');
  };
  try {
    git(root, ['worktree', 'add', '--detach', '--quiet', worktree, revision]);
    assertSubject();
    if (prepare) {
      const prepared = shell(prepare, worktree, 1800000);
      if (prepared.code !== 0) return { prepare_failed: { code: prepared.code, timed_out: prepared.timed_out, output: prepared.output } };
    }
    assertSubject();
    const outcome = await work(worktree, assertSubject);
    assertSubject();
    return outcome;
  } catch (error) {
    if (error instanceof InvalidSubject) return { subject_error: error.message };
    throw error;
  } finally {
    git(root, ['worktree', 'remove', '--force', worktree], { allowFailure: true });
    rmSync(parent, { recursive: true, force: true });
  }
}

async function runCandidateChecks(worktree, revision, ids, level, assertSubject) {
  // A local-proof lane can be launched by CI on a different commit than the worktree.
  const evidence = await runContracts(worktree, { exact: true, ids, assertSubject, ...(level === 'checked_locally' ? { ci: false } : {}) });
  if (evidence.revision !== revision || evidence.finished_revision !== revision || !evidence.sources_unchanged ||
      evidence.tree_state !== 'clean' || evidence.finished_tree_state !== 'clean' ||
      (evidence.ci_run?.sha && evidence.ci_run.sha !== revision)) {
    throw new InvalidSubject('The execution did not establish the exact candidate revision and its sources');
  }
  return evidence;
}

function resolveRange(root, settings, candidateRef, revisions) {
  const base = revisions.get(settings.destination);
  const sourceTip = revisions.get(settings.source);
  if (!sourceTip) throw new Error(`The source ${settings.source} does not resolve to a commit`);
  const candidate = candidateRef === undefined ? sourceTip : observedCandidate(root, candidateRef, revisions);
  if (!candidate) throw new Error(`The candidate ${candidateRef} does not resolve to a commit`);
  if (!isAncestor(root, candidate, sourceTip)) throw new Error(`${short(candidate)} is not in the history of ${settings.source}`);
  if (base && !isAncestor(root, base, candidate)) throw new Error(`${short(candidate)} does not descend from the destination ${settings.destination} at ${short(base)}`);
  if (base === candidate) throw new Error(`The destination already points at ${short(candidate)}; the range is empty`);
  return { base, candidate, sourceTip };
}

function observedCandidate(root, ref, revisions) {
  return revisions.has(ref) ? revisions.get(ref) : resolveCommit(root, ref);
}

function storedDecision(condition) {
  const { id, file, decision } = condition;
  const waiver = condition.disposition === 'waived' ? condition.exception : null;
  const record = waiver?.record ?? decision;
  return record ? [{ id, file: waiver?.file ?? file, fingerprint: digest(record), sources: waiver ? [] : condition.decision_sources ?? [] }] : [];
}

export async function qualifyCandidate(root, targetName, { candidate: candidateRef, retry = false, fetch = true, now = () => Date.now() } = {}) {
  const requested = now();
  const configuration = await candidateSettings(root, targetName);
  const { settings, config_digest, policy_hash, deferrals } = configuration;
  const { revisions } = refSnapshot(root, [settings.source, settings.destination], fetch);
  const { base, candidate } = resolveRange(root, settings, candidateRef, revisions);
  const runner = runnerIdentity();
  const lock = acquire(root, targetName, { pid: process.pid, candidate, base, started_at: new Date(now()).toISOString() });
  if (lock.busy) return { status: 'busy', holder: lock.busy, message: lock.busy.candidate ? `A qualification of ${range(lock.busy.base, lock.busy.candidate)} is running (pid ${lock.busy.pid}); nothing started.` : lock.busy.reason };
  try {
    const previous = currentRecord(root, targetName, candidate, base);
    if (previous?.verdict === 'eligible' && !proofGaps(root, targetName, previous, configuration, base, now()).length) return { status: 'reused', record: previous, message: `${range(base, candidate)} is already qualified until ${previous.expires_at}; no check ran.` };
    if (previous && previous.verdict !== 'eligible' && !retry && sameConfiguration(previous, configuration)) {
      return { status: 'held', code: 1, record: previous, message: `${range(base, candidate)} ${previous.verdict === 'blocked' ? 'failed' : 'was not established'}; it is held for diagnosis. Repair it, or rerun with --retry after an environmental failure.` };
    }
    const admitted = now();
    const deployment = deploymentState(root, settings, candidate);
    if (deployment.state === 'not-confirmed') return { status: 'refused', deployment, message: `The deployment of ${short(candidate)} is not confirmed: ${deployment.reason}. Nothing ran.`, code: 1 };
    const started = now();
    const files = changedFiles(root, base, candidate);
    const outcome = await runInWorktree(root, candidate, settings.prepare, async (worktree, assertSubject) => {
      const selected = await targetChecks(worktree, targetName, configuration);
      const deferred = new Set(selected.deferrals.map(item => item.id));
      const ids = selected.ids.filter(id => !deferred.has(id));
      const evidence = await runCandidateChecks(worktree, candidate, ids, selected.level, assertSubject);
      const gate = await evaluateGate(worktree, targetName, { evidence, now: now() });
      if (gate.revision !== candidate || gate.tree_state !== 'clean' || gate.policy_hash !== policy_hash) throw new InvalidSubject('The gate did not evaluate the exact candidate');
      return { gate, executed: evidence.results.map(item => item.id), failures: failureOutput(worktree, evidence), tree: git(worktree, ['rev-parse', `${candidate}^{tree}`]) };
    });
    const finished = now();
    const conditions = outcome.gate?.conditions ?? (outcome.subject_error ? [{ id: 'evidence-subject', state: 'unknown', reason: outcome.subject_error, blocking: true, disposition: 'required' }] : []);
    const binding = conditions.filter(condition => condition.blocking !== false);
    const expires = Math.min(finished + settings.qualification_hours * HOUR, ...binding.map(condition => condition.valid_until).filter(Number.isFinite));
    const id = randomUUID();
    const record = {
      schema_version: 2, id, kind: 'groundworks-candidate', target: targetName, base, candidate, range: `${base ?? 'missing'}..${candidate}`,
      first_publication: !base, commits: Number(git(root, ['rev-list', '--count', base ? `${base}..${candidate}` : candidate])),
      tree: outcome.tree ?? null, verdict: outcome.gate?.verdict ?? 'unknown',
      conditions: conditions.map(({ id, kind, severity, state, reason, disposition, blocking, deferral }) => ({ id, kind, severity, state, reason, disposition, blocking, ...(deferral ? { deferral } : {}) })),
      decisions: binding.flatMap(storedDecision),
      prepare_failed: outcome.prepare_failed ?? null, failures: outcome.failures ?? [], executed_checks: outcome.executed ?? [], deferred_checks: deferrals.map(item => item.id),
      policy_hash, config_digest, definitions_digest: configuration.definitions_digest, runner, deployment, attention: attention(settings.attention, files), changed_files: files.length,
      started_at: new Date(started).toISOString(), finished_at: new Date(finished).toISOString(), run_ms: finished - started,
      queue_wait_ms: admitted - requested, expires_at: new Date(expires).toISOString(),
      authority: 'Qualification evidence only; approval and publication remain separate.',
    };
    record.file = writeRecord(root, targetName, 'records', `${stamp(new Date(finished))}-${short(base)}-${short(candidate)}-${id}`, record);
    return { status: 'qualified', record, message: `${range(base, candidate)}: ${record.verdict}${outcome.prepare_failed ? ' (preparation failed)' : outcome.subject_error ? ` (${outcome.subject_error})` : ''} in ${Math.round(record.run_ms / 1000)} s.`, code: record.verdict === 'eligible' ? 0 : 1 };
  } finally { lock.release(); }
}

// One scheduled observation: the newest source tip only, never a backlog.
export async function watchCandidates(root, targetName, options = {}) {
  const result = await qualifyCandidate(root, targetName, { ...options, candidate: undefined, retry: false });
  // Busy, held, reused and undeployed are normal observations; only a qualification that ran and did not pass exits 1.
  return { ...result, code: result.status === 'qualified' ? result.code : 0, observation: 'No observation approves, migrates or publishes.' };
}

export async function nightlyProofRun(root, targetName, { candidate: candidateRef, fetch = true, now = () => Date.now() } = {}) {
  const configuration = await candidateSettings(root, targetName);
  const { settings, policy_hash } = configuration;
  const { revisions } = refSnapshot(root, [settings.source], fetch);
  const revision = observedCandidate(root, candidateRef ?? settings.source, revisions);
  if (!revision) throw new Error(`${candidateRef ?? settings.source} does not resolve to a commit`);
  const started = now();
  const outcome = await runInWorktree(root, revision, settings.prepare, async (worktree, assertSubject) => {
    const { ids, level, entries } = await targetChecks(worktree, targetName, configuration);
    const evidence = await runCandidateChecks(worktree, revision, ids, level, assertSubject);
    const gate = await evaluateGate(worktree, targetName, { evidence, now: now() });
    const executed = new Set(evidence.results.map(item => item.id));
    const conditions = gate.conditions.filter(item => executed.has(item.id));
    return {
      checks: Object.fromEntries(conditions.map(item => [item.id, item.state === 'pass' ? 'passed' : item.state === 'fail' ? 'failed' : 'unknown'])),
      definitions: Object.fromEntries(evidence.results.map(item => [item.id, nightlyDefinition(entries.find(entry => entry.id === item.id), item.input_sources)])),
      deadlines: Object.fromEntries(conditions.map(item => [item.id, item.valid_until ?? null])),
      failures: failureOutput(worktree, evidence), evidence_revision: evidence.revision, evidence_run: evidence.run_id,
    };
  });
  const finished = now();
  const record = {
    schema_version: 2, kind: 'groundworks-nightly-proof', target: targetName, revision, definitions: outcome.definitions ?? {},
    intended_checks: configuration.command_ids, checks: outcome.checks ?? {}, deadlines: outcome.deadlines ?? {},
    evidence_revision: outcome.evidence_revision ?? null, evidence_run: outcome.evidence_run ?? null,
    failures: outcome.failures ?? [], prepare_failed: outcome.prepare_failed ?? null, subject_error: outcome.subject_error ?? null, runner: runnerIdentity(), policy_hash,
    started_at: new Date(started).toISOString(), finished_at: new Date(finished).toISOString(), run_ms: finished - started,
    authority: 'Answers for deferred checks only. Never a qualification, approval or publication.',
  };
  record.file = writeRecord(root, targetName, 'nightly', `${stamp(new Date(finished))}-${short(revision)}-${randomUUID()}`, record);
  const failed = record.intended_checks.filter(id => record.checks[id] !== 'passed');
  return { status: 'recorded', record, message: outcome.subject_error ?? (outcome.prepare_failed ? 'Preparation failed; no check ran.' : failed.length ? `Nightly proof on ${short(revision)}: ${failed.length} check(s) did not pass: ${failed.join(', ')}.` : `Nightly proof on ${short(revision)}: all ${Object.keys(record.checks).length} checks passed.`), code: outcome.prepare_failed || outcome.subject_error || failed.length ? 1 : 0 };
}

function approvalsFor(root, targetName, record) {
  return readRecords(root, targetName, 'approvals').filter(item => item.kind === 'groundworks-candidate-approval' &&
    record.id && item.record_id === record.id && item.base === record.base && item.candidate === record.candidate);
}

function sourceGaps(root, settings, candidate, base, sourceTip) {
  const gaps = [];
  if (!sourceTip || !isAncestor(root, candidate, sourceTip)) gaps.push(`${short(candidate)} is no longer in the history of ${settings.source}`);
  if (base === candidate) gaps.push('The candidate is already at the destination; the range is empty');
  else if (base && !isAncestor(root, base, candidate)) gaps.push(`${short(candidate)} does not descend from the destination at ${short(base)}`);
  return gaps;
}

export async function listCandidates(root, targetName, { fetch = true, now = () => Date.now() } = {}) {
  const configuration = await candidateSettings(root, targetName);
  const { settings } = configuration;
  const { revisions, offline } = refSnapshot(root, [settings.source, settings.destination], fetch);
  const base = revisions.get(settings.destination);
  const source = revisions.get(settings.source);
  const runner = runnerIdentity();
  const time = now();
  const latest = new Set();
  const candidates = newest(readRecords(root, targetName, 'records').filter(item => item.kind === 'groundworks-candidate')).map(record => {
    const unavailable = sourceGaps(root, settings, record.candidate, base, source);
    if (offline) unavailable.push('Remote source and destination were not confirmed');
    const stale = [...unavailable, ...staleness(record, { ...configuration, base, runner, now: time })];
    const superseded = latest.has(record.range);
    if (superseded) stale.push('A later qualification superseded this record');
    else latest.add(record.range);
    if (record.verdict === 'eligible') stale.push(...decisionProofGaps(root, record), ...deferredProofGaps(root, targetName, record, configuration, time));
    const approval = newest(approvalsFor(root, targetName, record).map(item => ({ ...item, finished_at: item.approved_at })))[0] ?? null;
    const open = approval && Date.parse(approval.window_ends_at) > time;
    const held = record.verdict !== 'eligible' && sameConfiguration(record, configuration);
    let next;
    if (unavailable.length) next = 'Confirm the current source and destination before choosing a candidate';
    else if (superseded) next = 'Use the most recent qualification of this range';
    else if (held) next = 'Diagnose the failed or unknown conditions. Use candidate qualify --retry after an environmental failure';
    else if (stale.length) next = 'Requalify: candidate qualify --candidate <sha>';
    else if (open) next = 'Recheck with candidate check, then publish the exact revision';
    else next = 'Ask the owner to approve the exact range';
    return {
      range: record.range, candidate: record.candidate, base: record.base, commits: record.commits, verdict: record.verdict, deployment: record.deployment?.state,
      age_hours: Math.round((time - Date.parse(record.finished_at)) / HOUR * 10) / 10, expires_at: record.expires_at, run_ms: record.run_ms, queue_wait_ms: record.queue_wait_ms,
      not_passed: record.conditions.filter(item => item.state !== 'pass').map(item => `${item.id}: ${item.state} — ${item.reason}`),
      deferred_checks: record.deferred_checks, attention: record.attention, stale, approval: approval ? { by: approval.by, window_ends_at: approval.window_ends_at, open } : null, next,
    };
  });
  return { status: 'listed', destination: { ref: settings.destination, revision: base }, candidates, message: candidates.length ? `${candidates.length} recorded candidate(s); ${candidates.filter(item => !item.stale.length && item.verdict === 'eligible').length} can be approved or published now.` : 'No candidate is recorded yet.' };
}

function currentRecord(root, targetName, candidate, base) {
  return newest(readRecords(root, targetName, 'records').filter(sameRange(base, candidate)))[0] ?? null;
}

export async function approveCandidate(root, targetName, candidateRef, { by, reason, fetch = true, now = () => Date.now() } = {}) {
  if (typeof by !== 'string' || !by.trim() || typeof reason !== 'string' || !reason.trim()) throw new Error('An approval needs --by <name> and --reason <text> from the actual decision');
  const configuration = await candidateSettings(root, targetName);
  const { settings } = configuration;
  const { revisions, offline } = refSnapshot(root, [settings.source, settings.destination], fetch);
  if (offline) throw new Error('Approval needs a current observation of the remote source and destination');
  const candidate = observedCandidate(root, candidateRef, revisions);
  if (!candidate) throw new Error(`${candidateRef} does not resolve to a commit`);
  const base = revisions.get(settings.destination);
  const record = currentRecord(root, targetName, candidate, base);
  if (!record) throw new Error(`${range(base, candidate)} has no qualification; run candidate qualify first`);
  if (record.verdict !== 'eligible') throw new Error(`${range(base, candidate)} is ${record.verdict}; only an eligible qualification can be approved`);
  const approvedAt = now();
  const stale = [...sourceGaps(root, settings, candidate, base, revisions.get(settings.source)), ...proofGaps(root, targetName, record, configuration, base, approvedAt)];
  if (stale.length) throw new Error(stale.join('; '));
  const approval = {
    schema_version: 2, kind: 'groundworks-candidate-approval', target: targetName, base: record.base, candidate, record_id: record.id, record_finished_at: record.finished_at,
    by: by.trim(), reason: reason.trim(), approved_at: new Date(approvedAt).toISOString(),
    window_ends_at: new Date(Math.min(approvedAt + settings.publication_minutes * 60000, Date.parse(record.expires_at))).toISOString(),
    identity: 'Declared name; not authenticated.',
  };
  approval.file = writeRecord(root, targetName, 'approvals', `${stamp(new Date(approvedAt))}-${short(record.base)}-${short(candidate)}-${randomUUID()}`, approval);
  return { status: 'approved', approval, message: `Approval recorded for ${range(record.base, candidate)} by ${approval.by}; the publication window ends at ${approval.window_ends_at}.` };
}

// The recheck immediately before publication. It reuses the qualification and runs no checks.
export async function checkCandidate(root, targetName, candidateRef, { fetch = true, now = () => Date.now() } = {}) {
  const initial = await candidateSettings(root, targetName);
  const refs = [initial.settings.source, initial.settings.destination];
  const before = refSnapshot(root, refs, fetch);
  const candidate = observedCandidate(root, candidateRef, before.revisions);
  if (!candidate) throw new Error(`${candidateRef} does not resolve to a commit`);
  const deployment = deploymentState(root, initial.settings, candidate);
  const configuration = await candidateSettings(root, targetName);
  const { settings } = configuration;
  const after = refSnapshot(root, [settings.source, settings.destination], fetch);
  const base = after.revisions.get(settings.destination);
  const sourceTip = after.revisions.get(settings.source);
  const reasons = sourceGaps(root, settings, candidate, base, sourceTip);
  if (before.offline || after.offline) reasons.push('Remote source and destination must be confirmed online');
  if (before.revisions.get(initial.settings.source) !== sourceTip || before.revisions.get(initial.settings.destination) !== base) reasons.push('The source or destination moved during the deployment probe; check again');
  if (initial.policy_hash !== configuration.policy_hash || initial.definitions_digest !== configuration.definitions_digest) reasons.push('The governing gate policy or effective requirements changed during the deployment probe; check again');
  const time = now();
  const records = readRecords(root, targetName, 'records').filter(item => item.kind === 'groundworks-candidate' && item.candidate === candidate);
  const record = newest(records.filter(item => item.base === base))[0] ?? null;
  const qualified = newest(records.filter(item => item.base === base && item.verdict === 'eligible'))[0] ?? null;
  if (!qualified) {
    const moved = newest(records.filter(item => item.verdict === 'eligible'))[0];
    reasons.push(moved ? `The approved base ${short(moved.base)} is no longer the destination ${short(base)}; approve and qualify the new range` : `${range(base, candidate)} has no eligible qualification`);
  } else {
    if (record !== qualified) reasons.push(`A later qualification of ${range(base, candidate)} ended ${record.verdict}; diagnose it before publishing`);
    reasons.push(...proofGaps(root, targetName, qualified, configuration, base, time));
    const approval = newest(approvalsFor(root, targetName, qualified).map(item => ({ ...item, finished_at: item.approved_at })))[0];
    if (!approval) reasons.push(`No approval is recorded for ${range(base, candidate)}`);
    else if (!(Date.parse(approval.approved_at) <= time && Date.parse(approval.window_ends_at) > time)) reasons.push(`The publication window of the approval by ${approval.by} is not open; it ends at ${approval.window_ends_at}`);
  }
  if (deployment.state === 'not-confirmed') reasons.push(`The deployment of ${short(candidate)} is no longer confirmed: ${deployment.reason}`);
  const publishable = reasons.length === 0;
  return {
    status: publishable ? 'publishable' : 'refused', publishable, revision: publishable ? candidate : null, base, deployment: deployment.state,
    qualified_at: qualified?.finished_at ?? null, reasons,
    message: publishable ? `Publish exactly ${candidate} onto ${settings.destination} at ${base ?? '(first publication)'}; push with a lease on that base. Groundworks did not publish.` : `Do not publish ${short(candidate)}: ${reasons.join('; ')}.`,
    code: publishable ? 0 : 1,
  };
}

export async function commandCandidates(root, command, sub, id, flags = {}) {
  const target = flags.target ?? 'production';
  const fetch = !flags.offline;
  let result;
  if (sub === 'qualify') result = await qualifyCandidate(root, target, { candidate: flags.candidate, retry: Boolean(flags.retry), fetch });
  else if (sub === 'watch') result = await watchCandidates(root, target, { fetch });
  else if (sub === 'list') result = await listCandidates(root, target, { fetch });
  else if (sub === 'approve') result = await approveCandidate(root, target, id ?? flags.candidate, { by: flags.by, reason: flags.reason, fetch });
  else if (sub === 'check') result = await checkCandidate(root, target, id ?? flags.candidate, { fetch });
  else if (sub === 'nightly') result = await nightlyProofRun(root, target, { candidate: flags.candidate, fetch });
  else throw new Error('Use candidate qualify, watch, list, approve, check or nightly');
  const { code = 0, ...data } = result;
  return { data, code };
}
