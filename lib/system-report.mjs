// System report: one fact model, three equivalent renderings (structured JSON,
// Markdown handoff text and HTML). Generic on purpose: no project package,
// branding or asset is imported here. A project adapter supplies its producer's
// facts and, for HTML, a presentation (page, card and diagnostic builders and
// the class names of its design library).
//
// Requirement IDs:
//   reporting-shared-facts, reporting-subject-and-execution,
//   reporting-outcomes-and-gaps, reporting-repairs-and-attempts,
//   reporting-evidence-and-authority, reporting-system-presentation,
//   reporting-offline-and-safe, reporting-project-boundary.
//
// This module never decides a test verdict. It carries the producer's outcomes
// and its own verdict unchanged, and derives only coverage statements: which
// declared scope items ran on which subject.

export const REPORT_SCHEMA = 'system-report'
export const REPORT_SCHEMA_VERSION = 1

export const OUTCOMES = ['passed', 'failed', 'skipped', 'todo', 'unmeasured', 'unknown', 'not_run']
const OUTCOME_LABEL = { passed: 'Passed', failed: 'Failed', skipped: 'Skipped', todo: 'TODO', unmeasured: 'Not measured', unknown: 'Unknown', not_run: 'Not run' }
const ASSURANCE_LEVELS = ['local_execution', 'ci_reproduction', 'independent_review', 'human_acceptance']
const ASSURANCE_STATES = ['recorded', 'not_established', 'unknown']
const MISSING_STATES = ['unknown', 'unavailable', 'not_applicable']
const FINDING_KINDS = ['observation', 'suspected_cause', 'proposed_action']
const AVAILABILITY = ['available', 'unavailable', 'absent']

export const outcomeLabel = outcome => OUTCOME_LABEL[outcome] ?? 'Unknown'

const list = value => (Array.isArray(value) ? value : [])
// Producer values are data. Whatever their type, they become plain text here,
// so no producer value can reach a renderer as markup or as a different fact.
const text = value => (value === null || value === undefined ? null : typeof value === 'object' ? JSON.stringify(value) : String(value))
const texts = value => list(value).map(item => text(item))
const integerOrNull = value => (Number.isInteger(value) ? value : null)
const numberOrNull = value => (typeof value === 'number' && Number.isFinite(value) ? value : null)
const RAN = outcome => ['passed', 'failed'].includes(outcome)
const ranHere = check => (RAN(check.outcome) || check.attempts.some(attempt => !attempt.reused_from && RAN(attempt.outcome))) && !(check.attempts.length && check.attempts.every(attempt => attempt.reused_from))
function exitCode(value, field) {
  if (value === null || value === undefined) return null
  if (!Number.isInteger(value)) throw new Error(`invalid system report: ${field} must be an integer or null`)
  return value
}
function cleanCounts(counts) {
  if (!counts || typeof counts !== 'object') return null
  const out = { unit: text(counts.unit) }
  for (const [key, value] of Object.entries(counts)) if (key !== 'unit') out[text(key)] = value
  return out
}

/**
 * Normalise producer facts into a report. Derived parts (counts per run,
 * coverage per subject, attempt history and gaps) are recomputed here so every
 * renderer reads the same facts. Throws when the input contradicts the schema.
 */
export function createReport(input, { now = () => new Date().toISOString() } = {}) {
  const report = {
    schema: REPORT_SCHEMA,
    schema_version: REPORT_SCHEMA_VERSION,
    id: text(input.id),
    title: text(input.title),
    kind: text(input.kind) ?? 'technical',
    producer: { name: text(input.producer?.name), version: text(input.producer?.version) },
    generated_at: text(input.generated_at) ?? now(),
    // The renderer's own checkout. It is never the checked subject.
    generator: { name: text(input.generator?.name), revision: text(input.generator?.revision),
      meaning: 'Where this report was rendered. Not a checked subject.' },
    subjects: list(input.subjects).map(subject => ({ id: text(subject.id), kind: text(subject.kind) ?? 'git', label: text(subject.label),
      repository: text(subject.repository), revision: text(subject.revision), tree_state: text(subject.tree_state) })),
    target: text(input.target),
    scope: { unit: text(input.scope?.unit) ?? 'check', description: text(input.scope?.description),
      items: texts(input.scope?.items), total: scopeTotal(input.scope) },
    runs: list(input.runs).map((run, runIndex) => ({
      id: text(run.id), label: text(run.label ?? run.id), subject: text(run.subject), origin: text(run.origin),
      started_at: text(run.started_at), finished_at: text(run.finished_at),
      environment: Object.fromEntries(Object.entries(run.environment ?? {}).map(([key, value]) => [text(key), text(value)])),
      command: text(run.command), exit_code: exitCode(run.exit_code, `runs[${runIndex}].exit_code`),
      scope: { kind: text(run.scope?.kind) ?? 'unknown', description: text(run.scope?.description),
        not_run: list(run.scope?.not_run).map(item => ({ name: text(item.name), reason: text(item.reason) })),
        out_of_scope: list(run.scope?.out_of_scope).map(item => ({ name: text(item.name), reason: text(item.reason) })) },
      producer_verdict: run.producer_verdict ? { value: run.producer_verdict.value ?? null,
        label: text(run.producer_verdict.label), source: text(run.producer_verdict.source), notes: texts(run.producer_verdict.notes) } : null,
      checks: list(run.checks).map((check, checkIndex) => ({
        id: text(check.id) ?? `${text(run.id)}/${text(check.name)}`, name: text(check.name), title: text(check.title), outcome: text(check.outcome),
        exit_code: exitCode(check.exit_code, `runs[${runIndex}].checks[${checkIndex}].exit_code`), duration_s: numberOrNull(check.duration_s),
        counts: cleanCounts(check.counts),
        attempts: list(check.attempts).map((attempt, index) => ({ number: integerOrNull(attempt.number) ?? index + 1, outcome: text(attempt.outcome),
          exit_code: exitCode(attempt.exit_code, `runs[${runIndex}].checks[${checkIndex}].attempts[${index}].exit_code`), duration_s: numberOrNull(attempt.duration_s),
          detail: text(attempt.detail), reused_from: text(attempt.reused_from), evidence: texts(attempt.evidence) })),
        diagnostic: check.diagnostic ? { text: text(check.diagnostic.text) ?? '', truncated: Boolean(check.diagnostic.truncated),
          full_source: text(check.diagnostic.full_source), note: text(check.diagnostic.note) } : null,
      })),
    })),
    relations: list(input.relations).map(item => ({ kind: text(item.kind), from: text(item.from), to: text(item.to), note: text(item.note) })),
    findings: list(input.findings).map((item, index) => ({ id: text(item.id) ?? `finding:${index + 1}`, kind: text(item.kind), text: text(item.text), refs: texts(item.refs), severity: text(item.severity) })),
    evidence: list(input.evidence).map(item => ({ id: text(item.id), label: text(item.label), kind: text(item.kind), path: text(item.path), url: text(item.url),
      availability: text(item.availability), provenance: text(item.provenance), sha256: text(item.sha256) })),
    assurance: Object.fromEntries(ASSURANCE_LEVELS.map(level => [level, { state: text(input.assurance?.[level]?.state) ?? 'not_established', source: text(input.assurance?.[level]?.source) }])),
    missing: list(input.missing).map(item => ({ field: text(item.field), state: text(item.state), reason: text(item.reason) })),
    notes: texts(input.notes),
  }
  annotateExecutionMissing(report)
  report.counts = report.runs.map(run => runCounts(run, report.scope.unit))
  report.coverage = coverage(report)
  report.history = history(report)
  report.gaps = [...texts(input.gaps), ...derivedGaps(report)]
  report.summary = summaryLines(report)
  const problems = validateReport(report)
  if (problems.length) throw new Error(`invalid system report: ${problems.join('; ')}`)
  return report
}

// Absence is itself a report fact. Do not invent a cause or infer inapplicability;
// callers may supply a more precise reason or a deliberate not_applicable entry.
function annotateExecutionMissing(report) {
  const fields = new Set(report.missing.map(item => item.field))
  const missing = (field, value) => {
    if ((value === null || value === undefined || (typeof value === 'object' && !Object.keys(value).length)) && !fields.has(field)) {
      report.missing.push({ field, state: 'unknown', reason: 'The producer did not record this fact.' })
      fields.add(field)
    }
  }
  missing('producer.version', report.producer.version)
  missing('generator.name', report.generator.name)
  report.subjects.forEach((subject, s) => { if (subject.kind === 'git') missing(`subjects[${s}].repository`, subject.repository) })
  report.runs.forEach((run, r) => {
    for (const field of ['origin', 'command', 'environment']) missing(`runs[${r}].${field}`, run[field])
    run.checks.forEach((check, c) => {
      for (const field of ['exit_code', 'duration_s']) missing(`runs[${r}].checks[${c}].${field}`, check[field])
      check.attempts.forEach((attempt, a) => {
        for (const field of ['exit_code', 'duration_s']) missing(`runs[${r}].checks[${c}].attempts[${a}].${field}`, attempt[field])
      })
    })
  })
}

// Lossless supplementary facts, shared by the human formats. Main tables stay
// readable; stable field paths retain exact IDs, per-attempt associations and
// producer metadata without a second interpretation or a rounded-away duration.
function recordedFacts(report) {
  const rows = []
  const walk = (item, path) => {
    if (path.endsWith('.diagnostic.text')) { rows.push([path, 'Verbatim in Diagnostics']); return }
    if (item && typeof item === 'object' && Object.keys(item).length) {
      for (const [key, value] of Object.entries(item)) walk(value, Array.isArray(item) ? `${path}[${key}]` : path ? `${path}.${key}` : key)
    } else rows.push([path, JSON.stringify(item)])
  }
  const { counts, coverage, history, gaps, summary, ...facts } = report
  walk(facts, '')
  return rows
}

// An explicit null total stays unknown; only an omitted total is taken from the listed items.
function scopeTotal(scope) {
  if (Number.isInteger(scope?.total)) return scope.total
  if (scope?.total !== undefined && scope?.total !== null) throw new Error('invalid system report: scope.total must be an integer, null (unknown) or omitted')
  if (scope?.total === null || !Array.isArray(scope?.items)) return null
  return scope.items.length
}

function runCounts(run, unit) {
  const counts = Object.fromEntries(OUTCOMES.map(outcome => [outcome, 0]))
  for (const check of run.checks) counts[check.outcome] += 1
  counts.not_run += run.scope.not_run.length
  return { run: run.id, unit, executed: run.checks.filter(ranHere).length, listed: run.checks.length + run.scope.not_run.length, ...counts }
}

// For every subject: which declared scope items ran there, and whether that
// set is the complete declared scope. Every recorded outcome on the subject
// counts: a later pass never hides an earlier failure on the same subject, a
// retry, a producer verdict that is not ok or a non-zero exit. Only a complete
// scope with nothing of that kind may be called completely verified.
const notPassedCases = check => (check.counts ? Object.entries(check.counts).filter(([key, value]) => key !== 'unit' && key !== 'passed' && Number.isInteger(value) && value > 0) : [])
const retried = check => check.outcome === 'passed' && check.attempts.some(attempt => attempt.outcome !== 'passed')
function coverage(report) {
  return report.subjects.map(subject => {
    const runs = report.runs.filter(run => run.subject === subject.id)
    const recorded = new Map()
    const add = (name, outcome) => { if (!recorded.has(name)) recorded.set(name, []); recorded.get(name).push(outcome) }
    for (const run of runs) for (const check of run.checks) if (ranHere(check)) add(check.name, check.outcome)
    const executed = [...recorded.keys()]
    const final = name => recorded.get(name).at(-1)
    const total = report.scope.total
    const outside = executed.filter(name => !report.scope.items.includes(name))
    const complete = total !== null && report.scope.items.length === total && report.scope.items.every(name => recorded.has(name))
    const outcomes = Object.fromEntries(OUTCOMES.map(outcome => [outcome, executed.filter(name => final(name) === outcome).length]))
    const checks = runs.flatMap(run => run.checks)
    const earlier = executed.filter(name => final(name) === 'passed' && recorded.get(name).some(outcome => outcome !== 'passed'))
    const afterRetry = [...new Set(checks.filter(retried).map(check => check.name))]
    const cases = [...new Set(checks.filter(check => notPassedCases(check).length).map(check => check.name))]
    const verdicts = runs.filter(run => run.producer_verdict?.value === false).map(run => run.label)
    const reused = [...new Set(checks.filter(check => check.attempts.length && check.attempts.every(attempt => attempt.reused_from)).map(check => check.name))]
    const checkExits = [...new Set(checks.filter(check => check.outcome === 'passed' && check.exit_code !== null && check.exit_code !== 0).map(check => `${check.name} passed with exit code ${check.exit_code}`))]
    const attemptExits = [...new Set(checks.flatMap(check => check.attempts.filter(attempt => attempt.outcome === 'passed' && attempt.exit_code !== null && attempt.exit_code !== 0).map(attempt => `${check.name} attempt ${attempt.number} passed with exit code ${attempt.exit_code}`)))]
    const empty = [...new Set(checks.filter(check => check.outcome === 'passed' && check.counts && Object.entries(check.counts).every(([key, value]) => key === 'unit' || value === 0)).map(check => check.name))]
    const exits = runs.filter(run => run.exit_code !== null && run.exit_code !== 0).map(run => `${run.label} exited ${run.exit_code}`)
    const reasons = [
      ...(executed.some(name => final(name) !== 'passed') ? [`not every ${report.scope.unit} passed`] : []),
      ...(earlier.length ? [`earlier failures on this subject: ${earlier.join(', ')}`] : []),
      ...(afterRetry.length ? [`passed only after a retry: ${afterRetry.join(', ')}`] : []),
      ...(cases.length ? [`cases that did not pass in ${cases.join(', ')}`] : []),
      ...(verdicts.length ? [`producer verdict not ok in ${verdicts.join(', ')}`] : []),
      ...(exits.length ? [exits.join(', ')] : []),
      ...(checkExits.length ? [checkExits.join(', ')] : []),
      ...(attemptExits.length ? [attemptExits.join(', ')] : []),
      ...(reused.length ? [`reused from another run, not executed on this subject: ${reused.join(', ')}`] : []),
      ...(empty.length ? [`no passed cases recorded in ${empty.join(', ')}`] : []),
      ...(outside.length ? [`ran outside the declared scope: ${outside.join(', ')}`] : []),
      ...(total === 0 ? ['the declared scope is empty'] : []),
    ]
    const allPassed = complete && !reasons.length
    const ofTotal = total === null ? `${executed.length} ${plural(report.scope.unit, executed.length)} of an unknown total` : `${executed.length} of ${total} ${plural(report.scope.unit, total)}`
    const statement = !runs.length ? `${subjectName(subject)}: no recorded execution.`
      : allPassed ? `${subjectName(subject)}: all ${total} ${plural(report.scope.unit, total)} in scope passed.`
      : complete ? `${subjectName(subject)}: complete scope ran (${ofTotal}); not completely verified (${reasons.join('; ')}).`
      : `${subjectName(subject)}: ${ofTotal} ran; not completely verified${reasons.length ? ` (${reasons.join('; ')})` : ''}.`
    return { subject: subject.id, runs: runs.map(run => run.id), executed, outside_scope: outside, scope_total: total, complete, all_passed: allPassed, reasons, outcomes, statement }
  })
}

// Every attempt of every check, in run order. Nothing a later run records
// replaces an earlier one.
function history(report) {
  const byName = new Map()
  for (const run of report.runs) for (const check of run.checks) for (const attempt of check.attempts.length ? check.attempts : [{ number: 1, outcome: check.outcome }]) {
    if (!byName.has(check.name)) byName.set(check.name, [])
    byName.get(check.name).push({ run: run.id, subject: run.subject, check: check.id, attempt: attempt.number, outcome: attempt.outcome })
  }
  return [...byName].map(([name, attempts]) => ({ name, attempts }))
}

function derivedGaps(report) {
  const gaps = []
  if (report.scope.total === null) gaps.push(`The total number of ${plural(report.scope.unit, 2)} in scope is unknown.`)
  for (const item of report.coverage) if (!item.all_passed) gaps.push(item.statement)
  for (const run of report.runs) {
    for (const check of run.checks) {
      if (['unmeasured', 'unknown'].includes(check.outcome)) gaps.push(`${check.name} in ${run.label}: ${outcomeLabel(check.outcome).toLowerCase()}; this is not a pass.`)
      const cases = notPassedCases(check)
      if (cases.length) gaps.push(`${check.name} in ${run.label}: ${cases.map(([key, value]) => `${value} ${key}`).join(', ')} ${check.counts.unit ?? 'cases'} did not pass.`)
      if (retried(check)) gaps.push(`${check.name} in ${run.label}: passed only after a retry (${check.attempts.map(attempt => `#${attempt.number} ${outcomeLabel(attempt.outcome)}`).join(', ')}); a retry is not a first-attempt pass.`)
      for (const attempt of check.attempts) if (attempt.reused_from) gaps.push(`${check.name} in ${run.label}: attempt ${attempt.number} reuses an earlier result (${attempt.reused_from}); it did not execute in this run.`)
      for (const attempt of check.attempts) if (attempt.outcome === 'passed' && attempt.exit_code !== null && attempt.exit_code !== 0) gaps.push(`${check.name} in ${run.label}: attempt ${attempt.number} passed with exit code ${attempt.exit_code}; the exit code is reported as recorded.`)
      if (check.diagnostic?.truncated) gaps.push(`${check.name} in ${run.label}: the diagnostic is shortened${check.diagnostic.full_source ? `; full source ${evidenceName(report, check.diagnostic.full_source)}` : ''}.`)
    }
    for (const check of run.checks) if (check.outcome === 'skipped') gaps.push(`${check.name} did not run in ${run.label}: skipped.`)
    for (const item of run.scope.not_run) gaps.push(`${item.name} did not run in ${run.label}${item.reason ? `: ${item.reason}` : ''}.`)
    if (run.exit_code !== null && run.exit_code !== 0 && run.checks.length && run.checks.every(check => check.outcome === 'passed')) gaps.push(`${run.label} exited with code ${run.exit_code} although every recorded check passed; the exit code is reported as recorded.`)
  }
  for (const item of report.evidence) if (item.availability !== 'available') gaps.push(`Evidence ${item.label} is ${item.availability}.`)
  const absent = ASSURANCE_LEVELS.filter(level => report.assurance[level].state !== 'recorded').map(level => level.replaceAll('_', ' '))
  if (absent.length) gaps.push(`Not established by this report: ${absent.join(', ')}.`)
  return gaps
}

function summaryLines(report) {
  return report.coverage.map(item => item.statement)
}

const plural = (unit, count) => (count === 1 ? unit : `${unit}s`)
function subjectName(subject) {
  if (!subject) return 'Unknown subject'
  const revision = subject.revision ? `revision ${subject.revision}` : 'unknown revision'
  const tree = subject.tree_state === 'dirty' ? ' (dirty tree)' : subject.tree_state === 'clean' ? '' : ' (tree state unknown)'
  const git = subject.repository ? `${subject.repository} at ${revision}` : revision
  return `${subject.label ? `${subject.label} ` : ''}${subject.kind === 'git' ? `${git}${tree}` : subject.kind}`.trim()
}
function evidenceName(report, id) {
  const item = report.evidence.find(entry => entry.id === id)
  return item ? `${item.label} (${item.availability})` : `${id} (unknown)`
}

/** Schema problems as readable strings; an empty array is valid. */
export function validateReport(report) {
  const problems = []
  const need = (condition, message) => { if (!condition) problems.push(message) }
  need(report.schema === REPORT_SCHEMA && report.schema_version === REPORT_SCHEMA_VERSION, 'schema and schema_version are required')
  need(typeof report.id === 'string' && report.id, 'id is required')
  need(typeof report.title === 'string' && report.title, 'title is required')
  const missingFields = new Set(report.missing.map(item => item.field))
  const known = (value, field) => need(value !== null && value !== undefined || missingFields.has(field), `${field} is null without a missing-fact entry`)
  known(report.producer.name, 'producer.name')
  known(report.generator.revision, 'generator.revision')
  for (const item of report.missing) need(MISSING_STATES.includes(item.state) && item.reason, `missing ${item.field} needs a state (${MISSING_STATES.join('|')}) and a reason`)
  const subjectIds = new Set(report.subjects.map(item => item.id))
  need(subjectIds.size === report.subjects.length, 'subject ids must be unique')
  need(new Set(report.runs.map(run => run.id)).size === report.runs.length, 'run ids must be unique')
  need(new Set(report.runs.map(run => run.label?.trim())).size === report.runs.length, 'run labels must be unique; every format names runs by label')
  need(new Set(report.scope.items).size === report.scope.items.length, 'scope items must be unique')
  need(report.scope.total === null || Number.isInteger(report.scope.total) && report.scope.total >= 0, 'scope total must be a nonnegative integer or null')
  report.subjects.forEach((subject, index) => {
    need(subject.id, `subjects[${index}].id is required`)
    if (subject.kind === 'git') {
      known(subject.revision, `subjects[${index}].revision`)
      need(subject.revision === null || /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i.test(subject.revision), `subjects[${index}].revision must be an exact Git object ID`)
      known(subject.tree_state, `subjects[${index}].tree_state`)
    }
  })
  need(report.target === null || subjectIds.has(report.target), 'target must name a subject')
  const evidenceIds = new Set(report.evidence.map(item => item.id))
  need(evidenceIds.size === report.evidence.length && report.evidence.every(item => item.id), 'evidence ids must be present and unique')
  need(new Set(report.findings.map(item => item.id)).size === report.findings.length, 'finding ids must be unique')
  for (const item of report.evidence) need(AVAILABILITY.includes(item.availability), `evidence ${item.id} needs availability`)
  const checkIds = new Set()
  report.runs.forEach((run, r) => {
    need(run.id, `runs[${r}].id is required`)
    need(run.label?.trim(), `runs[${r}].label is required`)
    need(subjectIds.has(run.subject), `runs[${r}].subject must name a subject`)
    need(['full', 'partial', 'unknown'].includes(run.scope.kind), `runs[${r}].scope.kind must be full|partial|unknown`)
    known(run.started_at, `runs[${r}].started_at`)
    known(run.finished_at, `runs[${r}].finished_at`)
    known(run.exit_code, `runs[${r}].exit_code`)
    need(run.producer_verdict === null || run.producer_verdict.value === null || typeof run.producer_verdict.value === 'boolean', `runs[${r}].producer_verdict.value must be true, false or null (unknown)`)
    const names = [...run.checks.map(check => check.name), ...run.scope.not_run.map(item => item.name)]
    need(new Set(names).size === names.length, `runs[${r}] lists a check name twice`)
    run.checks.forEach((check, c) => {
      const at = `runs[${r}].checks[${c}]`
      need(!checkIds.has(check.id), `${at}.id ${check.id} is not unique`)
      checkIds.add(check.id)
      need(OUTCOMES.includes(check.outcome), `${at}.outcome must be one of ${OUTCOMES.join('|')}`)
      if (check.counts) {
        need(typeof check.counts.unit === 'string', `${at}.counts.unit is required`)
        const passedCases = check.counts.passed ?? 0
        need(check.outcome !== 'passed' || !(check.counts.failed > 0), `${at} reports failed ${check.counts.unit} as passed`)
        need(Number.isInteger(passedCases), `${at}.counts.passed must be an integer`)
        for (const [key, value] of Object.entries(check.counts)) if (key !== 'unit') need(Number.isInteger(value) && value >= 0, `${at}.counts.${key} must be a whole number`)
      }
      const last = check.attempts.at(-1)
      need(!last || last.outcome === check.outcome || !['passed', 'failed'].includes(check.outcome), `${at}.outcome ${check.outcome} contradicts its last attempt ${last?.outcome}`)
      for (const attempt of check.attempts) {
        need(OUTCOMES.includes(attempt.outcome), `${at}.attempts outcome must be known vocabulary`)
        for (const ref of attempt.evidence) need(evidenceIds.has(ref), `${at}.attempts evidence ${ref} is not listed`)
      }
      if (check.diagnostic?.full_source) need(evidenceIds.has(check.diagnostic.full_source), `${at}.diagnostic.full_source is not listed evidence`)
    })
  })
  const refs = new Set([report.id, ...subjectIds, ...report.runs.map(item => item.id), ...checkIds, ...evidenceIds, ...report.findings.map(item => item.id)])
  for (const item of report.findings) for (const ref of item.refs) need(refs.has(ref), `finding ${item.id} ref ${ref} is not recorded`)
  for (const item of report.findings) need(FINDING_KINDS.includes(item.kind), `finding ${item.id} kind must be ${FINDING_KINDS.join('|')}`)
  for (const level of ASSURANCE_LEVELS) need(ASSURANCE_STATES.includes(report.assurance[level].state), `assurance.${level} must be ${ASSURANCE_STATES.join('|')}`)
  for (const item of report.relations) need(checkIds.has(item.from) && checkIds.has(item.to), `relation ${item.kind} must link recorded checks`)
  return problems
}

// ---------- JSON ----------

/** The structured form. Agents read this; no browser is needed. */
export function renderJson(report) {
  return `${JSON.stringify(report, null, 2)}\n`
}

// ---------- Markdown handoff text ----------

// Markdown is read raw by agents and rendered by viewers: escape what a viewer
// would turn into markup, keep table cells on one line, and fence diagnostics
// with a fence longer than any backtick run inside them.
// Line-start syntax (headings, rules, quotes, list markers) is neutralised too: text always stays text.
const mdText = value => String(value ?? '').replace(/[\r\n]+/g, ' ').trim().replace(/[\\`*_[\]|<>&~]/g, char => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[char] ?? `\\${char}`))
  .replace(/^[#+=-]/, '\\$&').replace(/^(\d+)([.)])/, '$1\\$2')
  .replace(/:/g, '&#58;').replace(/@/g, '&#64;').replace(/www\./gi, match => `${match.slice(0, -1)}&#46;`)
const fence = text => '`'.repeat(Math.max(3, ...[...String(text).matchAll(/`+/g)].map(match => match[0].length + 1)))
const value = (report, item, field) => (item ?? missingText(report, field))
function missingText(report, field) {
  const entry = report.missing.find(item => item.field === field)
  return entry ? `${entry.state}: ${entry.reason}` : 'unknown'
}
const attemptsText = check => check.attempts.map(attempt => `#${attempt.number} ${outcomeLabel(attempt.outcome)}${attempt.exit_code !== null ? `, exit code ${attempt.exit_code}` : ''}${attempt.detail ? ` (${attempt.detail})` : ''}${attempt.reused_from ? ` (reused from ${attempt.reused_from})` : ''}`).join(', ') || 'not recorded'
const countsText = check => (check.counts ? `${Object.entries(check.counts).filter(([key]) => key !== 'unit').map(([key, value]) => `${value} ${key}`).join(', ')} ${check.counts.unit}` : 'not recorded')
const evidenceText = (report, refs) => refs.map(ref => evidenceName(report, ref)).join(', ')
const subjectById = (report, id) => report.subjects.find(item => item.id === id)

export function renderMarkdown(report) {
  const lines = [`# ${mdText(report.title)}`, '']
  lines.push(...report.summary.map(item => `**${mdText(item)}**`), '')
  lines.push('## Subject and execution', '', '| Fact | Value |', '|---|---|')
  for (const [fact, text] of reportFacts(report)) lines.push(`| ${mdText(fact)} | ${mdText(text)} |`)
  lines.push('', '## Runs', '', '| Run | Subject | Tree | Scope | Started | Finished | Exit code | Producer verdict |', '|---|---|---|---|---|---|---:|---|')
  for (const run of report.runs) for (const row of [runRow(report, run)]) lines.push(`| ${row.map(mdText).join(' | ')} |`)
  lines.push('', '## Run environment and out-of-scope work', '', '| Run | Fact | Value |', '|---|---|---|')
  for (const row of contextRows(report)) lines.push(`| ${row.map(mdText).join(' | ')} |`)
  lines.push('', `## Results (${mdText(report.scope.unit)} level)`, '', '| Run | Name | Outcome | Attempts | Exit code | Duration | Cases | Evidence |', '|---|---|---|---|---:|---:|---|---|')
  for (const run of report.runs) {
    for (const check of run.checks) lines.push(`| ${[run.label, check.name, outcomeLabel(check.outcome), attemptsText(check), check.exit_code ?? 'not recorded', durationText(check.duration_s), countsText(check), evidenceText(report, check.attempts.flatMap(item => item.evidence)) || 'none'].map(mdText).join(' | ')} |`)
    for (const item of run.scope.not_run) lines.push(`| ${[run.label, item.name, outcomeLabel('not_run'), 'none', 'not applicable', '—', 'not applicable', item.reason ?? 'no reason recorded'].map(mdText).join(' | ')} |`)
  }
  lines.push('', '## Counts', '', `| Run | Unit | ${OUTCOMES.map(outcomeLabel).join(' | ')} |`, `|---|---|${OUTCOMES.map(() => '---:').join('|')}|`)
  for (const count of report.counts) lines.push(`| ${mdText(runLabel(report, count.run))} | ${mdText(count.unit)} | ${OUTCOMES.map(outcome => count[outcome]).join(' | ')} |`)
  lines.push('', '## Coverage by subject', '', '| Subject | Executed | Scope total | Complete | All passed | Statement |', '|---|---:|---:|---|---|---|')
  for (const item of report.coverage) lines.push(`| ${[subjectName(subjectById(report, item.subject)), item.executed.length, item.scope_total ?? 'unknown', item.complete ? 'yes' : 'no', item.all_passed ? 'yes' : 'no', item.statement].map(mdText).join(' | ')} |`)
  lines.push('', '## Attempt history', '')
  for (const item of report.history) lines.push(`- ${mdText(item.name)}: ${item.attempts.map(attempt => mdText(`${runLabel(report, attempt.run)} on ${subjectName(subjectById(report, attempt.subject))}, attempt ${attempt.attempt}: ${outcomeLabel(attempt.outcome)}`)).join('; ')}`)
  if (report.relations.length) {
    lines.push('', '## Relations', '')
    for (const item of report.relations) lines.push(`- ${mdText(relationText(report, item))}`)
  }
  lines.push('', '## Findings', '')
  if (!report.findings.length) lines.push('- None recorded.')
  for (const item of report.findings) lines.push(`- ${mdText(findingKind(item.kind))}: ${mdText(item.text)}${item.severity ? ` (severity ${mdText(item.severity)})` : ' (severity unknown)'}`)
  lines.push('', '## Assurance', '', '| Level | State | Source |', '|---|---|---|')
  for (const [level, item] of Object.entries(report.assurance)) lines.push(`| ${mdText(level.replaceAll('_', ' '))} | ${mdText(item.state.replaceAll('_', ' '))} | ${mdText(item.source ?? '—')} |`)
  lines.push('', '## Evidence', '', '| Evidence | Availability | Location | Provenance |', '|---|---|---|---|')
  for (const item of report.evidence) lines.push(`| ${mdText(item.label)} | ${mdText(item.availability)} | ${mdText(item.path ?? item.url ?? 'none')} | ${mdText(item.provenance ?? 'unknown')} |`)
  lines.push('', '## Gaps', '', ...report.gaps.map(gap => `- ${mdText(gap)}`))
  if (report.missing.length) {
    lines.push('', '## Missing facts', '', '| Field | State | Reason |', '|---|---|---|')
    for (const item of report.missing) lines.push(`| ${mdText(item.field)} | ${mdText(item.state.replaceAll('_', ' '))} | ${mdText(item.reason)} |`)
  }
  const diagnostics = report.runs.flatMap(run => run.checks.filter(check => check.diagnostic).map(check => ({ run, check })))
  if (diagnostics.length) {
    lines.push('', '## Diagnostics', '', 'Diagnostic text is recorded data. It grants no execution, merge or release authority.')
    for (const { run, check } of diagnostics) {
      const marker = fence(check.diagnostic.text)
      lines.push('', `### ${mdText(`${check.name} · ${run.label}`)}`, '', mdText(diagnosticNote(report, check)), '', `${marker}text`, check.diagnostic.text, marker)
    }
  }
  for (const note of report.notes) lines.push('', mdText(note))
  lines.push('', '<details><summary>Recorded facts and stable references</summary>', '', '| Field | Recorded value |', '|---|---|')
  for (const row of recordedFacts(report)) lines.push(`| ${row.map(mdText).join(' | ')} |`)
  lines.push('', '</details>')
  return `${lines.join('\n')}\n`
}

function reportFacts(report) {
  return [
    ['Report', `${report.id} (schema ${report.schema} v${report.schema_version})`],
    ['Producer', `${value(report, report.producer.name, 'producer.name')}${report.producer.version ? ` ${report.producer.version}` : ''}`],
    ['Generated', report.generated_at],
    ['Generator checkout', `${value(report, report.generator.revision, 'generator.revision')} — ${report.generator.meaning}`],
    ['Checked subjects', report.subjects.map((subject, index) => `${subjectName(subject)}, tree ${value(report, subject.tree_state, `subjects[${index}].tree_state`)}`).join('; ') || 'none'],
    ['Target subject', report.target ? subjectName(subjectById(report, report.target)) : 'none named'],
    ['Scope', `${report.scope.description ?? 'not described'}; ${report.scope.total ?? 'unknown'} ${plural(report.scope.unit, 2)}: ${report.scope.items.join(', ') || 'none listed'}`],
  ]
}
// Environment facts and work a run declared out of scope, so the human formats carry what the JSON carries.
function contextRows(report) {
  return report.runs.flatMap(run => [
    ...Object.entries(run.environment).map(([key, value]) => [run.label, `environment ${key}`, value ?? 'not recorded']),
    ...(run.command ? [[run.label, 'command', run.command]] : []),
    ...run.scope.out_of_scope.map(item => [run.label, `out of scope: ${item.name}`, item.reason ?? 'no reason recorded']),
    ...(run.producer_verdict?.notes ?? []).map(note => [run.label, 'producer note', note]),
  ])
}
function runRow(report, run) {
  const r = report.runs.indexOf(run)
  const subject = subjectById(report, run.subject)
  return [run.label, subjectName(subject), value(report, subject?.tree_state, `subjects[${report.subjects.indexOf(subject)}].tree_state`),
    `${run.scope.kind}${run.scope.description ? `: ${run.scope.description}` : ''}`, value(report, run.started_at, `runs[${r}].started_at`),
    value(report, run.finished_at, `runs[${r}].finished_at`), value(report, run.exit_code, `runs[${r}].exit_code`),
    run.producer_verdict ? `${run.producer_verdict.label ?? (run.producer_verdict.value === null ? 'unknown' : run.producer_verdict.value ? 'ok' : 'not ok')} (${run.producer_verdict.source ?? 'source not recorded'})` : 'not recorded']
}
const runLabel = (report, id) => report.runs.find(run => run.id === id)?.label ?? id
const durationText = seconds => (seconds === null ? 'not recorded' : `${Math.round(seconds)} s`)
const findingKind = kind => ({ observation: 'Observed', suspected_cause: 'Suspected cause', proposed_action: 'Proposed next action' }[kind] ?? kind)
function relationText(report, item) {
  const find = id => { for (const run of report.runs) for (const check of run.checks) if (check.id === id) return { run, check } }
  const from = find(item.from), to = find(item.to)
  const describe = ({ run, check }) => `${check.name} ${outcomeLabel(check.outcome).toLowerCase()} in ${run.label} on ${subjectName(subjectById(report, run.subject))}`
  return `${describe(from)}; later ${describe(to)}${item.note ? `. ${item.note}` : ''}`
}
function diagnosticNote(report, check) {
  const source = check.diagnostic.full_source ? evidenceName(report, check.diagnostic.full_source) : 'none recorded'
  return `${check.diagnostic.truncated ? 'Shortened' : 'Complete'} diagnostic. Full source: ${source}.${check.diagnostic.note ? ` ${check.diagnostic.note}` : ''}`
}

// ---------- HTML ----------

export const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char])

/**
 * Library-neutral HTML blocks for a presentation's class names. Strings are
 * escaped; only `{ html }` cells carry markup a caller has already escaped.
 * Other Groundworks reports reuse these, so every report table, list and fold
 * has one shape.
 */
const TRUSTED = Symbol('system-report trusted markup')
/** Markup a caller has built and escaped itself. Producer data can never carry this marker. */
export const trustedHtml = markup => ({ [TRUSTED]: String(markup) })

export function reportBlocks(c) {
  const cell = value => (value && typeof value === 'object' && TRUSTED in value ? value[TRUSTED] : escapeHtml(value))
  return {
    h: text => `<h3 class="${c.h}">${escapeHtml(text)}</h3>`,
    p: (text, strong = false) => `<p class="${c.p}">${strong ? `<strong>${escapeHtml(text)}</strong>` : cell(text)}</p>`,
    ul: items => `<ul class="${c.list}">${items.map(item => `<li>${cell(item)}</li>`).join('')}</ul>`,
    ol: items => `<ol class="${c.list}">${items.map(item => `<li>${cell(item)}</li>`).join('')}</ol>`,
    table: (label, head, rows, numeric = []) => `<div class="${c.tablebox}" role="region" aria-label="${escapeHtml(label)}" tabindex="0"><table class="${c.table}"><thead><tr>${head.map((text, i) => `<th scope="col"${numeric.includes(i) ? ` ${c.number}` : ''}>${escapeHtml(text)}</th>`).join('')}</tr></thead><tbody>${rows.map(row => `<tr>${row.map((value, i) => `<td${numeric.includes(i) ? ` ${c.number}` : ''}>${cell(value)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`,
    details: (summary, inner, note = '') => `<details class="${c.details ?? ''}"><summary><strong>${escapeHtml(summary)}</strong>${note ? `<span>${escapeHtml(note)}</span>` : ''}</summary>${inner}</details>`,
    blocks: inner => `<div class="${c.blocks}">${inner}</div>`,
  }
}

/**
 * Render HTML through a presentation adapter:
 *   classes: { blocks, h, p, list, tablebox, table, number, details } — design-library class names
 *   card({ title, source, body })        → a structured card; body is trusted markup built here
 *   diagnostic({ title, source, text, fold }) → the library's diagnostic surface (escapes its text)
 *   page({ title, lang, cards })          → a complete, offline-safe document
 * Every producer fact is escaped here before it reaches the adapter.
 */
export function renderHtml(report, presentation = darkPresentation) {
  const { h, p, ul, table } = reportBlocks(presentation.classes)
  const results = report.runs.flatMap(run => [
    ...run.checks.map(check => [run.label, check.name, outcomeLabel(check.outcome), attemptsText(check), check.exit_code ?? 'not recorded', durationText(check.duration_s), countsText(check), evidenceText(report, check.attempts.flatMap(item => item.evidence)) || 'none']),
    ...run.scope.not_run.map(item => [run.label, item.name, outcomeLabel('not_run'), 'none', 'not applicable', '—', 'not applicable', item.reason ?? 'no reason recorded']),
  ])
  const body = `<div class="${presentation.classes.blocks}">${report.summary.map(item => p(item, true)).join('')}`
    + h('Subject and execution') + table('Subject and execution', ['Fact', 'Value'], reportFacts(report))
    + h('Runs') + table('Runs', ['Run', 'Subject', 'Tree', 'Scope', 'Started', 'Finished', 'Exit code', 'Producer verdict'], report.runs.map(run => runRow(report, run)))
    + h('Run environment and out-of-scope work') + table('Run environment and out-of-scope work', ['Run', 'Fact', 'Value'], contextRows(report))
    + h(`Results (${report.scope.unit} level)`) + table('Results', ['Run', 'Name', 'Outcome', 'Attempts', 'Exit code', 'Duration', 'Cases', 'Evidence'], results, [4, 5])
    + h('Counts') + table('Counts', ['Run', 'Unit', ...OUTCOMES.map(outcomeLabel)], report.counts.map(count => [runLabel(report, count.run), count.unit, ...OUTCOMES.map(outcome => count[outcome])]), OUTCOMES.map((_, i) => i + 2))
    + h('Coverage by subject') + table('Coverage by subject', ['Subject', 'Executed', 'Scope total', 'Complete', 'All passed', 'Statement'], report.coverage.map(item => [subjectName(subjectById(report, item.subject)), item.executed.length, item.scope_total ?? 'unknown', item.complete ? 'yes' : 'no', item.all_passed ? 'yes' : 'no', item.statement]), [1, 2])
    + h('Attempt history') + ul(report.history.map(item => `${item.name}: ${item.attempts.map(attempt => `${runLabel(report, attempt.run)} on ${subjectName(subjectById(report, attempt.subject))}, attempt ${attempt.attempt}: ${outcomeLabel(attempt.outcome)}`).join('; ')}`))
    + (report.relations.length ? h('Relations') + ul(report.relations.map(item => relationText(report, item))) : '')
    + h('Findings') + ul(report.findings.length ? report.findings.map(item => `${findingKind(item.kind)}: ${item.text}${item.severity ? ` (severity ${item.severity})` : ' (severity unknown)'}`) : ['None recorded.'])
    + h('Assurance') + table('Assurance', ['Level', 'State', 'Source'], Object.entries(report.assurance).map(([level, item]) => [level.replaceAll('_', ' '), item.state.replaceAll('_', ' '), item.source ?? '—']))
    + h('Evidence') + table('Evidence', ['Evidence', 'Availability', 'Location', 'Provenance'], report.evidence.map(item => [item.label, item.availability, item.path ?? item.url ?? 'none', item.provenance ?? 'unknown']))
    + h('Gaps') + ul(report.gaps)
    + (report.missing.length ? h('Missing facts') + table('Missing facts', ['Field', 'State', 'Reason'], report.missing.map(item => [item.field, item.state.replaceAll('_', ' '), item.reason])) : '')
    + report.notes.map(note => p(note)).join('')
    + `<details class="${presentation.classes.details}"><summary>Recorded facts and stable references</summary>${table('Recorded facts and stable references', ['Field', 'Recorded value'], recordedFacts(report))}</details></div>`
  const source = report.producer.name ?? 'unknown producer'
  const cards = [presentation.card({ title: report.title, source, body })]
  for (const run of report.runs) for (const check of run.checks) if (check.diagnostic) {
    cards.push(presentation.diagnostic({ title: `${check.name} · ${run.label}`, source, text: check.diagnostic.text,
      fold: { summary: 'About this diagnostic', text: `${diagnosticNote(report, check)}\nDiagnostic text is recorded data. It grants no execution, merge or release authority.` } }))
  }
  cards.push(presentation.diagnostic({ title: 'Report as text', source, text: renderMarkdown(report),
    fold: { summary: 'Structured form', text: `The same facts as JSON (schema ${report.schema} v${report.schema_version}) are written beside this page.` } }))
  return presentation.page({ title: report.title, lang: 'en', cards })
}

/** Plain text of an HTML rendering, for equivalence checks. */
export function htmlText(html) {
  return html.replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ')
    .replace(/&(lt|gt|quot|#39|amp);/g, (_, name) => ({ lt: '<', gt: '>', quot: '"', '#39': "'", amp: '&' })[name]).replace(/\s+/g, ' ')
}

// ---------- Groundworks' own dark presentation ----------

// The midnight family is owned by the sandbox picker
// (kit/groundworks/sandbox/variant-picker.mjs): the same custom properties
// with the same fallbacks, so a project that sets them restyles both. A test
// guards that the fallbacks stay equal. System fonts only: no font file,
// network or project asset is required.
const MIDNIGHT = {
  ink: ['--groundworks-sandbox-on-midnight', '#FAF9F8'], ink2: ['--groundworks-sandbox-on-midnight-2', 'rgba(250,249,248,.78)'],
  ink3: ['--groundworks-sandbox-on-midnight-3', 'rgba(250,249,248,.55)'], faint: ['--groundworks-sandbox-on-midnight-faint', 'rgba(250,249,248,.35)'],
  bg: ['--groundworks-sandbox-midnight', '#1A1F26'], bg2: ['--groundworks-sandbox-midnight-2', '#2A3038'],
  deep: ['--groundworks-sandbox-midnight-deep', '#0E1318'], rule: ['--groundworks-sandbox-rule-on-midnight', '#3A4250'],
}
export const MIDNIGHT_TOKENS = MIDNIGHT
const v = key => `var(${MIDNIGHT[key][0]}, ${MIDNIGHT[key][1]})`
const DARK_CSS = `:root{color-scheme:dark}*{box-sizing:border-box}
html.gw-report-page,html.gw-report-page body{margin:0;background:${v('deep')};color:${v('ink2')};font:15px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif}
.gw-report-page main{max-width:120ch;margin:0 auto;padding:clamp(12px,3vw,40px);display:grid;gap:24px}
.gw-card{min-width:0;border:1px solid ${v('rule')};border-radius:14px;background:${v('bg2')};color:${v('ink2')}}
.gw-card__bar{display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px;padding:20px 24px;background:${v('bg')};border-bottom:2px solid ${v('deep')};border-radius:13px 13px 0 0}
.gw-card__heading{flex:1;min-width:0;overflow-wrap:anywhere;font-size:15px}.gw-card__title{font-weight:700;color:${v('ink')}}.gw-card__source{color:${v('ink3')}}
.gw-card__copy{font:inherit;font-size:13px;color:${v('ink')};background:rgba(250,249,248,.08);border:1px solid ${v('rule')};border-radius:8px;padding:4px 12px;cursor:pointer}
.gw-card__copy:hover{background:rgba(250,249,248,.14)}.gw-card__copy:focus-visible,.gw-card summary:focus-visible,.gw-tablebox:focus-visible,.gw-card__text:focus-visible{outline:2px solid ${v('ink')};outline-offset:2px}
.gw-card__status{font-size:13px;color:${v('ink3')}}.gw-card__status:empty{display:none}.gw-quiet{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
.gw-card__body{padding:24px}.gw-card__text{margin:0;padding:24px;white-space:pre-wrap;overflow-wrap:anywhere;font:13px/1.6 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;color:${v('ink2')};tab-size:2}
.gw-card__fold{border-top:1px dashed ${v('rule')}}.gw-card__fold>summary{padding:14px 24px;cursor:pointer;font-size:13px;color:${v('ink2')}}
.gw-card__fold pre{margin:0;padding:0 24px 16px;white-space:pre-wrap;overflow-wrap:anywhere;font:12px/1.6 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
.gw-blocks{display:flex;flex-direction:column;gap:12px}.gw-blocks>*{margin:0;min-width:0}.gw-blocks strong{color:${v('ink')};font-weight:600}
.gw-h{font-size:11px;letter-spacing:.08em;text-transform:uppercase;color:${v('ink3')};font-weight:500}.gw-h:not(:first-child){margin-top:8px}
.gw-p,.gw-list{overflow-wrap:anywhere;min-width:0;font-size:14px;color:${v('ink2')}}.gw-list{padding-left:20px}.gw-list li::marker{color:${v('faint')}}
.gw-tablebox{overflow-x:auto;overscroll-behavior-x:contain}.gw-table{width:100%;border-collapse:collapse;font-size:13px;font-variant-numeric:tabular-nums}
.gw-table th{text-align:left;white-space:nowrap;padding:0 12px 6px 0;font-size:11px;font-weight:500;letter-spacing:.06em;text-transform:uppercase;color:${v('ink3')};border-bottom:1px solid ${v('rule')}}
.gw-table td{padding:6px 12px 6px 0;vertical-align:top;overflow-wrap:anywhere}.gw-table tr+tr td{border-top:1px solid ${v('rule')}}.gw-table [data-number]{text-align:right}
.gw-table small{display:block;color:${v('ink3')}}.gw-card a{color:${v('ink')}}
.gw-details{border:1px solid ${v('rule')};border-radius:10px;padding:12px 16px;background:${v('bg')}}.gw-details>summary{cursor:pointer}.gw-details>summary span{display:block;font-size:13px;color:${v('ink3')}}.gw-details[open]>summary{margin-bottom:12px}
.gw-details>:not(summary)+:not(summary){margin-top:12px}.gw-details p,.gw-details ul{margin:0}
@media (prefers-reduced-motion:reduce){*{transition:none!important}}`

// Copy the card's current text; announce success to screen readers only; on
// failure select it for manual copying and say so. Plain DOM, no dependency.
const COPY_SCRIPT = `for(const card of document.querySelectorAll('.gw-card')){const button=card.querySelector('[data-copy]');if(!button)continue;let busy=false;button.addEventListener('click',async()=>{const text=card.querySelector('.gw-card__text'),status=card.querySelector('.gw-card__status');if(busy||!text||!status)return;busy=true;try{await navigator.clipboard.writeText(text.textContent??'');status.classList.add('gw-quiet');status.textContent='Text copied.'}catch{const selection=getSelection();selection?.removeAllRanges();selection?.selectAllChildren(text);status.classList.remove('gw-quiet');status.textContent='Copy unavailable. The text is selected for manual copying.';text.focus()}finally{busy=false}})}`

function cardHtml({ title, source, content, fold, copy }) {
  const sender = source ? `<span class="gw-card__source"> · ${escapeHtml(source)}</span>` : ''
  const act = copy ? '<button class="gw-card__copy" type="button" data-copy>Copy</button><span class="gw-card__status gw-quiet" role="status" aria-live="polite"></span>' : ''
  const folded = fold ? `<details class="gw-card__fold"><summary>${escapeHtml(fold.summary)}</summary><pre><code>${escapeHtml(fold.text)}</code></pre></details>` : ''
  return `<section class="gw-card" aria-label="${escapeHtml(title)}"><header class="gw-card__bar"><span class="gw-card__heading"><span class="gw-card__title">${escapeHtml(title)}</span>${sender}</span>${act}</header>${content}${folded}</section>`
}

/** A complete offline document; scripts appear only when a card can copy. */
export function darkPage({ title, lang = 'en', cards }) {
  const nonce = randomNonce()
  const scripted = cards.some(card => card.includes('data-copy'))
  const policy = `default-src 'none'; style-src 'nonce-${nonce}'; ${scripted ? `script-src 'nonce-${nonce}'; ` : ''}img-src data:; base-uri 'none'; form-action 'none'`
  return `<!doctype html><html lang="${escapeHtml(lang)}" class="gw-report-page"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${policy}"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>${escapeHtml(title)}</title><style nonce="${nonce}">${DARK_CSS}</style></head><body><main><h1 class="gw-quiet">${escapeHtml(title)}</h1>${cards.join('')}</main>${scripted ? `<script nonce="${nonce}">${COPY_SCRIPT}</script>` : ''}</body></html>\n`
}

function randomNonce() {
  const bytes = new Uint8Array(18)
  globalThis.crypto.getRandomValues(bytes)
  return btoa(String.fromCharCode(...bytes))
}

/** Groundworks' neutral presentation. A project adapter may pass its own design library instead. */
export const darkPresentation = {
  classes: { blocks: 'gw-blocks', h: 'gw-h', p: 'gw-p', list: 'gw-list', tablebox: 'gw-tablebox', table: 'gw-table', number: 'data-number', details: 'gw-details' },
  card: ({ title, source, body }) => cardHtml({ title, source, content: `<div class="gw-card__body">${body}</div>` }),
  diagnostic: ({ title, source, text, fold }) => cardHtml({ title, source, content: `<pre class="gw-card__text" tabindex="0"><code>${escapeHtml(text)}</code></pre>`, fold, copy: true }),
  page: ({ title, lang, cards }) => darkPage({ title, lang, cards }),
}