// Derived rule-to-code-to-proof views. Mappings explain declarations; only
// exact execution evidence can confirm a check, never the business meaning.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { loadSpecs, checkSpecs, listRepositoryFiles, matchesPath } from './specs.mjs';
import { loadRegister, contractsStatus, registerKind } from './contracts.mjs';
import { loadMethods } from './methods.mjs';
import { loadGates, evaluateGate } from './gates.mjs';
import { prepareContext } from './context.mjs';
import { confinedPath } from './references.mjs';
import { loadTicket } from './tickets.mjs';

export const list = value => value === undefined ? [] : Array.isArray(value) ? value : [value];
const unique = values => [...new Set(values)].sort();

export function projectTickets(root) {
  const directory = confinedPath(root, 'docs/tickets', { allowDirectory: true });
  if (!existsSync(directory)) return { tickets: [], findings: [] };
  const tickets = [], findings = [];
  for (const entry of readdirSync(directory).filter(file => file.endsWith('.md')).sort()) {
    try { tickets.push(loadTicket(root, `docs/tickets/${entry}`)); }
    catch (error) { findings.push({ level: 'fail', area: 'tickets', file: `docs/tickets/${entry}`, message: error.message }); }
  }
  return { tickets, findings };
}

export async function projectModel(root, { evidence, target } = {}) {
  const specs = loadSpecs(root);
  const loaded = await loadRegister(root);
  const contracts = loaded.contracts ?? [];
  const findings = [...checkSpecs(root, contracts)];
  if (loaded.error) findings.push({ level: 'fail', area: 'contracts', message: loaded.error });
  let status = { contracts: [], evidence: null };
  if (typeof evidence === 'string') evidence = JSON.parse(readFileSync(confinedPath(root, evidence, { mustExist: true }), 'utf8'));
  if (!loaded.error) {
    try { status = await contractsStatus(root, { evidence }); }
    catch (error) { findings.push({ level: 'fail', area: 'evidence', message: error.message }); }
  }
  const methods = loadMethods(root);
  const policy = loadGates(root, contracts);
  findings.push(...policy.findings);
  const targets = target ? [target] : Object.keys(policy.policy?.targets ?? {}).sort();
  const gates = [];
  for (const name of targets) {
    try { gates.push(await evaluateGate(root, name, { evidence })); }
    catch (error) { gates.push({ target: name, verdict: 'unknown', conditions: [], error: error.message }); }
  }
  const work = projectTickets(root);
  findings.push(...work.findings);
  return { specs, contracts, status, methods, gates, tickets: work.tickets, findings };
}

function checkProof(entry, model) {
  const row = model.status.contracts.find(item => item.id === entry.id);
  const record = model.status.evidence?.results?.find(item => item.id === entry.id);
  const state = row?.current && row.state === 'failed' ? 'failed'
    : row?.current && row.state === 'passed' ? 'current'
      : row?.state === 'stale' || record ? 'stale' : 'unexecuted';
  return { id: entry.id, kind: registerKind(entry), requirement_id: entry.requirement_id ?? null,
    defined_in: entry.defined_in, harness: entry.harness, sources: entry.sources ?? [], lane: entry.lane ?? null,
    state, current: Boolean(row?.current), level: row?.level ?? 'declared', last_result: row?.last_result ?? null,
    reason: entry.harness?.kind !== 'command' ? `${entry.harness?.kind ?? 'unknown'} obligation; no command execution confirmation` : row?.state ?? 'no recorded execution',
    evidence: record ? { run_id: model.status.evidence.run_id ?? null, revision: model.status.evidence.revision ?? null,
      file: model.status.evidence.run_file ?? null, checked_at: record.checked_at ?? model.status.evidence.checked_at ?? null,
      result: record.result, exit_code: record.exit_code ?? null, stdout: record.stdout ?? record.stdout_tail ?? '', stderr: record.stderr ?? record.stderr_tail ?? '',
      stdout_file: record.stdout_file ?? null, stderr_file: record.stderr_file ?? null, stdout_sha256: record.stdout_sha256 ?? null, stderr_sha256: record.stderr_sha256 ?? null } : null };
}

function requirementRow(requirement, model) {
  const checks = model.contracts.filter(entry => entry.requirement_id === requirement.id).map(entry => checkProof(entry, model));
  const invalid = model.findings.filter(item => item.level === 'fail' &&
    (item.file === requirement.spec || checks.some(check => item.message.includes(`"${check.id}"`))));
  const state = !checks.length ? 'unlinked' : checks.some(check => check.state === 'failed') ? 'failed'
    : checks.some(check => check.state === 'unexecuted') ? 'unexecuted'
      : invalid.length || requirement.status !== 'accepted' || checks.some(check => check.state === 'stale') ? 'stale' : 'current';
  return { ...requirement, state, checks, findings: invalid,
    meaning: state === 'current' ? 'Linked checks currently confirm their declared execution; business correctness and reviewer independence are not established.'
      : state === 'unlinked' ? 'No check or contract names this requirement ID.'
        : requirement.status !== 'accepted' ? 'Draft intent has no acceptance decision.' : `Requirement evidence is ${state}.` };
}

export function coverageFromModel(model, { feature } = {}) {
  const selected = list(feature);
  for (const id of selected) if (!model.specs.features.some(item => item.id === id)) throw new Error(`unknown feature: ${id}`);
  const requirements = model.specs.requirements.filter(item => !selected.length || selected.includes(item.feature_id)).map(item => requirementRow(item, model));
  const counts = Object.fromEntries(['unlinked', 'unexecuted', 'stale', 'failed', 'current'].map(state => [state, requirements.filter(item => item.state === state).length]));
  return { schema_version: 1, scope: selected.length ? selected : model.specs.features.map(item => item.id),
    specifications_present: model.specs.present, requirements, counts, total: requirements.length,
    complete: model.specs.present && requirements.length > 0 && requirements.every(item => item.state === 'current') && !model.findings.some(item => item.level === 'fail'),
    evidence_run: model.status.evidence?.run_id ?? null, findings: model.findings,
    meaning: 'Counts cover declared stable requirement IDs only. File mappings, successful unrelated checks, and an empty index are not proof of complete product coverage.' };
}

export async function coverage(root, options = {}) { return coverageFromModel(await projectModel(root, options), options); }

function chain(root, requirement, model, repositoryFiles) {
  const feature = model.specs.features.find(item => item.id === requirement.feature_id);
  const row = requirementRow(requirement, model);
  const mapped = model.contracts.filter(entry => feature.contracts.includes(entry.id) || feature.checks.includes(entry.id));
  const checkIds = new Set(row.checks.map(item => item.id));
  const methods = model.methods.methods.filter(method => feature.methods.includes(method.id) || method.reference_checks.some(id => checkIds.has(id)))
    .map(({ definition_content, ...method }) => method);
  const allIds = new Set([...checkIds, ...mapped.map(item => item.id), ...methods.flatMap(method => method.reference_checks)]);
  const targets = model.gates.map(gate => ({ ...gate, affected_conditions: gate.conditions.filter(item => allIds.has(item.id)),
    consequence: gate.conditions.some(item => allIds.has(item.id)) ? `Current target verdict: ${gate.verdict}; inspect each affected condition's blocking and disposition fields.` : 'No direct condition links this requirement or its mapped feature checks to this target.' }));
  return { requirement: row, feature: { id: feature.id, spec: feature.spec, status: feature.status, decision: feature.decision,
    files: feature.files, depends_on: feature.depends_on, dependents: model.specs.features.filter(item => item.depends_on.includes(feature.id)).map(item => item.id) },
    implementation: repositoryFiles.filter(file => feature.files.some(pattern => matchesPath(pattern, file))).map(file => ({ file, basis: 'feature file mapping; not semantic proof' })),
    methods, checks: row.checks, feature_checks: mapped.filter(item => !checkIds.has(item.id)).map(item => ({ ...checkProof(item, model), link: 'feature only; does not verify this requirement' })),
    targets, work: model.tickets.filter(ticket => ticket.features.includes(feature.id)).map(ticket => ({ id: ticket.id, file: ticket.file, status: ticket.status,
      expected_result: ticket.sections['Expected result'], open_decisions: ticket.sections['Open decisions'] ?? null, result: ticket.sections.Result ?? null })) };
}

export async function explainRequirement(root, id, options = {}) {
  const model = await projectModel(root, options);
  const requirement = model.specs.requirements.find(item => item.id === id);
  if (!requirement) throw new Error(`unknown requirement ID: ${id}`);
  return { schema_version: 1, ...chain(root, requirement, model, listRepositoryFiles(root)), findings: model.findings,
    meaning: 'Declared links and current evidence only; business intent comes from the accepted specification and its decision source.' };
}

export async function impact(root, options = {}) {
  const model = await projectModel(root, options);
  const selection = prepareContext(root, { feature: options.feature, files: options.files, changedFrom: options.changedFrom, contracts: model.contracts });
  const files = listRepositoryFiles(root);
  const chains = model.specs.requirements.filter(item => selection.features.includes(item.feature_id)).map(item => chain(root, item, model, files));
  return { schema_version: 1, selection, chains, targets: model.gates, findings: [...model.findings, ...selection.findings],
    meaning: 'Dependency and file mappings determine this scope. Unmapped paths keep the broader checks; the CLI does not infer the intended meaning of an unspecified change.' };
}
