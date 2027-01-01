const subjectId = /^[a-f0-9]{40}(?:[a-f0-9]{24})?$/
const supportedOutcomes = new Set(['queued', 'running', 'pass', 'fail', 'deferred', 'unknown'])

function matchingProof(record, subject, now) {
  return ['base', 'target', 'policy', 'runner', 'inputs'].every(key => (
    typeof subject[key] === 'string' && subject[key] && record[key] === subject[key]
  )) && (subject.requiresCI !== true || record.source === 'ci') && Number.isFinite(now) && Number.isFinite(Date.parse(record.finishedAt)) &&
    Date.parse(record.finishedAt) <= now && Date.parse(record.expiresAt) > now
}

/** Assess normalized, previously verified evidence for an optional release policy. */
export function assessReleasePolicy({ subject, evidence, deferrals, now, criticalChecks }) {
  const blockers = []
  if (!subjectId.test(subject.base) || !subjectId.test(subject.target) || subject.base === subject.target || subject.stagingDeployed !== subject.target || subject.productionBase !== subject.base || subject.ancestor !== true) blockers.push('range-not-confirmed')
  if (subject.riskKnown !== true || !Array.isArray(subject.affectedChecks) ||
      subject.affectedChecks.some(id => typeof id !== 'string' || !id)) blockers.push('risk-unknown-use-strict-plan')
  if (subject.laterFailure === true) blockers.push('later-failure')
  const rows = new Map()
  const required = new Set([...criticalChecks, ...(Array.isArray(subject.affectedChecks) ? subject.affectedChecks : [])])
  for (const id of required) {
    const candidates = evidence.filter(row => row.id === id && row.kind === 'qualification')
    const result = candidates.length === 1 && matchingProof(candidates[0], subject, now)
      ? candidates[0].outcome : 'unknown'
    const outcome = supportedOutcomes.has(result) ? result : 'unknown'
    if (outcome !== 'pass') blockers.push(id)
    rows.set(id, { id, outcome, role: 'blocking' })
  }
  for (const rule of deferrals) {
    if (![rule.id, rule.owner, rule.reason, rule.reviewTrigger].every(value => typeof value === 'string' && value.trim()) || rows.has(rule.id)) {
      blockers.push('invalid-deferral')
      continue
    }
    const proof = evidence.filter(row => row.id === rule.id && row.kind === 'nightly')
    const verified = proof.length === 1 && matchingProof(proof[0], subject, now)
    rows.set(rule.id, { id: rule.id, outcome: 'deferred', role: 'named-deferral',
      proof: verified ? proof[0].outcome : 'unknown' })
    if (!verified || proof[0].outcome !== 'pass') blockers.push(rule.id)
  }
  if (subject.migration && !Array.isArray(subject.migration.pending)) blockers.push('migration-unknown')
  if (subject.migration?.pending?.length) {
    const migration = subject.migration
    if (migration.additive !== true || migration.rehearsed !== true || migration.backupVerified !== true ||
        migration.consentBase !== subject.base || migration.consentTarget !== subject.target ||
        JSON.stringify(migration.pending) !== JSON.stringify(migration.approved)) blockers.push('migration')
  }
  return { checks: [...rows.values()], blockers }
}
