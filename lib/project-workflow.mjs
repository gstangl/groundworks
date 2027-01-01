// Local, derived project workflows. The command adapter returns data and exit
// status; the caller owns presentation and project-root resolution.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, posix } from 'node:path';
import { confinedPath } from './references.mjs';
import { parseFrontmatter, contentHash, ID_PATTERN } from './specs.mjs';
import { prepareContext } from './context.mjs';
import { draftTicket, loadTicket } from './tickets.mjs';
import { projectModel, coverage, coverageFromModel, explainRequirement, impact, list } from './project-trace.mjs';
import { diffSpecs, moveSpec, captureSpec } from './project-specs.mjs';
import { featureInventory } from './feature-inventory.mjs';
import { featureReport, saveFeatureReport } from './feature-report.mjs';
import { standardizeSpec } from './spec-standardize.mjs';

export { diffSpecs, moveSpec, captureSpec, coverage, explainRequirement, impact };
const failures = result => result.findings?.some(item => item.level === 'fail') || result.conflicts?.length;
const oneLine = text => String(text ?? '').replace(/[\r\n]+/g, ' ').trim();
const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));

export async function changeState(root, id, { resume = false, maxBytes = 65536 } = {}) {
  if (!Number.isInteger(maxBytes) || maxBytes < 0) throw new Error('max-bytes must be a nonnegative integer');
  const model = await projectModel(root);
  let ticket = null, feature;
  if (id) {
    if (model.specs.features.some(item => item.id === id)) feature = id;
    else ticket = loadTicket(root, id);
  }
  const selection = prepareContext(root, { ...(ticket ? { resume: ticket.file } : feature ? { feature } : {}), maxBytes, contracts: model.contracts });
  const selected = new Set(selection.features);
  const tickets = model.tickets.filter(item => ticket ? item.id === ticket.id : feature ? item.features.includes(feature) : item.status !== 'done')
    .map(item => ({ id: item.id, file: item.file, title: item.title, type: item.type, status: item.status, features: item.features,
      why: item.sections.Why, source: item.sections.Source ?? null, reproduction: item.sections.Reproduction ?? null, preserve: item.sections.Preserve ?? null,
      expected_result: item.sections['Expected result'], criteria: item.criteria, open_decisions: item.sections['Open decisions'] ?? null,
      result: item.sections.Result ?? null, ...(resume ? { content: item.source } : {}) }));
  const canonical = model.specs.features.filter(item => selected.has(item.id)).map(item => ({ id: item.id, spec: item.spec,
    status: item.status, decision: item.decision, ...(resume ? { content: item.content } : {}) }));
  return { schema_version: 1, operation: resume ? 'resume' : 'status', subject: id ?? null, tickets, canonical,
    context: selection, coverage: coverageFromModel(model, { feature: [...selected] }), targets: model.gates,
    findings: [...model.findings, ...selection.findings],
    next_actions: [
      ...(tickets.some(item => item.open_decisions) ? ['Resolve the named open decisions before dependent implementation.'] : []),
      ...(selection.omissions.length ? ['Read omitted canonical sources before changing their behavior.'] : []),
      'Use the canonical expected result and criteria to choose the next bounded action; recorded ticket status is not independent acceptance.',
    ], meaning: 'Derived from repository records and exact evidence. No private conversation history, new work database, or inferred completion.' };
}

export async function ticketFromCheck(root, checkId, { id, title, write = false } = {}) {
  if (!ID_PATTERN.test(checkId ?? '')) throw new Error('check id must be kebab-case');
  const model = await projectModel(root);
  const entry = model.contracts.find(item => item.id === checkId);
  if (!entry) throw new Error(`unknown check or contract: ${checkId}`);
  const previous = model.tickets.find(ticket => parseFrontmatter(ticket.source).metadata.check_id === checkId);
  if (previous) return { schema_version: 1, file: previous.file, content: previous.source, written: false, deduplicated: true, check_id: checkId,
    meaning: 'An existing local ticket already records this check. Review its status and result before starting another investigation.' };
  id ??= `check-${checkId}`;
  const features = model.specs.features.filter(feature => [...feature.contracts, ...feature.checks].includes(checkId) || feature.requirements.some(requirement => requirement.id === entry.requirement_id)).map(feature => feature.id);
  const row = model.status.contracts.find(item => item.id === checkId);
  const record = model.status.evidence?.results?.find(item => item.id === checkId);
  const state = row?.current ? row.state : row?.last_result ? 'stale' : 'unexecuted';
  const references = new Set(features.map(featureId => model.specs.features.find(feature => feature.id === featureId).spec).filter(Boolean));
  if (typeof entry.defined_in === 'string') {
    references.delete(entry.defined_in.split('#')[0]);
    references.add(entry.defined_in);
  }
  const link = reference => {
    const [file, ...fragment] = reference.split('#');
    return posix.relative('docs/tickets', file) + (fragment.length ? `#${fragment.join('#')}` : '');
  };
  const run = record ? model.status.evidence : null;
  const evidence = { run_id: run?.run_id ?? null, revision: run?.revision ?? null,
    checked_at: record?.checked_at ?? run?.checked_at ?? null, recorded_result: record?.result ?? null, current: Boolean(row?.current) };
  const details = [evidence.recorded_result, evidence.revision && `revision \`${evidence.revision}\``,
    evidence.checked_at, evidence.run_id && `run \`${evidence.run_id}\``].filter(Boolean);
  const sections = {
    Why: `Does the product meet the expectation for \`${checkId}\`? Identify any impact on users.`,
    Source: `Declared ${entry.register_kind === 'check' ? 'check' : 'contract'} \`${checkId}\` — ${oneLine(entry.requirement)}\n\nObserved status at drafting: ${state}. ${details.length ? `Last result: ${details.join(', ')}.` : 'No result was recorded for this check.'}`,
    'Expected result': 'Establish the actual behavior and identify any missing evidence or unresolved product decision. Preserve the rule unless its owner changes it.',
    'Done when': [
      `- Record the revision, command and observed result for \`${checkId}\` or identify what prevented execution.`,
      '- Link the available evidence and distinguish current, stale and missing proof.',
      '- Record the observed outcome and any remaining owner decision without treating a passing command as acceptance.',
    ].join('\n'),
    ...(references.size ? { References: [...references].sort().map(reference => `- [${reference}](${link(reference)})`).join('\n') } : {}),
    'Open decisions': 'Confirm the cause, user impact, and intended resolution after inspecting the evidence.',
  };
  const draft = draftTicket(root, { id, title: title ?? `Investigate ${checkId}: ${state}`, type: 'investigation', features, checkId, sections, write });
  return { ...draft, check_id: checkId, observation: { state, ...evidence }, deduplicated: false,
    meaning: 'Local investigation draft only. No issue publication, check execution, accepted change of intent, or automatic completion.' };
}

export function renderProjectView(report) {
  const lines = values => values.map(value => `<li>${escape(value)}</li>`).join('');
  const empty = '<p class="muted">None declared.</p>';
  const badge = state => `<span class="badge">${escape(state)}</span>`;
  const checkRows = checks => checks.length ? `<ul>${checks.map(check => `<li><strong>${escape(check.id)}</strong> ${badge(check.state)}<br><span class="muted">${escape(check.harness?.run ?? check.harness?.kind ?? check.meaning ?? '')}</span></li>`).join('')}</ul>` : '<p class="muted">No check names this requirement.</p>';
  const rows = report.coverage.requirements.map(requirement => `<tr><td><a href="#rule-${escape(contentHash(requirement.id).slice(0, 16))}">${escape(requirement.title)}</a><small>${escape(requirement.id)}</small></td><td>${badge(requirement.state)}</td><td>${escape(requirement.checks.map(check => `${check.id}: ${check.state}`).join('; ') || 'No linked check')}</td></tr>`).join('');
  const clauses = report.coverage.requirements.map(requirement => `<section class="rule" id="rule-${escape(contentHash(requirement.id).slice(0, 16))}"><h3>${escape(requirement.title)}</h3><p class="source">${escape(requirement.id)} · ${escape(requirement.spec)}:${escape(requirement.line)}</p><blockquote>${escape(requirement.body)}</blockquote><p>${badge(requirement.state)} ${escape(requirement.meaning)}</p>${checkRows(requirement.checks)}</section>`).join('');
  const targets = report.targets.map(gate => `<section class="card"><h3>${escape(gate.target)} ${badge(gate.verdict)}</h3><ul>${(gate.conditions ?? []).map(condition => `<li><strong>${escape(condition.id)}</strong> — ${escape(condition.state)}${condition.blocking === false ? ' · advisory for this target' : ''}${condition.disposition ? ` · ${escape(condition.disposition)}` : ''}<br><span class="muted">${escape(condition.reason)}</span></li>`).join('')}</ul>${gate.error ? `<p>${escape(gate.error)}</p>` : ''}</section>`).join('');
  const features = report.features.map(feature => `<details><summary>${escape(feature.id)} · ${escape(feature.status)}</summary><p class="source">${escape(feature.spec)}</p><p>Declared implementation files:</p><ul>${lines(feature.files ?? [])}</ul><p>Dependencies: ${escape((feature.depends_on ?? []).join(', ') || 'none')}</p></details>`).join('');
  const methods = report.methods.map(method => `<details><summary>${escape(method.id)} · version ${escape(method.version)}</summary><p>Definition: ${escape(method.definition)}</p><p>Implementation: ${escape(method.implementation?.entrypoint)}</p><p>Runtime: ${escape(method.runtime?.name)} ${escape(method.runtime?.version)}</p><p>Reference checks: ${escape((method.reference_checks ?? []).join(', ') || 'none')}</p><ul>${lines((method.reference_expectations ?? []).map(reference => `${reference.source} — ${reference.provenance}`))}</ul></details>`).join('');
  const work = report.work.map(ticket => `<section class="card"><h3>${escape(ticket.id)} ${badge(ticket.status)}</h3><p>${escape(ticket.expected_result)}</p>${ticket.open_decisions ? `<p><strong>Open decisions:</strong> ${escape(ticket.open_decisions)}</p>` : ''}<p class="source">${escape(ticket.file)}</p></section>`).join('');
  const counts = Object.entries(report.coverage.counts).map(([state, count]) => `<div class="count"><strong>${count}</strong><span>${escape(state)}</span></div>`).join('');
  const assurance = report.feature_assurance;
  const featureSummary = assurance ? `<h2>Spec-Driven Development</h2><p>${escape(Object.entries(assurance.counts).map(([name, value]) => `${name.replaceAll('_', ' ')}: ${value ?? 'unknown'}`).join(' · '))}</p><p>${escape(assurance.discovery.completeness_reason)} Unassigned implementation paths: ${assurance.discovery.unassigned_implementation.length}. Use spec report --write for the durable feature report.</p>` : '';
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"><title>Groundworks project view</title><style>
:root{font-family:system-ui,sans-serif;line-height:1.55;color:#202723;background:#f6f5f0;font-size:16px}*{box-sizing:border-box}body{max-width:1080px;margin:3rem auto;padding:0 1.5rem}header{border-bottom:2px solid #273c32;padding-bottom:2rem}h1{font-size:clamp(2.2rem,5vw,3.6rem);line-height:1.1;letter-spacing:-.055em;margin:.5rem 0 1rem}h2{margin-top:3.5rem;font-size:1.35rem}h3{margin:.4rem 0}.eyebrow,.source,small{font-size:.8rem;color:#5c665e;overflow-wrap:anywhere}.eyebrow{text-transform:uppercase;letter-spacing:.16em}nav{display:flex;gap:1.2rem;flex-wrap:wrap;margin-top:1.5rem}a{color:#244c3a;text-underline-offset:.2em}.counts{display:grid;grid-template-columns:repeat(5,1fr);gap:1rem;margin:1.5rem 0}.count{border-top:1px solid #bec7bd;padding:.8rem 0}.count strong{display:block;font-size:2rem;font-weight:500}.count span{font-size:.85rem}.badge{display:inline-block;padding:.12rem .5rem;border:1px solid #b7c5b9;border-radius:1rem;font-size:.75rem;white-space:nowrap;background:#e7ede4}.table-wrap{overflow-x:auto}table{width:100%;border-collapse:collapse;background:#fffefa}th,td{text-align:left;vertical-align:top;border-bottom:1px solid #dce1d7;padding:1rem}th{font-size:.8rem;color:#5c665e}small{display:block;margin-top:.35rem}section,details{scroll-margin-top:2rem}.rule,.card,details{border:1px solid #d6ded2;background:#fffefa;padding:1.35rem;margin:1rem 0;border-radius:.45rem}blockquote{margin:1.25rem 0;padding-left:1rem;border-left:3px solid #6a856d;white-space:pre-wrap;font-size:1.05rem}.muted{color:#5c665e}li{margin:.65rem 0;overflow-wrap:anywhere}summary{cursor:pointer;font-weight:600}footer{border-top:1px solid #bdc8b9;margin-top:3rem;padding-top:1.5rem;font-size:.85rem;color:#5c665e}@media(max-width:600px){body{margin:1.5rem auto}.counts{gap:.5rem}.count strong{font-size:1.5rem}th,td{padding:.65rem}.rule,.card,details{padding:1rem}}@media print{body{max-width:none;background:white}.rule,.card{break-inside:avoid}nav{display:none}}
</style></head><body><header><p class="eyebrow">Groundworks · local project report</p><h1>Behavior, checks &amp; evidence.</h1><p>Read the intended rules. See what was checked, what remains open and what each release target requires.</p><nav><a href="#coverage">Coverage</a><a href="#targets">Release targets</a><a href="#rules">Rules</a><a href="#work">Active work</a></nav></header>
<h2 id="coverage">Requirement coverage</h2><p class="muted">${escape(report.coverage.meaning)}</p><div class="counts">${counts}</div><div class="table-wrap"><table><thead><tr><th>Requirement</th><th>Evidence state</th><th>Linked checks</th></tr></thead><tbody>${rows}</tbody></table></div>
<h2 id="targets">Release targets</h2>${targets || empty}
<h2 id="rules">Readable rules and their checks</h2>${clauses || empty}
${featureSummary}<h2>Feature implementation mappings</h2>${features || empty}
<h2>Method bindings</h2>${methods || empty}
<h2 id="work">Active work and decisions</h2>${work || empty}
<h2>Findings and limits</h2>${report.findings.length ? `<ul>${lines(report.findings.map(finding => `${finding.level}: ${finding.message}`))}</ul>` : '<p>No structural findings were reported.</p>'}<footer>This read-only snapshot derives from project files. It is not an editable source of truth. Current local proof does not establish scientific validity, independent review, human acceptance or permission to publish.</footer></body></html>\n`;
}

export async function projectView(root, options = {}) {
  const model = await projectModel(root, options);
  const coverage = coverageFromModel(model, options);
  const assurance = await featureReport(root, options);
  const report = { schema_version: 1, coverage,
    feature_assurance: { counts: assurance.counts, discovery: assurance.discovery, features: assurance.features },
    features: model.specs.features.filter(feature => coverage.scope.includes(feature.id)).map(({ content, requirements, ...feature }) => feature),
    methods: model.methods.methods.map(({ definition_content, ...method }) => method), targets: model.gates,
    work: model.tickets.filter(ticket => ticket.status !== 'done' && (!list(options.feature).length || ticket.features.some(id => coverage.scope.includes(id))))
      .map(ticket => ({ id: ticket.id, file: ticket.file, status: ticket.status, expected_result: ticket.sections['Expected result'], open_decisions: ticket.sections['Open decisions'] ?? null })),
    findings: model.findings };
  return { ...report, html: renderProjectView(report), written: false };
}

function exportFile(root, result, flags, content) {
  if (flags.write && !flags.output) throw new Error('--write requires --output for this derived report');
  if (!flags.output) return result;
  const target = confinedPath(root, flags.output);
  if (existsSync(target)) throw new Error(`output already exists: ${flags.output}`);
  if (flags.write) { mkdirSync(dirname(target), { recursive: true }); writeFileSync(confinedPath(root, flags.output), content, { flag: 'wx', mode: 0o600 }); }
  return { ...result, output: flags.output, written: Boolean(flags.write) };
}

const allowed = {
  'spec:diff': ['from', 'to'], 'spec:move': ['to', 'write'], 'spec:capture': ['file', 'max-bytes', 'output', 'write'],
  'spec:inventory': ['file', 'output', 'write'], 'spec:report': ['feature', 'evidence', 'write'],
  'spec:standardize': ['source', 'draft', 'expect-hash', 'output', 'write'],
  impact: ['feature', 'file', 'changed-from', 'target', 'evidence'], explain: ['target', 'evidence'], coverage: ['feature', 'evidence'],
  'change:status': ['task', 'max-bytes', 'brief', 'services'], 'change:resume': ['task', 'max-bytes', 'brief'], 'ticket:from-check': ['id', 'title', 'write'],
  view: ['feature', 'target', 'evidence', 'output', 'write'],
};

function projectText(key, data) {
  const findings = (data.findings ?? []).map(item => `${item.level.toUpperCase()}: ${item.message}`);
  const gateLines = gates => (gates ?? []).flatMap(gate => [
    `${gate.target}: ${gate.verdict}`,
    ...(gate.affected_conditions ?? gate.conditions ?? []).map(condition => `  ${condition.id}: ${condition.state}${condition.blocking === false ? ' (nonblocking)' : ''}${condition.disposition ? `, ${condition.disposition}` : ''} — ${condition.reason}`),
    ...(gate.error ? [`  ${gate.error}`] : []),
  ]);
  if (key === 'spec:inventory') return [
    `Spec-Driven Development: ${data.reviewed_features.length} reviewed feature identities; total product features: ${data.total_product_features ?? 'unknown'}`,
    ...data.areas.map(item => `${item.area}: ${item.counts.implementation} implementation files; ${item.counts.documentation} documents; ${item.counts.test} test files; ${item.unassigned_implementation.length} unassigned implementation paths`),
    `Discovery: ${data.completeness_reason}`, `Graphify: ${data.graphify.freshness}`, ...data.next_actions, ...findings,
    ...(data.output ? [`${data.written ? 'Saved' : 'Preview destination'}: ${data.output}`] : []), data.meaning,
  ].join('\n');
  if (key === 'spec:report') return [data.markdown, ...(data.written ? [`Saved: ${data.files.join(', ')}; history: ${data.history}`] : ['Save with spec report --write.'])].join('\n');
  if (key === 'spec:standardize') return [
    `${data.written ? 'Standardized' : 'Standardization preview'}: ${data.feature} at ${data.source}`,
    `Source hash: ${data.before_hash}; already standard: ${data.already_standard}`,
    ...data.conflicts.map(item => `CONFLICT: ${item}`), data.instructions,
    ...(data.output ? [`${data.written ? 'Saved draft' : 'Draft destination'}: ${data.output}`] : []),
  ].join('\n');
  if (key === 'coverage') return [
    `Requirement coverage: ${data.total} declared requirements`,
    Object.entries(data.counts).map(([state, count]) => `${state}: ${count}`).join('; '),
    ...data.requirements.map(item => `${item.state}: ${item.id} — ${item.title}\n  ${item.spec}:${item.line}; ${item.checks.map(check => `${check.id}: ${check.state}`).join(', ') || 'no linked check'}`),
    ...findings, data.meaning,
  ].join('\n');
  if (key === 'explain') return [
    `${data.requirement.id}: ${data.requirement.title} (${data.requirement.state})`,
    `${data.requirement.spec}:${data.requirement.line}`, data.requirement.body,
    `Intent: ${data.feature.status}; decision: ${data.feature.decision ?? '(none)'}`,
    `Implementation mapping: ${data.implementation.map(item => item.file).join(', ') || '(none)'}`,
    `Dependencies: ${data.feature.depends_on.join(', ') || '(none)'}; dependents: ${data.feature.dependents.join(', ') || '(none)'}`,
    ...data.checks.map(item => `${item.kind} ${item.id}: ${item.state}; ${item.harness?.run ?? item.reason}\n  authority: ${item.defined_in}; evidence: ${item.evidence?.run_id ?? '(none)'} (${item.level})`),
    ...data.feature_checks.map(item => `Feature check ${item.id}: ${item.state}; ${item.link}`),
    ...data.methods.map(item => `Method ${item.id}: ${item.definition ?? item.definition_path}; implementation: ${item.implementation?.entrypoint ?? '(none)'}`),
    ...gateLines(data.targets), ...data.work.filter(item => item.open_decisions).map(item => `Open decisions (${item.file}):\n${item.open_decisions}`),
    ...findings, data.meaning,
  ].join('\n');
  if (key === 'impact') return [
    `Impact selection ${data.selection.selection_id}${data.selection.complete ? '' : ' (incomplete)'}`,
    `Features: ${data.selection.features.join(', ') || '(none)'}`,
    ...Object.entries(data.selection.reasons).map(([id, reasons]) => `  ${id}: ${reasons.join('; ')}`),
    `Checks: ${[...data.selection.contract_ids, ...data.selection.check_ids].join(', ') || '(none)'}`,
    `Scope: ${data.selection.check_scope}; unmapped paths: ${data.selection.unmapped_paths.join(', ') || '(none)'}`,
    ...data.chains.map(item => `${item.requirement.id}: ${item.requirement.state}; implementation: ${item.implementation.map(source => source.file).join(', ') || '(unmapped)'}`),
    ...gateLines(data.targets), ...findings, data.meaning,
  ].join('\n');
  if (key.startsWith('change:')) return [
    `Change ${data.operation}: ${data.subject ?? 'current project'}`,
    ...data.tickets.map(ticket => `${ticket.id} (${ticket.status}) — ${ticket.title}\n${ticket.expected_result}\n${ticket.criteria.map(item => `  - ${item}`).join('\n')}${ticket.open_decisions ? `\nOpen decisions:\n${ticket.open_decisions}` : ''}`),
    `Canonical specifications: ${data.canonical.map(item => `${item.id}: ${item.spec} (${item.status})`).join(', ') || '(none selected)'}`,
    ...data.coverage.requirements.map(item => `  ${item.id}: ${item.state}`),
    ...gateLines(data.targets), ...data.next_actions, ...findings,
    ...(data.operation === 'resume' ? data.context.contents.map(item => `\n--- ${item.path} (${item.kind}) ---\n${item.content}`) : []),
    data.meaning,
  ].join('\n');
  if (key === 'spec:diff') return [
    `Specifications: ${data.from} → ${data.to}`,
    ...data.requirements.filter(item => item.change !== 'unchanged').flatMap(item => [
      `${item.change}: ${item.id}${item.moved ? ` (${item.before.spec} → ${item.after.spec})` : ''}`,
      ...(item.text_changed || !item.before || !item.after ? [item.before ? `Before:\n${item.before.text}` : 'Before: absent', item.after ? `After:\n${item.after.text}` : 'After: absent'] : []),
    ]),
    ...data.features.filter(item => item.document_changed || item.mapping_changed).map(item => `Feature ${item.id}: document ${item.document_changed ? 'changed' : 'unchanged'}, mapping ${item.mapping_changed ? 'changed' : 'unchanged'}`),
    data.meaning,
  ].join('\n');
  if (key === 'spec:move') return [
    `${data.written ? 'Moved' : 'Move preview'}: ${data.from} → ${data.to}`,
    `Requirement IDs: ${data.requirement_ids.join(', ')}`,
    ...data.changes.map(item => `${item.action}: ${item.file} (${item.before_hash.slice(0, 12)} → ${item.after_hash.slice(0, 12)})`),
    ...data.conflicts.map(item => `CONFLICT ${item.file}: ${item.reason}`),
    'Inspect the exact replacement content in --json before applying with --write.', data.meaning,
  ].join('\n');
  if (key === 'spec:capture') return [
    `Specification capture: ${data.feature ?? 'explicit file scope'}`,
    `Intent: ${data.intended.status}; source: ${data.intended.source ?? '(unknown)'}; decision: ${data.intended.decision ?? '(none)'}`,
    ...data.observed.map(item => `${item.file} (${item.bytes} bytes; ${item.hash.slice(0, 12)})${item.omission ? ` — ${item.omission}` : `\n${item.content}`}`),
    ...data.unresolved, data.draft_instructions, ...findings,
    ...(data.output ? [`${data.written ? 'Saved' : 'Preview destination'}: ${data.output}`] : []),
  ].join('\n');
  if (key === 'view') return [
    `Project view: ${data.coverage.total} requirements; ${Object.entries(data.coverage.counts).map(([state, count]) => `${state}: ${count}`).join('; ')}`,
    ...gateLines(data.targets), ...findings,
    data.output ? `${data.written ? 'Saved read-only HTML' : 'Preview destination'}: ${data.output}` : 'Export with --output <new.html> --write, then open that file locally. --json includes the HTML preview.',
  ].join('\n');
  return data.content;
}

export async function commandProject(root, command, sub, id, flags = {}) {
  const key = ['spec', 'change', 'ticket'].includes(command) ? `${command}:${sub}` : command;
  const options = allowed[key];
  if (!options || Object.keys(flags).some(flag => flag !== 'json' && !options.includes(flag))) return { data: { schema_version: 1, error: `unsupported ${command} operation or option; see --help` }, code: 2 };
  const requiredId = ['spec:move', 'spec:standardize', 'ticket:from-check'].includes(key) || (key === 'change:resume' && !flags.task);
  if ((requiredId && !id) || (key === 'spec:move' && !flags.to) || (key === 'explain' && !(id ?? sub))) return { data: { schema_version: 1, error: `${key} needs its subject${key === 'spec:move' ? ' and --to destination' : ''}` }, code: 2 };
  if (flags['max-bytes'] !== undefined && (!/^\d+$/.test(String(flags['max-bytes'])) || !Number.isSafeInteger(Number(flags['max-bytes'])))) return { data: { schema_version: 1, error: 'max-bytes must be a nonnegative safe integer' }, code: 2 };
  if ((['spec:capture', 'spec:inventory', 'view'].includes(key) || (key === 'spec:standardize' && !flags.draft)) && flags.write && !flags.output) return { data: { schema_version: 1, error: '--write requires --output for this derived report or migration draft' }, code: 2 };
  if (key === 'spec:standardize' && flags.draft && flags.output) return { data: { schema_version: 1, error: '--output saves a preparation draft; use --draft separately to preview or apply it' }, code: 2 };
  try {
    const maxBytes = flags['max-bytes'] === undefined ? undefined : Number(flags['max-bytes']);
    const scope = { feature: flags.feature, evidence: flags.evidence, target: flags.target };
    let data;
    if (key === 'spec:inventory') {
      data = featureInventory(root, { scope: flags.file === undefined ? undefined : list(flags.file) });
      data = exportFile(root, data, flags, `${JSON.stringify(data, null, 2)}\n`);
    } else if (key === 'spec:report') {
      data = await featureReport(root, scope);
      if (flags.write) data = saveFeatureReport(root, data);
    } else if (key === 'spec:standardize') {
      data = standardizeSpec(root, id, { source: flags.source, draft: flags.draft, expectHash: flags['expect-hash'], write: Boolean(flags.write && flags.draft) });
      if (!flags.draft) data = exportFile(root, data, flags, data.template);
    } else if (key === 'spec:diff') data = diffSpecs(root, { feature: id, from: flags.from, to: flags.to });
    else if (key === 'spec:move') data = await moveSpec(root, id, flags.to, { write: Boolean(flags.write) });
    else if (key === 'spec:capture') {
      data = await captureSpec(root, { feature: id, files: list(flags.file), maxBytes });
      data = exportFile(root, data, flags, `${JSON.stringify(data, null, 2)}\n`);
    } else if (key === 'coverage') data = await coverage(root, scope);
    else if (key === 'impact') data = await impact(root, { ...scope, files: flags.file === undefined ? undefined : list(flags.file), changedFrom: flags['changed-from'] });
    else if (key === 'explain') data = await explainRequirement(root, id ?? sub, scope);
    else if (key === 'change:status' && flags.services && !flags.task) throw new Error('Use --task with --services.');
    else if (key.startsWith('change:')) data = flags.task ? await (await import('./task-workflow.mjs')).taskStatus(root, flags.task, { services: key === 'change:status' && flags.services, resume: sub === 'resume', brief: flags.brief, maxBytes: flags['max-bytes'] === undefined && flags.brief ? 8192 : maxBytes }) : await changeState(root, id, { resume: sub === 'resume', maxBytes });
    else if (key === 'ticket:from-check') data = await ticketFromCheck(root, id, { id: flags.id, title: flags.title, write: Boolean(flags.write) });
    else if (key === 'view') { data = await projectView(root, scope); data = exportFile(root, data, flags, data.html); }
    return { data: { ...data, text: data.text ?? projectText(key, data) }, code: failures(data) ? 1 : 0 };
  } catch (error) { return { data: { schema_version: 1, error: error.message }, code: 1 }; }
}
