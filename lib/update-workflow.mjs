// The accepted update journey. Import everything before npm replaces the
// running package; use the installed CLI for reconciliation and verification.
import fs from 'node:fs';
import { dirname, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { PACKAGE_NAME } from './paths.mjs';
import { confinedPath } from './references.mjs';
import { compareVersions } from './updates.mjs';
import { planUpgrade, applyUpgrade, exactPackageVersion, runOperation } from './operations-upgrade.mjs';
import { obtainUpdatePackage } from './update-download.mjs';

const HASH = /^[a-f0-9]{64}$/;
const json = value => `${JSON.stringify(value, null, 2)}\n`;
const read = (root, file) => JSON.parse(fs.readFileSync(confinedPath(root, file, { mustExist: true }), 'utf8'));
const limitation = 'Recovery restores recorded project files, not node_modules, npm caches, downloads or external effects. Reinstall the original reviewed package when needed.';

function save(root, file, value) {
  const path = confinedPath(root, file);
  const bytes = json(value);
  if (fs.existsSync(path)) {
    if (fs.readFileSync(path, 'utf8') !== bytes) throw new Error(`Saved update artifact changed: ${file}`);
    return file;
  }
  fs.mkdirSync(dirname(path), { recursive: true });
  fs.writeFileSync(path, bytes, { flag: 'wx', mode: 0o600 });
  return file;
}

function installed(root) {
  const project = read(root, 'package.json');
  if (!project.dependencies?.[PACKAGE_NAME] && !project.devDependencies?.[PACKAGE_NAME]) throw new Error(`The project must declare a local ${PACKAGE_NAME} dependency; global, hoisted or unknown installations require deliberate migration.`);
  let metadata;
  try { metadata = read(root, `node_modules/${PACKAGE_NAME}/package.json`); }
  catch (error) { throw new Error(`A direct project-local ${PACKAGE_NAME} installation is required: ${error.message}`); }
  if (metadata.name !== PACKAGE_NAME || !exactPackageVersion(metadata.version)) throw new Error('The local installed package has an unknown identity or version; reconcile it before updating.');
  return { version: metadata.version, cli: confinedPath(root, `node_modules/${PACKAGE_NAME}/bin/groundworks.mjs`, { mustExist: true }) };
}

function assertResolved(root) {
  for (const file of ['.groundworks/updates/upgrade.lock', '.groundworks/update.lock']) {
    if (fs.existsSync(confinedPath(root, file, { allowDirectory: true }))) throw new Error(`An update lock remains at ${file}. Inspect the running operation and its recovery journal before continuing.`);
  }
  for (const [directory, complete, command] of [
    ['.groundworks/updates/upgrades', ['complete', 'recovered'], 'upgrade recover'],
    ['.groundworks/updates', ['applied', 'rolled_back'], 'update --rollback'],
  ]) {
    const path = confinedPath(root, directory, { allowDirectory: true });
    if (!fs.existsSync(path)) continue;
    for (const name of fs.readdirSync(path).filter(name => /^[a-f0-9]{64}\.json$/.test(name))) {
      const file = `${directory}/${name}`;
      let journal;
      try { journal = read(root, file); }
      catch { throw new Error(`Cannot inspect update journal ${file}; preserve it and resolve its state before continuing.`); }
      if (!complete.includes(journal.state)) {
        const error = new Error(`An earlier update is unresolved (${journal.state ?? 'unknown state'}): ${file}. Inspect groundworks ${command} ${name.slice(0, -5)} before continuing.`);
        error.journal = file;
        throw error;
      }
    }
  }
}

function parseOutcome(outcome, label) {
  let data;
  try { data = JSON.parse(outcome.stdout); }
  catch { throw new Error(`${label} did not return supported JSON (exit ${outcome.code}).`); }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error(`${label} returned an unsupported result.`);
  return data;
}

async function reconcileCurrent(root, current, result, run) {
  const outcome = await run(process.execPath, [current.cli, 'update', root, '--plan', '--json'], { cwd: root });
  const plan = parseOutcome(outcome, 'Installed-package reconciliation plan');
  result.steps.push({ step: 'reconciliation-plan', code: outcome.code });
  if (plan.type !== 'groundworks-update-plan' || !HASH.test(plan.id) || plan.root?.path !== root || plan.package?.name !== PACKAGE_NAME || plan.package?.version !== current.version || !Array.isArray(plan.files)) throw new Error('Installed package returned an incompatible reconciliation plan.');
  for (const row of plan.files) {
    confinedPath(root, row?.file);
    if (!['create', 'update', 'unchanged', 'preserved', 'conflict'].includes(row.action)) throw new Error('Installed package returned an unknown reconciliation action.');
  }
  const conflicts = plan.files.filter(row => row.action === 'conflict');
  if (conflicts.length) {
    result.conflicts = conflicts.map(row => ({ file: row.file, kind: row.kind, release_changes: row.reason ? !/^No recorded original/.test(row.reason) : null, reason: row.reason }));
    throw new Error(conflictMessage(current.version, result.conflicts, { preserved: plan.files.filter(row => row.action === 'preserved'), installed: true }));
  }
  if (outcome.code !== 0) throw new Error(`Installed-package reconciliation plan failed (exit ${outcome.code}).`);
  if (!plan.files.some(row => ['create', 'update'].includes(row.action))) {
    result.managed_files = { status: 'unchanged', written: [], journal: null };
    return;
  }
  result.plan_file = save(root, `.groundworks/updates/plans/local-${plan.id}.json`, plan);
  const applied = await run(process.execPath, [current.cli, 'update', root, '--apply', result.plan_file, '--json'], { cwd: root });
  result.managed_files = parseOutcome(applied, 'Installed-package reconciliation');
  result.steps.push({ step: 'managed-files', code: applied.code, result: result.managed_files });
  result.journal = result.managed_files.journal ?? null;
  if (!result.journal && fs.existsSync(confinedPath(root, `.groundworks/updates/${plan.id}.json`))) result.journal = `.groundworks/updates/${plan.id}.json`;
  if (applied.code !== 0 || !['applied', 'unchanged'].includes(result.managed_files.status)) throw new Error(`Installed-package reconciliation failed (exit ${applied.code}).`);
}

const CHECKS = [['doctor', '--project', null, '--json'], ['check', null, '--json'], ['skills', 'check', null, '--json']];

// Failing findings become comparable keys, so a check that already failed
// before the update is not reported as a failure the update introduced.
function failureKeys(row) {
  if (row.timed_out) return ['structural|timed out'];
  if (!row.result) return [`unreadable result|exit ${row.code}`];
  const findings = Array.isArray(row.result.findings) ? row.result.findings : [];
  const keys = row.command === 'doctor'
    ? findings.filter(finding => finding?.severity === 'error').map(finding => `${finding.id ?? ''}|${finding.message ?? ''}`)
    : findings.filter(finding => finding?.level === 'fail').map(finding => `${finding.area ?? finding.id ?? ''}|${finding.file ?? ''}|${finding.message ?? ''}`);
  if (row.result.error) keys.push(`error|${typeof row.result.error === 'string' ? row.result.error : row.result.error.message ?? ''}`);
  return keys.length ? [...new Set(keys)] : [`structural|exit ${row.code}`];
}

async function runChecks(root, cli, run) {
  const rows = [];
  for (const template of CHECKS) {
    const args = template.map(value => value ?? root);
    const command = args[0] === 'skills' ? 'skills check' : args[0];
    const row = { command, code: null };
    rows.push(row);
    try {
      const outcome = await run(process.execPath, [cli, ...args], { cwd: root });
      Object.assign(row, { code: outcome.code, stdout: outcome.stdout, stderr: outcome.stderr, timed_out: outcome.timed_out ?? false });
      row.result = parseOutcome(outcome, command);
      const valid = command === 'doctor' ? row.result.healthy === true : Array.isArray(row.result.findings) && row.result.summary?.fail === 0 && !row.result.findings.some(finding => finding.level === 'fail');
      if (outcome.code !== 0 || outcome.timed_out || row.result.error || !valid) throw new Error(`${command} did not pass structural verification.`);
      row.passed = true;
    } catch (error) { row.passed = false; row.error = error.message; }
  }
  return rows;
}

// Recorded with the still-installed CLI before anything changes. A missing
// baseline only means every later failure counts as new.
async function recordPreviousChecks(root, cli, result, run) {
  try {
    const rows = await runChecks(root, cli, run);
    result.previous_verification = rows.map(row => ({ command: row.command, passed: row.passed, ...(row.passed ? {} : { failures: failureKeys(row) }) }));
  } catch (error) { result.previous_verification = { unavailable: error.message }; }
}

async function verify(root, version, result, run) {
  const current = installed(root);
  if (current.version !== version) throw new Error(`Expected ${PACKAGE_NAME}@${version}; the project contains ${current.version}.`);
  result.installed_version = current.version;
  result.verification.push(...await runChecks(root, current.cli, run));
  const previous = Array.isArray(result.previous_verification) ? result.previous_verification : [];
  const summary = { new_failures: [], preexisting_failures: [] };
  for (const row of result.verification.filter(row => !row.passed)) {
    const before = previous.find(item => item.command === row.command);
    const keys = failureKeys(row);
    const known = new Set(before && !before.passed ? before.failures : []);
    row.preexisting_failures = keys.filter(key => known.has(key));
    row.new_failures = keys.filter(key => !known.has(key));
    if (row.preexisting_failures.length) summary.preexisting_failures.push({ command: row.command, count: row.preexisting_failures.length });
    if (row.new_failures.length) summary.new_failures.push({ command: row.command, count: row.new_failures.length });
  }
  result.verification_summary = summary;
  const describe = rows => rows.map(row => `${row.command} (${row.count})`).join(', ');
  if (summary.new_failures.length) {
    throw new Error(`Package ${version} is installed, but verification found new failures: ${describe(summary.new_failures)}.${summary.preexisting_failures.length ? ` Already failing before the update: ${describe(summary.preexisting_failures)}.` : ''} Inspect the recorded findings; installation alone is not a completed update.`);
  }
}

// Names, per file, whether the release changes it and how to reconcile.
export function conflictMessage(version, rows, { preserved = [], installed: done = false } = {}) {
  const changes = row => row.release_changes === true ? 'the release changes it' : row.release_changes === false ? 'the release leaves it unchanged' : 'release change unknown';
  const lines = [done ? 'Managed-file customizations need deliberate reconciliation:' : 'Managed-file customizations need deliberate reconciliation before installation; nothing was installed:'];
  for (const row of rows) lines.push(`- ${row.file}: customized here; ${changes(row)}. ${row.reason ?? ''}`.trimEnd());
  if (preserved.length) lines.push(`Kept without blocking, because ${version} leaves them unchanged: ${preserved.map(row => row.file).join(', ')}.`);
  if (rows.some(row => row.kind === 'kit' && row.file.endsWith('.md') && row.original_source)) {
    lines.push('With the target release CLI and the previous package archive, preview a reviewed guide merge using groundworks update --plan --merge-from <old.tgz> --output merge.json.');
  }
  lines.push(`Reconcile each blocking file: keep a copy of the project text, set the file to its package original${rows.some(row => row.original_source) ? ` (${rows.filter(row => row.original_source).map(row => row.original_source).join(', ')})` : ''}, rerun this update, then merge the project changes into the ${version} text.`);
  return lines.join('\n');
}

function refuseConflicts(result, plan, version) {
  result.customizations = plan.customizations;
  const blocking = plan.existing_conflicts;
  if (!blocking.length) return;
  result.conflicts = blocking;
  throw new Error(conflictMessage(version, blocking, { preserved: plan.customizations.filter(row => row.blocking === false) }));
}

export async function performUpdate(root, { version, tarball } = {}, { run = runOperation, obtain = obtainUpdatePackage } = {}) {
  const result = { schema_version: 1, type: 'groundworks-complete-update', status: 'incomplete', package: { name: PACKAGE_NAME, version }, steps: [], verification: [], recovery_limitation: limitation, proof_boundary: 'Installed identity, framework structure and selected adapter checks only; no application tests or human acceptance.' };
  let record = false;
  const saveResult = () => {
    const file = `.groundworks/updates/workflows/${randomUUID()}.json`;
    save(root, file, { ...result, verification_file: file });
    result.verification_file = file;
  };
  try {
    if (!exactPackageVersion(version)) throw new Error('Update requires an exact package version, not a tag or range.');
    // This preflight reads manager ownership and the old installed baseline
    // before any download, temporary archive or project write is permitted.
    const preflight = planUpgrade(root, { version, ...(tarball ? { tarball } : {}) });
    root = preflight.root.path;
    assertResolved(root);
    const current = installed(root);
    result.previous_version = current.version;
    if (compareVersions(version, current.version) < 0) throw new Error(`Refusing to downgrade ${current.version} to ${version}; choose deliberate package recovery instead.`);
    if (version === current.version) {
      record = true;
      await recordPreviousChecks(root, current.cli, result, run);
      await reconcileCurrent(root, current, result, run);
    } else {
      refuseConflicts(result, preflight, version);
      const artifact = tarball ? { path: preflight.source.path, source: { kind: 'local-tarball', version }, integrity: { algorithm: 'sha256', digest: preflight.source.hash, release_checksum_verified: false, authenticity: 'not-independently-verified' } } : await obtain(root, version, { run });
      result.artifact = artifact;
      const plan = planUpgrade(root, { version, tarball: artifact.path });
      for (const key of ['root', 'package_files', 'kit_plan_id', 'baseline_migration', 'project_files', 'dependency_kind']) {
        if (JSON.stringify(plan[key]) !== JSON.stringify(preflight[key])) throw new Error(`Project update inputs changed while obtaining the package (${key}); preserve the edit and start again.`);
      }
      refuseConflicts(result, plan, version);
      assertResolved(root);
      await recordPreviousChecks(root, current.cli, result, run);
      result.plan_file = save(root, `.groundworks/updates/plans/${plan.id}.json`, plan);
      record = true;
      result.steps.push({ step: 'package-obtained', package: plan.source });
      const applied = await applyUpgrade(root, plan, { run });
      result.journal = applied.journal;
      result.reinstall_artifact = applied.package_artifact;
      result.unrelated_lockfile_changes = applied.unrelated_lockfile_changes;
      result.managed_files = applied.managed_files;
      result.steps.push({ step: 'package-and-managed-files', result: applied });
    }
    await verify(root, version, result, run);
    result.status = version === result.previous_version && result.managed_files?.status === 'unchanged' ? 'unchanged' : 'complete';
    saveResult();
    return result;
  } catch (error) {
    result.status = 'incomplete';
    result.error = error.message;
    if (error.journal) result.journal = error.journal;
    if (result.journal?.startsWith('.groundworks/updates/upgrades/')) {
      const id = result.journal.split('/').at(-1).replace(/\.json$/, '');
      result.recovery = `Inspect groundworks upgrade recover ${id}; use --write only after reviewing the recorded changes.`;
      try {
        const journal = read(root, result.journal);
        result.upgrade_state = journal.state;
        result.upgrade_steps = journal.steps;
        result.unrelated_lockfile_changes = journal.unrelated_lockfile_changes;
      } catch { /* Preserve the original failure. */ }
    } else if (/^\.groundworks\/updates\/[a-f0-9]{64}\.json$/.test(result.journal ?? '')) {
      const id = result.journal.split('/').at(-1).replace(/\.json$/, '');
      result.recovery = `Inspect the local journal, then use groundworks update --rollback ${id} if its recorded changes should be restored.`;
    }
    try { result.installed_version = installed(resolve(root)).version; } catch { /* Installation identity is unknown. */ }
    if (record && !result.verification_file) {
      try { saveResult(); } catch (failure) { result.evidence_error = failure.message; }
    }
    error.update = result;
    throw error;
  }
}
