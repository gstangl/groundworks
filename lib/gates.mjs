// Evaluate a project's declared conditions. Eligibility is evidence about a
// target, not authorization to publish, deploy, or make a business decision.
import { existsSync, readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';
import { loadRegister, contractsStatus, levelIndex, registerKind, treeState, expired, checkContracts } from './contracts.mjs';
import { checkSpecs } from './specs.mjs';
import { confinedPath, resolveReference } from './references.mjs';
import { digest, validSnapshot, sourceSnapshot } from './evidence.mjs';
import { gitHead } from './paths.mjs';
import { finding } from './report.mjs';

export const GATES_FILE = 'groundworks/gates.json';
const ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function loadGates(root, contracts = []) {
  const findings = [];
  let policy = null;
  let policy_hash = null;
  try {
    const path = confinedPath(root, GATES_FILE);
    if (!existsSync(path)) return { policy, policy_hash, findings, present: false };
    const text = readFileSync(path, 'utf8');
    policy_hash = digest(text);
    policy = JSON.parse(text);
    if (![1, 2].includes(policy.schema_version) || !policy.targets || typeof policy.targets !== 'object' || Array.isArray(policy.targets)) throw new Error('expected schema_version 1 or 2 and a targets object');
    const ids = new Set(contracts.filter(item => registerKind(item) === 'contract').map(item => item.id));
    const checkIds = new Set(contracts.filter(item => registerKind(item) === 'check').map(item => item.id));
    for (const [name, target] of Object.entries(policy.targets)) {
      if (!ID.test(name)) throw new Error(`invalid target name: ${name}`);
      if (!target || typeof target !== 'object' || Array.isArray(target)) throw new Error(`${name}: target must be an object`);
      if (policy.schema_version === 2) {
        if (!['staging', 'production', 'custom'].includes(target.stage)) throw new Error(`${name}: stage must be staging, production or custom`);
        target.contracts ??= [];
        target.checks ??= [];
        if (!Array.isArray(target.checks)) throw new Error(`${name}: checks must be a list`);
        const seenChecks = new Set();
        for (const check of target.checks) {
          if (!checkIds.has(check?.id) || seenChecks.has(check.id)) throw new Error(`${name}: unknown or duplicate check ${check?.id}`);
          seenChecks.add(check.id);
          if (!['advisory', 'material', 'critical'].includes(check.severity) || typeof check.blocking !== 'boolean') throw new Error(`${name}: check ${check.id} needs explicit severity and blocking`);
          if (check.severity === 'advisory' && check.blocking) throw new Error(`${name}: advisory check ${check.id} cannot block`);
          if ((check.severity === 'critical' || (target.stage === 'production' && check.severity === 'material')) && !check.blocking) throw new Error(`${name}: ${check.severity} check ${check.id} must block this target`);
        }
        if (target.exceptions !== undefined && !Array.isArray(target.exceptions)) throw new Error(`${name}: exceptions must be a list`);
        const seenExceptions = new Set();
        for (const exception of target.exceptions ?? []) {
          const check = target.checks.find(item => item.id === exception?.id);
          if (!check || check.severity !== 'material' || !check.blocking || typeof exception.by !== 'string' || !exception.by.trim() || seenExceptions.has(exception.id)) throw new Error(`${name}: exceptions require a unique blocking material check and a named authorizer`);
          seenExceptions.add(exception.id);
          confinedPath(root, exception.file);
        }
      }
      if (!Array.isArray(target.contracts) || (policy.schema_version === 1 && !target.contracts.length) || new Set(target.contracts).size !== target.contracts.length) throw new Error(`${name}: contracts must be a ${policy.schema_version === 1 ? 'nonempty ' : ''}list of unique IDs`);
      for (const id of target.contracts) if (!ids.has(id)) throw new Error(`${name}: unknown contract ${id}`);
      if (policy.schema_version === 2 && target.stage === 'production') target.contracts = [...new Set([...target.contracts, ...ids])].sort();
      if (policy.schema_version === 2 && !target.contracts.length && !target.checks.length && !target.approvals?.length) throw new Error(`${name}: a gate must declare at least one condition`);
      if (!['checked_locally', 'reproduced_in_ci'].includes(target.level)) throw new Error(`${name}: level must be checked_locally or reproduced_in_ci`);
      if (target.approvals !== undefined && !Array.isArray(target.approvals)) throw new Error(`${name}: approvals must be a list`);
      const seen = new Set([...target.contracts, ...(target.checks ?? []).map(check => check.id), 'evidence-subject', 'coverage', 'target']);
      for (const approval of target.approvals ?? []) {
        if (!approval || !ID.test(approval.id) || typeof approval.by !== 'string' || !approval.by.trim() || seen.has(approval.id)) throw new Error(`${name}: approvals need unique IDs and a named decision maker (by)`);
        seen.add(approval.id);
        confinedPath(root, approval.file);
      }
    }
  } catch (error) { findings.push(finding('fail', 'gates', error.message, { file: GATES_FILE })); }
  return { policy, policy_hash, findings, present: true };
}

export async function checkGates(root) {
  const { contracts, error } = await loadRegister(root);
  if (error) return [];
  return loadGates(root, contracts).findings;
}

export async function evaluateGate(root, targetName, { evidence, write = false } = {}) {
  const { contracts, error } = await loadRegister(root);
  if (error) throw new Error(error);
  const config = loadGates(root, contracts);
  if (config.findings.length) throw new Error(config.findings.map(item => item.message).join('; '));
  const target = config.policy?.targets?.[targetName];
  if (config.policy?.schema_version === 2) return evaluateTarget(root, targetName, config, contracts, { evidence, write });
  const revision = gitHead(root);
  const conditions = [];
  let status = null;
  if (!target) conditions.push({ id: 'target', state: 'unknown', reason: `No declared gate target ${targetName}` });
  else {
    let input = evidence;
    if (typeof input === 'string') input = JSON.parse(readFileSync(confinedPath(root, input, { mustExist: true }), 'utf8'));
    status = await contractsStatus(root, { evidence: input });
    const exact = status.evidence?.schema_version === 2 && validSnapshot(status.evidence?.sources);
    if (!exact) conditions.push({ id: 'evidence-subject', state: 'unknown', reason: 'A version 2 execution record with specification hashes is required' });
    if (status.evidence?.selection_complete === false) conditions.push({ id: 'coverage', state: 'unknown', reason: 'The selection has unknown coverage or omitted context' });
    for (const id of target.contracts) {
      const row = status.contracts.find(item => item.id === id);
      let state = 'unknown';
      let reason = row?.state ?? 'missing';
      if (row?.current && row.last_result === 'failed') state = 'fail';
      else if (exact && row?.current && row.state === 'passed' && levelIndex(row.level) >= levelIndex(target.level)) {
        state = 'pass'; reason = row.reuse_note ?? row.level;
        if (target.level === 'reproduced_in_ci' && (!status.evidence.ci_run?.sha || status.ci_subject_mismatch)) {
          state = 'unknown'; reason = 'CI must identify the checked code revision';
        }
      }
      conditions.push({ id, kind: 'contract', state, reason });
    }
    for (const expected of target.approvals ?? []) {
      let state = 'unknown';
      let reason = 'Decision has not been recorded';
      try {
        const path = confinedPath(root, expected.file);
        if (existsSync(path)) {
          const record = JSON.parse(readFileSync(path, 'utf8'));
          if (record.schema_version !== 1 || record.target !== targetName || record.id !== expected.id || record.by !== expected.by || !revision || record.revision !== revision || record.policy_hash !== config.policy_hash || !Number.isFinite(Date.parse(record.decided_at)) || !record.reason?.trim()) reason = 'Decision does not identify this target, revision, policy and decision maker';
          else if (record.decision === 'approved') { state = 'pass'; reason = `Recorded approval by ${expected.by}; identity is not authenticated`; }
          else if (record.decision === 'rejected') { state = 'fail'; reason = record.reason; }
        }
      } catch (error) { reason = `Decision cannot be read: ${error.message}`; }
      conditions.push({ id: expected.id, kind: 'approval', state, reason, file: expected.file });
    }
  }
  const verdict = conditions.some(item => item.state === 'fail') ? 'blocked' : conditions.some(item => item.state === 'unknown') ? 'unknown' : 'eligible';
  const result = { schema_version: 1, target: targetName, verdict, revision, policy_hash: config.policy_hash, evidence_run: status?.evidence?.run_id ?? null, selection_id: status?.evidence?.selection_id ?? null, conditions, evaluated_at: new Date().toISOString(), meaning: 'Declared conditions only; no deployment, publication or human acceptance is implied.' };
  if (write) {
    result.file = `.groundworks/evidence/gates/${randomUUID()}.json`;
    const path = confinedPath(root, result.file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, `${JSON.stringify(result, null, 2)}\n`, { flag: 'wx' });
  }
  return result;
}

// This is the entire release-decision rule. Classification and human authority
// come from the declared project policy, never from an inferred failure label.
// A waiver changes disposition only; it does not turn a failed check green.
export function decideGate(conditions) {
  const required = conditions.filter(item => item.blocking !== false && item.disposition !== 'waived');
  return required.some(item => item.state === 'fail') ? 'blocked'
    : required.some(item => item.state !== 'pass') ? 'unknown' : 'eligible';
}

function readDecision(root, expected, subject, { exception = false, manual = false } = {}) {
  let record;
  try {
    const path = confinedPath(root, expected.file);
    if (!existsSync(path)) return { state: 'unknown', reason: 'Decision has not been recorded' };
    record = JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) { return { state: 'unknown', reason: `Decision cannot be read: ${error.message}` }; }
  const time = Date.parse(record.decided_at);
  if (record.schema_version !== 1 || record.id !== expected.id || record.by !== expected.by ||
      !subject.revision || subject.tree_state !== 'clean' || record.target !== subject.target ||
      record.revision !== subject.revision || record.policy_hash !== subject.policy_hash ||
      record.sources_digest !== subject.sources_digest || !Number.isFinite(time) || time > Date.now() + 300000 ||
      typeof record.reason !== 'string' || !record.reason.trim()) {
    return { state: 'unknown', reason: 'Decision does not identify this clean revision, sources, target, policy and decision maker' };
  }
  if (exception && (typeof record.accepted_consequence !== 'string' || !record.accepted_consequence.trim() || typeof record.review_trigger !== 'string' || !record.review_trigger.trim())) {
    return { state: 'unknown', reason: 'Exception needs an accepted consequence and a review trigger' };
  }
  if (manual) {
    try {
      if (!Array.isArray(record.evidence) || !record.evidence.length) throw new Error('name at least one evidence reference');
      for (const reference of record.evidence) {
        if (typeof reference !== 'string' || !reference.trim()) throw new Error('references must be nonempty strings');
        if (/^https:\/\//i.test(reference)) new URL(reference); // External availability is not checked offline.
        else resolveReference(root, reference);
      }
    } catch (error) { return { state: 'unknown', reason: `Manual proof is incomplete: ${error.message}` }; }
  }
  if (record.decision === 'rejected') return { state: 'fail', reason: record.reason, record };
  if (expired(record.decided_at, expected.cadence)) return { state: 'unknown', reason: 'The recorded decision is past its declared cadence', record };
  if (record.decision !== 'approved') return { state: 'unknown', reason: 'Decision must be explicitly approved or rejected' };
  return { state: 'pass', reason: `Recorded approval by ${expected.by}; identity is not authenticated`, record };
}

async function evaluateTarget(root, targetName, config, entries, { evidence, write }) {
  const invalid = [...await checkContracts(root), ...checkSpecs(root, entries)].filter(item => item.level === 'fail');
  if (invalid.length) throw new Error(invalid.map(item => item.message).join('; '));
  const target = config.policy.targets[targetName];
  const snapshot = sourceSnapshot(root, entries);
  const subject = { target: targetName, revision: gitHead(root), tree_state: treeState(root), policy_hash: config.policy_hash, sources_digest: snapshot.digest };
  let input = evidence;
  if (typeof input === 'string') input = JSON.parse(readFileSync(confinedPath(root, input, { mustExist: true }), 'utf8'));
  const status = await contractsStatus(root, { evidence: input });
  const conditions = [];
  if (!target) conditions.push({ id: 'target', state: 'unknown', blocking: true, reason: `No declared gate target ${targetName}` });
  else {
    const definitions = [
      ...target.contracts.map(id => ({ id, kind: 'contract', severity: 'critical', blocking: true })),
      ...target.checks.map(check => ({ ...check, kind: 'check' })),
    ];
    const exact = status.evidence?.schema_version === 2 && validSnapshot(status.evidence?.sources);
    for (const definition of definitions) {
      const entry = entries.find(item => item.id === definition.id);
      const row = status.contracts.find(item => item.id === definition.id);
      let state = 'unknown';
      let reason = row?.state ?? 'missing';
      let decision;
      if (entry.harness.kind === 'manual') {
        decision = readDecision(root, { ...entry.harness, id: entry.id, cadence: entry.cadence }, subject, { manual: true });
        ({ state, reason } = decision);
      } else if (row?.current && row.last_result === 'failed') state = 'fail';
      else if (exact && row?.current && row.state === 'passed' && levelIndex(row.level) >= levelIndex(target.level)) {
        state = 'pass'; reason = row.reuse_note ?? row.level;
        if (target.level === 'reproduced_in_ci' && (!status.evidence.ci_run?.sha || status.ci_subject_mismatch)) {
          state = 'unknown'; reason = 'CI must identify the checked code revision';
        }
      }
      if (entry.harness.kind === 'command' && status.evidence?.selection_complete === false) {
        state = 'unknown'; reason = 'The execution selection has unknown coverage or omitted context';
      }
      if (row?.reused && target.stage === 'production') {
        state = 'unknown'; reason = 'Production requires execution on the exact candidate revision';
      }
      // A Turborepo cache replay, or an unattributed one, is not execution of this candidate.
      if (state === 'pass' && row && Object.hasOwn(row, 'turbo_replayed') && row.turbo_replayed !== 0 && target.stage === 'production') {
        state = 'unknown'; reason = row.turbo_replayed === null ? 'Production requires execution; Turborepo replays of this check could not be attributed' : `Production requires execution; ${row.turbo_replayed} workspace task(s) were replayed from the Turborepo cache`;
      }
      const condition = { ...definition, state, reason, disposition: definition.blocking ? 'required' : 'advisory', ...(decision?.record ? { decision: decision.record, file: entry.harness.file } : {}) };
      const expected = target.exceptions?.find(item => item.id === definition.id);
      if (expected && state !== 'pass') {
        const exception = readDecision(root, expected, subject, { exception: true });
        condition.exception = { state: exception.state, reason: exception.reason, file: expected.file, ...(exception.record ? { record: exception.record } : {}) };
        if (exception.state === 'pass') condition.disposition = 'waived';
      }
      conditions.push(condition);
    }
    for (const expected of target.approvals ?? []) {
      const decision = readDecision(root, expected, subject);
      conditions.push({ id: expected.id, kind: 'approval', severity: 'critical', blocking: true, disposition: 'required', state: decision.state, reason: decision.reason, file: expected.file, ...(decision.record ? { decision: decision.record } : {}) });
    }
  }
  const result = { schema_version: 2, ...subject, stage: target?.stage ?? null, verdict: decideGate(conditions), evidence_run: status.evidence?.run_id ?? null, selection_id: status.evidence?.selection_id ?? null, conditions, evaluated_at: new Date().toISOString(), meaning: 'Declared conditions only; no deployment, publication or human acceptance is implied. Failures remain failures when advisory or explicitly excepted.' };
  if (write) {
    result.file = `.groundworks/evidence/gates/${randomUUID()}.json`;
    const path = confinedPath(root, result.file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, `${JSON.stringify(result, null, 2)}\n`, { flag: 'wx' });
  }
  return result;
}
