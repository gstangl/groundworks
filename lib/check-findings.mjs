const duration = value => Number.isFinite(value) && value >= 0
const known = new Set(['product', 'test', 'infrastructure', 'intended', 'unknown'])

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical)
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]))
  }
  return value
}

function index(rows, name) {
  const values = new Map(), conflicts = new Set()
  for (const row of rows) {
    if (typeof row?.id !== 'string' || !row.id) throw new Error(`Missing ${name} identity`)
    const previous = values.get(row.id)
    if (previous && JSON.stringify(canonical(previous)) !== JSON.stringify(canonical(row))) conflicts.add(row.id)
    values.set(row.id, row)
  }
  for (const id of conflicts) values.delete(id)
  return { values, conflicts }
}

function timeSummary(rows, field) {
  const times = rows.map(row => row[field]).filter(duration).sort((a, b) => a - b)
  const middle = Math.floor(times.length / 2)
  return {
    measured: times.length,
    unknown: rows.length - times.length,
    totalMs: times.reduce((total, ms) => total + ms, 0),
    medianMs: times.length ? (times[middle] + times[Math.ceil(times.length / 2) - 1]) / 2 : null,
    p95Ms: times[Math.ceil(times.length * 0.95) - 1] ?? null,
  }
}

/** Summarize recorded attempts and explicit diagnoses without inferring the cause of a red check. */
export function summarizeFindings({ requests = [], attempts = [], findings = [], gaps = [] } = {}) {
  const queued = index(requests, 'request')
  const runs = index(attempts, 'execution')
  const diagnoses = index(findings, 'finding')
  const requestsById = [...queued.values.values()]
  const costs = [...runs.values.values()]
  const attemptsById = costs.filter(row => !row.costOnly)
  const failures = new Set(attemptsById.filter(attempt => attempt.verdict === 'fail').map(attempt => attempt.id))
  const diagnosedAttempts = new Set()
  const byCheck = new Map()
  for (const run of costs) {
    const group = byCheck.get(run.check) ?? []
    group.push(run)
    byCheck.set(run.check, group)
  }

  return {
    requests: requestsById.length,
    executions: attemptsById.length,
    queue: timeSummary(requestsById, 'waitMs'),
    execution: timeSummary(costs.filter(row => row.costOnly || !row.costAccounted), 'runMs'),
    endings: Object.fromEntries([...new Set(requestsById.map(row => row.ending ?? 'unknown'))]
      .map(ending => [ending, requestsById.filter(row => (row.ending ?? 'unknown') === ending).length])),
    checks: [...byCheck].map(([check, rows]) => ({
      check, executions: rows.filter(row => !row.costOnly).length, failures: rows.filter(row => row.verdict === 'fail').length,
      time: timeSummary(rows.filter(row => row.costOnly || !row.costAccounted), 'runMs'),
    })),
    findings: [...diagnoses.values.values()].map(item => {
      const observed = [...new Set(item.failedAttempts ?? [])].filter(id => failures.has(id))
      for (const id of observed) diagnosedAttempts.add(id)
      const candidates = observed.map(id => runs.values.get(id))
      const ordered = candidates.every(row => Number.isFinite(Date.parse(row.finishedAt)))
        ? candidates.sort((a, b) => Date.parse(a.finishedAt) - Date.parse(b.finishedAt)) : []
      const first = ordered[0] && Date.parse(ordered[0].finishedAt) !== Date.parse(ordered[1]?.finishedAt)
        ? ordered[0] : null
      const cause = known.has(item.cause) ? item.cause : 'unknown'
      const retest = runs.values.get(item.retestAttempt)
      return {
        id: item.id, cause, impact: item.impact ?? null, firstDetection: first?.id ?? null,
        checks: [...new Set(candidates.map(row => row.check))], observedFailures: candidates.length,
        missingFailureLinks: [...new Set(item.failedAttempts ?? [])].length - observed.length,
        missed: item.missed === true && item.priorCoverage === 'verified' && !observed.length,
        resolved: Boolean(cause !== 'unknown' && item.repairRef && retest?.verdict === 'pass' && item.verifiedRepair === true),
        investigationMs: duration(item.investigationMs) ? item.investigationMs : null,
      }
    }),
    undiagnosedFailures: [...failures].filter(id => !diagnosedAttempts.has(id)).length,
    gaps: { sources: gaps, conflictingRequests: queued.conflicts.size,
      conflictingExecutions: runs.conflicts.size, conflictingFindings: diagnoses.conflicts.size },
  }
}

const fallbackDiagnosis = 'Read this check’s recorded log on the tested revision and identify the first failing assertion or prerequisite. If a prerequisite failed, restore it and rerun. If an assertion reproduced, compare its expected result with the applicable requirement before changing code or the test.'

/** Add a concrete diagnostic to each red check. Diagnostic input is display-only. */
export function findingsForFailedChecks(runs, diagnose = () => null) {
  return runs.flatMap(run => run.checks.filter(check => check.outcome === 'failed').map(check => {
    const diagnosis = diagnose(check, run)
    const detail = check.attempts?.at(-1)?.detail
    return {
      kind: 'observation',
      text: `${check.name} failed in ${run.label}${detail ? ` (${detail})` : ''}. ${diagnosis?.trim() || fallbackDiagnosis}`,
      refs: [check.id],
    }
  }))
}
