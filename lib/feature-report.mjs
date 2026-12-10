// Derived assurance facts. There is no scalar quality score or release verdict.
import { existsSync, readFileSync, writeFileSync, mkdirSync, renameSync, unlinkSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { posix } from 'node:path';
import { confinedPath } from './references.mjs';
import { contentHash } from './specs.mjs';
import { projectModel, coverageFromModel, list } from './project-trace.mjs';
import { featureInventory } from './feature-inventory.mjs';
import { reportBlocks, darkPresentation, darkPage, trustedHtml } from './system-report.mjs';

export const FEATURE_REPORT_HOME = '.groundworks/reports/features';
const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
const line = value => String(value ?? '').replace(/[\r\n|]/g, ' ').trim();
const rank = { high: 0, medium: 1, unknown: 2, low: 3 };

function storedReference(root, path, sha256 = null) {
  if (!path) return { path: null, availability: 'absent', sha256 };
  let available = false;
  try { available = existsSync(confinedPath(root, path)); } catch {}
  return { path, availability: available ? 'available' : 'unavailable', sha256 };
}

function evidenceReference(root, check, status) {
  const record = check.evidence;
  if (!record) return { state: 'absent', origin: null, run_id: null, subject: null, execution_record: storedReference(root, null), logs: null, test_plan: null, ci_run: null };
  const evidence = status.evidence;
  const plan = evidence?.execution?.plan_id ?? null;
  const ci = evidence?.ci_run ?? null;
  const ciRun = ci ? { provider: ci.provider ?? null, repository: ci.repository ?? null, run_id: ci.run_id ?? null, attempt: ci.attempt ?? null,
    sha: ci.sha ?? null, subject_matches: ci.sha === record.revision,
    url: ci.provider === 'github-actions' && ci.repository && ci.run_id ? `https://github.com/${ci.repository}/actions/runs/${ci.run_id}` : null } : null;
  return { state: check.state, origin: evidence?.ci ? 'ci' : 'local', run_id: record.run_id, checked_at: record.checked_at, result: record.result,
    subject: { revision: record.revision, current: check.current }, execution_record: storedReference(root, record.file),
    logs: { stdout: storedReference(root, record.stdout_file, record.stdout_sha256), stderr: storedReference(root, record.stderr_file, record.stderr_sha256) },
    test_plan: plan ? { id: plan, ...storedReference(root, `.groundworks/evidence/plans/${plan}.json`) } : null,
    ci_run: ciRun, ci_source: evidence?.ci ? evidence.ci_source ?? null : null };
}

function referenceLine(check) {
  const ref = check.evidence_reference;
  if (!ref || ref.state === 'absent') return `${check.id}: no execution record`;
  const paths = [ref.execution_record, ref.logs?.stdout, ref.logs?.stderr].filter(item => item?.path).map(item => `${item.path} (${item.availability})`).join(', ');
  const ci = ref.ci_run ? `; CI ${ref.ci_run.provider ?? 'unknown'} ${ref.ci_run.run_id ?? 'unknown run'} at ${ref.ci_run.sha ?? 'unknown subject'}${ref.ci_run.subject_matches ? '' : ' (subject mismatch)'}` : '';
  const plan = ref.test_plan ? `; plan ${ref.test_plan.id} (${ref.test_plan.availability})` : '';
  return `${check.id}: run ${ref.run_id} at ${ref.subject.revision} (${ref.origin}, ${ref.state}); ${paths || 'record and logs unavailable'}${plan}${ci}`;
}

function referenceLinks(check, { directory = FEATURE_REPORT_HOME, html = false } = {}) {
  const safePath = value => typeof value === 'string' && value.length && !/[:\\\0]/.test(value) && !value.startsWith('/') && !value.split('/').includes('..');
  if (!safePath(directory)) throw new Error('Report link directory must stay project-relative');
  const ref = check.evidence_reference;
  if (!ref || ref.state === 'absent') return '';
  const links = [['Execution record', ref.execution_record], ['stdout', ref.logs?.stdout], ['stderr', ref.logs?.stderr], ['Plan', ref.test_plan]]
    .filter(([, item]) => item?.availability === 'available' && safePath(item.path))
    .map(([label, item]) => [label, posix.relative(directory, item.path).split('/').map(encodeURIComponent).join('/')]);
  if (/^https:\/\/github\.com\/[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+\/actions\/runs\/[0-9]+$/.test(ref.ci_run?.url ?? '')) links.push(['CI run', ref.ci_run.url]);
  return links.map(([label, url]) => html ? `<a href="${escape(url)}" rel="noreferrer">${label}</a>` : `[${label}](${url})`).join(' · ');
}

function executionGaps(check) {
  const gaps = [];
  const text = check.evidence?.stdout ?? '';
  const vitest = text.split(/\r?\n/).filter(line => /^\s*Tests\s+/.test(line)).join('\n');
  const pending = [...text.matchAll(/^(?:#|ℹ) (?:skipped|todo)\s+(\d+)\s*$/gm), ...vitest.matchAll(/(\d+)\s+(?:skipped|todo)\b/g)].reduce((count, match) => count + Number(match[1]), 0);
  const passed = text.match(/^(?:#|ℹ) pass\s+(\d+)\s*$/m) ?? vitest.match(/(\d+)\s+passed\b/);
  if (pending) gaps.push(`${check.id}: execution reported ${pending} skipped/TODO cases; assess which requirements they concern`);
  return { gaps, empty: Boolean(passed && Number(passed[1]) === 0) };
}

export async function featureReport(root, options = {}) {
  const model = await projectModel(root, options);
  const inventory = featureInventory(root, { index: model.specs });
  const coverage = coverageFromModel(model, options);
  const selected = list(options.feature);
  const features = model.specs.features.filter(item => !selected.length || selected.includes(item.id)).map(feature => {
    const requirements = coverage.requirements.filter(item => item.feature_id === feature.id).map(item => ({ ...item,
      checks: item.checks.map(check => ({ ...check, evidence_reference: evidenceReference(root, check, model.status) })) }));
    const failures = model.findings.filter(item => item.level === 'fail' && (!item.file || item.file === 'groundworks/specs.json' || item.file === feature.spec || feature.observed?.sources?.some(ref => ref.split('#')[0] === item.file)));
    const standardized = Boolean(feature.hash && feature.requirements.length && !failures.length);
    const accepted = standardized && feature.status === 'accepted' && Boolean(feature.decision);
    const protectedAll = accepted && requirements.length > 0 && requirements.every(item => item.checks.length && !item.findings.length && item.checks.every(check => check.harness?.kind === 'command'));
    const linked = requirements.flatMap(item => item.checks);
    const execution = linked.map(executionGaps);
    const current = protectedAll && requirements.every(item => item.state === 'current') && !execution.some(item => item.empty);
    const local = current && linked.every(check => check.level === 'checked_locally') && !model.status.evidence?.ci;
    const identity = model.status.evidence?.ci_run;
    const identifiedCI = identity && ['github-actions', 'gitlab-ci'].includes(identity.provider) && typeof identity.repository === 'string' && identity.repository.trim() && /^\d+$/.test(String(identity.run_id ?? '')) && identity.sha === inventory.subject.revision;
    const ci = current && linked.every(check => check.level === 'reproduced_in_ci') && Boolean(identifiedCI) && !model.status.ci_subject_mismatch;
    const observedValid = Boolean(feature.observed?.summary && feature.observed.sources?.length && !failures.length);
    const gaps = [
      ...(!observedValid ? ['Implemented behavior has not been recorded with source observations.'] : []),
      ...(!standardized ? [feature.documentation?.length ? 'Existing documentation still needs standardization.' : 'No standardized readable specification.'] : []),
      ...(standardized && !accepted ? ['Intended behavior remains draft.'] : []),
      ...requirements.filter(item => item.state !== 'current').map(item => `${item.id}: ${item.state}${item.checks.length ? ` (${item.checks.map(check => `${check.id}: ${check.harness?.kind}, ${check.state}`).join('; ')})` : ' (no requirement-linked check)'}`),
      ...execution.flatMap(item => item.gaps),
      ...(execution.some(item => item.empty) ? ['A linked execution reported no passed cases; successful exit alone does not demonstrate these cases.'] : []),
      ...(!ci ? ['Current relevant CI execution is not demonstrated.'] : []),
      ...(model.status.ci_subject_mismatch ? ['Recorded CI identity names a different revision.'] : []),
      'Provider enforcement, independent review and human acceptance are not established by this report.',
    ];
    const dependents = model.specs.features.filter(item => item.depends_on.includes(feature.id)).map(item => item.id);
    const priority = feature.priority ?? (dependents.length ? { level: 'medium', reason: `Declared dependency of ${dependents.join(', ')}; check shared behavior first.` } : { level: 'unknown', reason: 'Product impact and usage priority have not been assessed.' });
    return { id: feature.id, title: feature.title, spec: feature.spec, documentation: feature.documentation ?? [],
      implementation: { state: observedValid ? 'observed' : 'unknown', observation: feature.observed ?? null, meaning: 'Source observation, not runtime or rollout proof.' },
      specification: { standardized, status: feature.status, accepted, decision: feature.decision },
      assurance: { requirement_linked: Boolean(protectedAll), current_execution: Boolean(current), locally_checked: Boolean(local), ci_demonstrated: Boolean(ci),
        ci_run: ci ? model.status.evidence.ci_run : null, provider_enforcement: 'unverified', independent_review: 'unverified', human_acceptance: 'unverified' },
      requirements, files: feature.files, depends_on: feature.depends_on, dependents, priority, gaps, findings: failures };
  }).sort((a, b) => rank[a.priority.level] - rank[b.priority.level] || a.id.localeCompare(b.id));
  const report = { schema_version: 1, operation: 'feature-report', title: 'Spec-Driven Development', generated_at: new Date().toISOString(), subject: inventory.subject,
    count_scope: selected.length ? selected : features.map(item => item.id), discovery: { ...inventory, reviewed_features: undefined },
    counts: { reviewed: features.length, implementation_observed: features.filter(item => item.implementation.state === 'observed').length,
      standardized: features.filter(item => item.specification.standardized).length, accepted: features.filter(item => item.specification.accepted).length,
      requirement_linked: features.filter(item => item.assurance.requirement_linked).length, locally_checked: features.filter(item => item.assurance.locally_checked).length,
      ci_demonstrated: features.filter(item => item.assurance.ci_demonstrated).length, total_scoped_features: !selected.length ? inventory.total_scoped_features : null,
      total_product_features: !selected.length ? inventory.total_product_features : null },
    features, findings: model.findings, ci_configuration: inventory.sources.filter(item => item.kind === 'workflow').map(({ file, hash }) => ({ file, hash, activity: 'unverified',
      meaning: 'Configuration presence only; triggers, conditions, relevant execution and provider protection require separate verification.' })),
    next_actions: [...inventory.next_actions, 'Use context, independent examples, test plan/test run and ci plan/ci check/ci run for the chosen bounded feature. Refresh this report after collecting exact-subject evidence.'],
    meaning: 'Counts overlap and cover the stated reviewed scope. Missing assurance is not a product defect. Linked current execution covers declared cases, not all prose or test quality. A stored report is a dated snapshot; regenerate after source or evidence changes.' };
  report.markdown = renderFeatureMarkdown(report);
  report.html = renderFeatureHtml(report);
  return report;
}

export function renderFeatureMarkdown(report, { directory = FEATURE_REPORT_HOME } = {}) {
  return [`# ${report.title}`, '', `Generated: ${report.generated_at}. Revision: ${report.subject.revision ?? 'unknown'} (${report.subject.tree_state ?? 'unknown'}).`, '',
    `Discovery: ${report.discovery.complete ? 'reviewed scoped census' : 'incomplete'}. Total features in discovery scope: ${report.counts.total_scoped_features ?? 'unknown'}. Total product features: ${report.counts.total_product_features ?? 'unknown'}. ${report.discovery.completeness_reason}`, '',
    '| Reviewed | Implementation observed | Standardized | Accepted intent | Requirement-linked | Local execution | CI execution |',
    '|---:|---:|---:|---:|---:|---:|---:|',
    `| ${report.counts.reviewed} | ${report.counts.implementation_observed} | ${report.counts.standardized} | ${report.counts.accepted} | ${report.counts.requirement_linked} | ${report.counts.locally_checked} | ${report.counts.ci_demonstrated} |`, '', report.meaning, '',
    '## Features and next work', '',
    ...report.features.flatMap(feature => [`### ${line(feature.title)} (${feature.id})`, '', `Priority: ${feature.priority.level}. ${line(feature.priority.reason)}`, '',
      `Implementation: ${feature.implementation.state}. ${line(feature.implementation.observation?.summary)}`, '',
      `Specification: ${feature.spec ?? 'missing'}; ${feature.specification.status}. Decision: ${line(feature.specification.decision ?? 'unknown')}.`, '',
      `Requirement protection: ${feature.assurance.requirement_linked ? 'linked' : 'not demonstrated'}; local: ${feature.assurance.locally_checked ? 'current' : 'not demonstrated'}; CI: ${feature.assurance.ci_demonstrated ? 'current recorded execution' : 'not demonstrated'}.`, '',
      ...(feature.requirements.length ? ['| Requirement | Evidence | Checks | References |', '|---|---|---|---|', ...feature.requirements.map(item => `| ${item.id} | ${item.state} | ${line(item.checks.map(check => `${check.id}: ${check.harness?.kind}, ${check.state}, ${check.level}`).join('; '))} | ${line(item.checks.map(check => `${referenceLine(check)} ${referenceLinks(check, { directory })}`).join('; '))} |`), ''] : []),
      ...feature.gaps.map(gap => `- ${line(gap)}`), '']),
    '## Discovery work', '', `Scope: ${report.discovery.scope.join(', ')}. ${report.discovery.notes}`, '',
    ...report.discovery.areas.map(item => `- ${item.area}: ${item.counts.implementation} implementation files, ${item.counts.documentation} documents, ${item.counts.test} test files; ${item.unassigned_implementation.length} unassigned implementation paths.`), '',
    '### Unassigned implementation paths', '', ...report.discovery.unassigned_implementation.map(file => `- ${file}`), '',
    '### Existing documentation without a feature mapping', '', ...report.discovery.unassigned_documentation.map(file => `- ${file}`), '',
    '### Exclusions and omissions', '', ...report.discovery.exclusions.map(item => `- ${item.pattern}: ${line(item.reason)}`), ...report.discovery.omissions.map(item => `- ${item.file}: ${line(item.reason)}`), '',
    '## Graphify', '', `${report.discovery.graphify.freshness}; ${report.discovery.graphify.revision ?? 'revision unknown'}. ${report.discovery.graphify.meaning ?? report.discovery.graphify.error ?? report.discovery.graphify.omission ?? ''}`, '',
    '## CI configuration', '', ...report.ci_configuration.map(item => `- ${item.file}: ${item.activity}. ${item.meaning}`), '',
    '## Next actions', '', ...report.next_actions.map(item => `- ${item}`), '',
    ...(report.findings.length ? ['## Findings', '', ...report.findings.map(item => `- ${item.level}: ${line(item.file)} ${line(item.message)}`), ''] : []),
  ].join('\n');
}

export function renderFeatureHtml(report, { directory = FEATURE_REPORT_HOME } = {}) {
  // Shared system-report presentation: the same dark page, Card, tables and folds
  // as every technical report. Facts and links are unchanged; every value is escaped before it becomes markup.
  const { h, p, ul, ol, table, details, blocks } = reportBlocks(darkPresentation.classes);
  const html = trustedHtml;
  const counts = table('Counts', ['Count', 'Value'], Object.entries(report.counts).map(([name, count]) => [name.replaceAll('_', ' '), count ?? 'unknown']), [1]);
  const features = report.features.map(feature => details(feature.title,
    p(feature.priority.reason) + p(`Implementation ${feature.implementation.state}: ${feature.implementation.observation?.summary ?? ''}`)
    + p(html(`${escape(feature.spec ?? 'No standardized specification')}<br>Decision: ${escape(feature.specification.decision ?? 'unknown')}`))
    + table(`Requirements of ${feature.id}`, ['Requirement', 'Execution', 'Protection', 'References'], feature.requirements.map(item => [
      html(`${escape(item.title)}<small>${escape(item.id)}</small>`), item.state,
      item.checks.map(check => `${check.id}: ${check.harness?.kind}, ${check.state}, ${check.level}`).join('; ') || 'unlinked',
      html(item.checks.map(check => `${escape(referenceLine(check))}<br>${referenceLinks(check, { directory, html: true })}`).join('<br>') || 'unlinked')]))
    + ul(feature.gaps),
    `${feature.priority.level} priority · ${feature.specification.status} · local ${feature.assurance.locally_checked ? 'current' : 'unproven'} · CI ${feature.assurance.ci_demonstrated ? 'current' : 'unproven'}`)).join('');
  const areas = table('Discovery areas', ['Area', 'Implementation files', 'Documents', 'Test files', 'Unassigned files'], report.discovery.areas.map(item => [item.area, item.counts.implementation, item.counts.documentation, item.counts.test, item.unassigned_implementation.length]), [1, 2, 3, 4]);
  const body = blocks(
    p(`${report.generated_at} · ${report.subject.revision ?? 'unknown revision'} · ${report.subject.tree_state ?? 'unknown tree'}`)
    + p(`${report.discovery.completeness_reason} ${report.meaning}`, true) + counts
    + h('Features and next work') + (features || p('No reviewed feature identities. Begin with the source census below.'))
    + h('Discovery work') + p(`${report.discovery.notes} Scope: ${report.discovery.scope.join(', ')}`) + areas
    + details('Unassigned implementation and documentation', `<pre>${escape([...report.discovery.unassigned_implementation, ...report.discovery.unassigned_documentation].join('\n'))}</pre>`)
    + details('Exclusions and omissions', ul([...report.discovery.exclusions.map(item => `${item.pattern}: ${item.reason}`), ...report.discovery.omissions.map(item => `${item.file}: ${item.reason}`)]))
    + h('Graphify') + p(`${report.discovery.graphify.freshness} · ${report.discovery.graphify.revision ?? 'unknown revision'}. ${report.discovery.graphify.meaning ?? report.discovery.graphify.error ?? report.discovery.graphify.omission ?? ''}`)
    + h('CI configuration') + ul(report.ci_configuration.map(item => `${item.file}: ${item.activity}. ${item.meaning}`))
    + h('Next actions') + ol(report.next_actions)
    + h('Findings') + ul(report.findings.map(item => `${item.level}: ${item.file} ${item.message}`)));
  return darkPage({ title: report.title, lang: 'en', cards: [darkPresentation.card({ title: report.title, source: 'Groundworks', body })] });
}

export function saveFeatureReport(root, report) {
  confinedPath(root, FEATURE_REPORT_HOME, { allowDirectory: true });
  const names = ['latest.md', 'latest.json', 'index.html'];
  const id = `${report.generated_at.replace(/[:.]/g, '-')}-${randomUUID()}`;
  const history = `${FEATURE_REPORT_HOME}/history/${id}.json`;
  const ownerFile = `${FEATURE_REPORT_HOME}/.generated.json`;
  const git = spawnSync('git', ['rev-parse', '--is-inside-work-tree'], { cwd: root, encoding: 'utf8' });
  if (git.status === 0) {
    const outputs = [...names.map(name => `${FEATURE_REPORT_HOME}/${name}`), ownerFile, history];
    const checked = spawnSync('git', ['check-ignore', '--stdin'], { cwd: root, input: `${outputs.join('\n')}\n`, encoding: 'utf8' });
    const ignored = new Set(checked.stdout?.split('\n'));
    if (checked.status !== 0 || outputs.some(file => !ignored.has(file))) throw new Error(`keep all output in ${FEATURE_REPORT_HOME}/ Git-ignored before saving a derived report`);
  }
  const pathFor = name => confinedPath(root, `${FEATURE_REPORT_HOME}/${name}`);
  const ownerPath = confinedPath(root, ownerFile);
  const originalOwner = existsSync(ownerPath) ? readFileSync(ownerPath) : null;
  let owner = null;
  if (originalOwner !== null) {
    owner = JSON.parse(originalOwner.toString('utf8'));
    if (owner?.format !== 'groundworks-feature-report' || !names.every(name => /^[a-f0-9]{64}$/.test(owner.files?.[name] ?? ''))) throw new Error('invalid report ownership manifest; preserve it and choose a clean report directory');
  }
  const original = new Map();
  for (const name of names) {
    const path = pathFor(name);
    const content = existsSync(path) ? readFileSync(path) : null;
    if (content !== null && (!owner || contentHash(content) !== owner.files[name])) throw new Error(`report was manually changed or is not generated: ${FEATURE_REPORT_HOME}/${name}; no report files changed`);
    original.set(name, content);
  }
  const data = { ...report }; delete data.html; delete data.markdown;
  const contents = { 'latest.md': report.markdown, 'latest.json': `${JSON.stringify(data, null, 2)}\n`, 'index.html': report.html };
  const lockPath = pathFor('.lock');
  mkdirSync(confinedPath(root, FEATURE_REPORT_HOME, { allowDirectory: true }), { recursive: true });
  let locked = false;
  const staged = [];
  try {
    writeFileSync(lockPath, '', { flag: 'wx' }); locked = true;
    // Guard both reports and their ownership record, including external edits.
    const guard = () => {
      const currentOwner = existsSync(ownerPath) ? readFileSync(ownerPath) : null;
      if ((currentOwner === null) !== (originalOwner === null) || currentOwner !== null && !currentOwner.equals(originalOwner)) throw new Error('report ownership changed during generation; retry after preserving the edit');
      for (const name of names) {
      const current = existsSync(pathFor(name)) ? readFileSync(pathFor(name)) : null;
        if ((current === null) !== (original.get(name) === null) || current !== null && !current.equals(original.get(name))) throw new Error('report changed during generation; retry after preserving the edit');
      }
    };
    guard();
    for (const name of names) {
      const temporary = pathFor(`.${name}-${id}.tmp`);
      writeFileSync(temporary, contents[name], { flag: 'wx' }); staged.push({ name, temporary });
    }
    const next = { format: 'groundworks-feature-report', files: Object.fromEntries(names.map(name => [name, contentHash(contents[name])])) };
    const tempOwner = pathFor(`.generated-${id}.tmp`);
    writeFileSync(tempOwner, `${JSON.stringify(next, null, 2)}\n`, { flag: 'wx' }); staged.push({ name: '.generated.json', temporary: tempOwner });
    const archive = confinedPath(root, history); mkdirSync(confinedPath(root, `${FEATURE_REPORT_HOME}/history`, { allowDirectory: true }), { recursive: true });
    guard();
    writeFileSync(archive, contents['latest.json'], { flag: 'wx' });
    for (const item of staged) renameSync(item.temporary, pathFor(item.name));
  } finally {
    for (const item of staged) if (existsSync(item.temporary)) unlinkSync(item.temporary);
    if (locked) unlinkSync(lockPath);
  }
  return { ...report, written: true, files: names.map(name => `${FEATURE_REPORT_HOME}/${name}`), history };
}
