// User-facing assurance journeys, built on the same registers and gate engine
// used by status. No second rule ledger or model runtime lives here.
import { existsSync, lstatSync, mkdirSync, readFileSync, readlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { checkContracts, loadRegister, registerKind, runContracts, treeState } from './contracts.mjs';
import { checkSpecs, loadSpecs } from './specs.mjs';
import { prepareContext } from './context.mjs';
import { loadGates, evaluateGate } from './gates.mjs';
import { digest, resolveSelection, sourceSnapshot } from './evidence.mjs';
import { confinedPath } from './references.mjs';
import { gitHead } from './paths.mjs';
import { boundedInteger } from './assurance-process.mjs';
import { testMethod } from './assurance-methods.mjs';
import { exportEvidence, importEvidence, inspectEvidence, replayEvidence } from './assurance-evidence.mjs';
import { affectedBy, forgetObservation, inputState, tracingSupport } from './observed-inputs.mjs';

function workingSubject(root) {
  const result = spawnSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: root, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
  if (result.status !== 0 || !gitHead(root)) throw new Error('An executable test plan requires an identifiable Git revision');
  const files = [...new Set(result.stdout.split('\0').filter(Boolean))].sort().map(file => {
    // A tracked symlink is source text (its destination string), not a file to
    // follow. Declared method and contract artifacts still reject symlinks.
    const parent = dirname(file);
    if (parent !== '.') confinedPath(root, parent, { allowDirectory: true });
    const local = join(root, file);
    let stat;
    try { stat = lstatSync(local); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (stat?.isSymbolicLink()) return { file, hash: digest(readlinkSync(local)), mode: stat.mode, kind: 'symlink' };
    const path = confinedPath(root, file);
    return { file, hash: existsSync(path) ? digest(readFileSync(path)) : null, mode: stat?.mode ?? null };
  });
  return { revision: gitHead(root), tree_state: treeState(root), working_files_digest: digest(files) };
}

function planIdentity(plan) {
  const { plan_id, file, created_at, ...identity } = plan;
  return digest(identity);
}

export async function createTestPlan(root, flags = {}) {
  if (flags.selection && (flags.feature || flags['changed-from'] || flags.file || flags.resume)) throw new Error('Choose a saved --selection or context selectors');
  const { contracts, error } = await loadRegister(root);
  if (error) throw new Error(error);
  const invalid = [...await checkContracts(root), ...checkSpecs(root, contracts)].filter(item => item.level === 'fail');
  if (invalid.length) throw new Error(invalid.map(item => item.message).join('; '));
  let selection = null;
  if (flags.selection) selection = resolveSelection(root, flags.selection, contracts);
  else if (flags.feature || flags['changed-from'] || flags.file || flags.resume) {
    selection = prepareContext(root, { contracts, ...(flags.feature ? { feature: flags.feature } : {}),
      ...(flags['changed-from'] ? { changedFrom: flags['changed-from'] } : {}),
      ...(flags.file ? { files: Array.isArray(flags.file) ? flags.file : [flags.file] } : {}), ...(flags.resume ? { resume: flags.resume } : {}) });
    if (selection.findings.some(item => item.level === 'fail')) throw new Error(selection.findings.filter(item => item.level === 'fail').map(item => item.message).join('; '));
  }
  const ids = new Set(selection ? [...selection.contract_ids, ...(selection.check_ids ?? [])] : flags.target ? [] : contracts.map(entry => entry.id));
  const reasons = Object.fromEntries([...ids].map(id => [id, [selection ? 'selected by feature/context mapping' : 'full registered check set']]));
  const add = (id, reason) => { ids.add(id); reasons[id] ??= []; if (!reasons[id].includes(reason)) reasons[id].push(reason); };
  const specs = loadSpecs(root);
  for (const id of [...(specs.manifest?.required_contracts ?? []), ...(specs.manifest?.required_checks ?? [])]) add(id, 'required project check');
  let policyHash = null;
  if (flags.target) {
    const gates = loadGates(root, contracts);
    if (gates.findings.length) throw new Error(gates.findings.map(item => item.message).join('; '));
    const target = gates.policy?.targets?.[flags.target];
    if (!target) throw new Error(`Unknown declared gate target: ${flags.target}`);
    policyHash = gates.policy_hash;
    for (const id of [...target.contracts, ...(target.checks ?? []).map(item => item.id)]) add(id, `condition of target ${flags.target}`);
  }
  const selected = contracts.filter(entry => ids.has(entry.id));
  // Affected selection narrows execution to checks whose observed inputs
  // changed. It is local feedback and cannot stand in for a target's proof.
  const touching = flags.touching === undefined ? [] : Array.isArray(flags.touching) ? flags.touching : [flags.touching];
  if ((flags.shadow || touching.length) && !flags.affected) throw new Error('--shadow and --touching belong to --affected');
  if (flags.affected && flags.target) throw new Error('--affected selects local feedback and cannot evaluate a target; run the target without it');
  let affected = null;
  if (flags.affected) {
    for (const path of touching) confinedPath(root, path);
    const support = tracingSupport();
    const state = inputState(root);
    const commands = new Map();
    const decide = command => { if (!commands.has(command)) commands.set(command, support.supported ? affectedBy(root, command, state, { touching }) : { affected: true, reasons: [support.reason], record: null }); return commands.get(command); };
    const decisions = selected.filter(entry => entry.harness.kind === 'command').map(entry => ({ id: entry.id, command: entry.harness.run, ...decide(entry.harness.run) }));
    affected = { supported: support.supported, shadow: Boolean(flags.shadow), touching,
      run: decisions.filter(item => item.affected).map(item => ({ id: item.id, reasons: item.reasons, ...(item.omitted_reasons ? { omitted_reasons: item.omitted_reasons } : {}) })),
      unaffected: decisions.filter(item => !item.affected).map(item => ({ id: item.id, command: item.command, record: item.record.digest, observed_revision: item.record.revision, observed_at: item.record.observed_at, duration_ms: item.record.duration_ms })),
      meaning: 'Unaffected checks passed before on byte-identical observed inputs and are not executed. They are not evidence for this subject; a target, release or CI run executes them.' };
  }
  const skipped = new Set(affected && !affected.shadow ? affected.unaffected.map(item => item.id) : []);
  const plan = { schema_version: 1, kind: 'groundworks-test-plan', subject: workingSubject(root), sources: sourceSnapshot(root, selected, selection),
    target: flags.target ?? null, policy_hash: policyHash, selection,
    coverage: { mode: flags.target ? 'declared-target' : selection ? 'affected' : 'registered',
      registered: contracts.length, selected: selected.map(entry => entry.id),
      omitted: contracts.filter(entry => !ids.has(entry.id)).map(entry => ({ id: entry.id, reason: 'outside the declared target or selected feature scope' })),
      non_executable: selected.filter(entry => entry.harness.kind !== 'command').map(entry => ({ id: entry.id, kind: entry.harness.kind })),
      meaning: 'Declared coverage only; no plan executes tests, reuses proof or establishes exhaustive application coverage.' },
    ...(affected ? { affected } : {}),
    checks: selected.filter(entry => !skipped.has(entry.id)).map(entry => ({ id: entry.id, kind: registerKind(entry), harness: entry.harness, reasons: reasons[entry.id] })),
    limits: { timeout_ms: boundedInteger(flags['timeout-ms'], 300000, 'timeout-ms'), retries: boundedInteger(flags.retries, 0, 'retries', { min: 0, max: 10 }), jobs: boundedInteger(flags.jobs, 1, 'jobs', { max: 8 }) },
    meaning: 'Selection follows declared mappings and target conditions. Manual decisions are not executed; unknown coverage remains visible.' };
  return { ...plan, plan_id: planIdentity(plan), created_at: new Date().toISOString() };
}

export function saveTestPlan(root, plan, output) {
  const file = output ?? `.groundworks/evidence/plans/${plan.plan_id}.json`;
  const path = confinedPath(root, file);
  mkdirSync(dirname(path), { recursive: true });
  if (existsSync(path)) {
    const existing = JSON.parse(readFileSync(path, 'utf8'));
    if (existing.plan_id !== plan.plan_id || planIdentity(existing) !== plan.plan_id) throw new Error('A different or modified plan already exists at the output path');
  } else writeFileSync(path, `${JSON.stringify(plan, null, 2)}\n`, { flag: 'wx' });
  return { ...plan, file };
}

function affectedSummary(plan, evidence) {
  const results = new Map((evidence?.results ?? []).map(item => [item.id, item]));
  const predicted = plan.affected.unaffected;
  return { supported: plan.affected.supported, shadow: plan.affected.shadow, selected: plan.affected.run.length + predicted.length, affected: plan.affected.run.length, unaffected: predicted.length,
    // Each command counts once, however many checks share it.
    skipped_ms: plan.affected.shadow ? 0 : [...new Map(predicted.map(item => [item.command, item.duration_ms ?? 0])).values()].reduce((sum, value) => sum + value, 0),
    escapes: plan.affected.shadow ? predicted.filter(item => results.has(item.id) && results.get(item.id).result !== 'passed').map(item => ({ id: item.id, command: item.command, record: item.record })) : [],
    meaning: plan.affected.meaning };
}

function affectedText(plan, evidence, summary = affectedSummary(plan, evidence)) {
  const results = new Map((evidence?.results ?? []).map(item => [item.id, item]));
  const line = item => `  ${evidence ? `${results.get(item.id)?.result ?? 'not executed'}: ` : ''}${item.id} — ${item.reasons.join('; ')}${item.omitted_reasons ? `; ${item.omitted_reasons} more` : ''}`;
  return [
    ...(plan.affected.supported ? [] : ['Input observation is unavailable here, so every selected check runs.']),
    `Affected: ${summary.affected} of ${summary.selected} selected command checks${plan.affected.touching.length ? ` (assuming changes to ${plan.affected.touching.join(', ')})` : ''}.`,
    ...plan.affected.run.map(line),
    `Unaffected, ${plan.affected.shadow ? 'executed anyway to check the prediction' : 'not executed'}: ${summary.unaffected}${summary.skipped_ms ? ` (about ${Math.round(summary.skipped_ms / 1000)} s of earlier execution)` : ''}.`,
    ...(summary.escapes.length ? [`Disproved predictions, records removed: ${summary.escapes.map(item => item.id).join(', ')}`] : plan.affected.shadow && evidence ? ['Every predicted-unaffected check passed.'] : []),
    plan.affected.meaning,
    'Not observed: files outside the repository, environment variables, time and network. --shadow executes the unaffected checks too and removes disproved records.',
  ].join('\n');
}

export async function inspectTestPlan(root, input) {
  if (typeof input !== 'string' || !input) throw new Error('A test plan ID or repository-relative JSON file is required');
  const file = input.endsWith('.json') ? input : `.groundworks/evidence/plans/${input}.json`;
  const plan = JSON.parse(readFileSync(confinedPath(root, file, { mustExist: true }), 'utf8'));
  if (plan.schema_version !== 1 || plan.kind !== 'groundworks-test-plan' || planIdentity(plan) !== plan.plan_id) throw new Error('Test plan identity is invalid or its contents changed');
  const current = await createTestPlan(root, { ...(plan.selection ? { selection: plan.selection } : {}), ...(plan.target ? { target: plan.target } : {}),
    ...(plan.affected ? { affected: true, ...(plan.affected.shadow ? { shadow: true } : {}), ...(plan.affected.touching.length ? { touching: plan.affected.touching } : {}) } : {}),
    'timeout-ms': plan.limits.timeout_ms, retries: plan.limits.retries, jobs: plan.limits.jobs });
  return { schema_version: 1, plan, file, current: current.plan_id === plan.plan_id,
    reason: current.plan_id === plan.plan_id ? 'Exact source subject, selection, commands and policy still match' : 'Plan is stale; prepare a new plan for the changed subject' };
}

export async function executeTestPlan(root, flags = {}) {
  let plan;
  if (flags['plan-file']) {
    const inspected = await inspectTestPlan(root, flags['plan-file']);
    if (!inspected.current) throw new Error(inspected.reason);
    plan = inspected.plan;
    if (flags.target && flags.target !== plan.target) throw new Error('The requested target differs from the saved test plan');
    if (flags.feature || flags.selection || flags['changed-from'] || flags.file || flags.resume) throw new Error('A saved plan cannot be combined with different selectors');
  } else plan = await createTestPlan(root, flags);
  if (flags.affected && !plan.affected) throw new Error('The saved test plan was prepared without --affected');
  const executable = plan.checks.filter(item => item.harness.kind === 'command');
  if (plan.affected && !executable.length) {
    return { schema_version: 1, plan_id: plan.plan_id, evidence: null, gate: null, affected: affectedSummary(plan, null),
      summary: { executed: 0, passed: 0, failed: 0, not_executed: plan.checks.map(item => ({ id: item.id, kind: item.harness.kind })) }, result: 'passed',
      text: affectedText(plan, null) };
  }
  const evidence = await runContracts(root, { selection: plan.selection, ids: plan.checks.map(item => item.id), planId: plan.plan_id, observe: Boolean(plan.affected?.supported), exact: Boolean(plan.target),
    timeoutMs: flags['timeout-ms'] ?? plan.limits.timeout_ms, retries: flags.retries ?? plan.limits.retries, jobs: flags.jobs ?? plan.limits.jobs });
  if (plan.affected) {
    const summary = affectedSummary(plan, evidence);
    // A predicted-unaffected check that fails disproves its record.
    for (const escape of summary.escapes) forgetObservation(root, { command: escape.command, digest: escape.record });
    const failed = evidence.results.filter(item => item.result !== 'passed');
    return { schema_version: 1, plan_id: plan.plan_id, evidence, gate: null, affected: summary,
      summary: { executed: evidence.results.length, passed: evidence.results.length - failed.length, failed: failed.length,
        not_executed: plan.checks.filter(item => !evidence.results.some(result => result.id === item.id)).map(item => ({ id: item.id, kind: item.harness.kind })) },
      result: failed.length || summary.escapes.length ? 'failed' : 'passed', text: affectedText(plan, evidence, summary) };
  }
  const gate = plan.target ? await evaluateGate(root, plan.target, { evidence, write: true }) : null;
  return { schema_version: 1, plan_id: plan.plan_id, evidence, gate,
    summary: { executed: evidence.results.length, passed: evidence.results.filter(item => item.result === 'passed').length,
      failed: evidence.results.filter(item => item.result !== 'passed').length, not_executed: plan.checks.filter(item => !evidence.results.some(result => result.id === item.id)).map(item => ({ id: item.id, kind: item.harness.kind })) },
    result: gate ? gate.verdict === 'eligible' ? 'passed' : 'failed' : evidence.results.some(item => item.result !== 'passed') ? 'failed' : 'passed' };
}

export async function commandAssurance(root, command, sub, id, flags = {}) {
  try {
    let data;
    let failed = false;
    if (command === 'test') {
      if (sub === 'plan') { data = await createTestPlan(root, flags); if (flags.write || flags.output) data = saveTestPlan(root, data, flags.output); if (data.affected) data = { ...data, text: [affectedText(data, null), ...(data.file ? [`Saved ${data.file}`] : [])].join('\n') }; }
      else if (sub === 'run') { data = await executeTestPlan(root, flags); failed = data.result !== 'passed'; }
      else if (sub === 'explain') { data = await inspectTestPlan(root, id ?? flags['plan-file']); failed = !data.current; }
      else throw new Error('Use test plan, test run or test explain <plan>');
    } else if (command === 'method') {
      if (!['test', 'compare'].includes(sub) || !id) throw new Error('Use method test <id> or method compare <id> --results <file>');
      if (sub === 'compare' && !flags.results) throw new Error('method compare requires --results <file>');
      if (sub === 'test' && flags.results) throw new Error('Use method compare for supplied results');
      data = await testMethod(root, id, flags); failed = data.result !== 'passed';
    } else if (command === 'evidence') {
      if (sub === 'show' || sub === 'verify') { data = inspectEvidence(root, id); failed = sub === 'verify' && (!data.sources_match || !data.revision_matches); }
      else if (sub === 'export') data = exportEvidence(root, id, flags.output);
      else if (sub === 'import') { if (!id) throw new Error('evidence import requires a bundle file'); data = importEvidence(root, id); }
      else if (sub === 'replay') { data = await replayEvidence(root, id, flags); failed = !data.ready || (data.executed && (data.result.result === 'failed' || data.result.results?.some(item => item.result !== 'passed'))); }
      else throw new Error('Use evidence show, verify, export, import or replay');
    } else throw new Error(`Unknown assurance command: ${command}`);
    return { data, code: failed ? 1 : 0 };
  } catch (error) { return { data: { schema_version: 1, error: error.message }, code: 1 }; }
}
