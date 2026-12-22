// A project-local npm journey. Journaled project files are recoverable;
// node_modules, npm caches and remote effects are explicitly outside rollback.
import fs from 'node:fs';
import { dirname, isAbsolute, resolve, relative } from 'node:path';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { isDeepStrictEqual } from 'node:util';
import { PACKAGE_DIR, PACKAGE_NAME, kitPath, skillPolicyPath } from './paths.mjs';
import { confinedPath } from './references.mjs';
import { classifyManaged, planUpdate, recordedOriginals } from './reconcile.mjs';
import { loadManifest, resolveSkillSource } from './skills.mjs';
import { packageAdapterHashes, packagePolicyHash, verifiedBaseline } from './operations-baseline.mjs';
import { readTarball } from './package-archive.mjs';

const VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;
export const exactPackageVersion = value => typeof value === 'string' && VERSION.test(value) && !value.split('-').slice(1).join('-').split('.').some(part => /^0[0-9]+$/.test(part));
const HASH = /^[a-f0-9]{64}$/;
const PACKAGE_FILES = ['package.json', 'package-lock.json', 'npm-shrinkwrap.json'];
const hash = value => createHash('sha256').update(value).digest('hex');
const json = value => `${JSON.stringify(value, null, 2)}\n`;
const same = (left, right) => JSON.stringify(left) === JSON.stringify(right);
const journalFile = id => `.groundworks/updates/upgrades/${id}.json`;
const limitation = 'Recovery restores only recorded project files. It does not undo node_modules, npm caches, downloads or other external effects. Reinstall the original reviewed package afterward when needed.';
function rootIdentity(root) {
  root = resolve(root);
  if (fs.lstatSync(root).isSymbolicLink()) throw new Error('Project root must not be a symbolic link.');
  root = fs.realpathSync(root);
  const stat = fs.statSync(root);
  return { path: root, device: stat.dev, inode: stat.ino };
}
function state(root, file, contents = false) {
  const target = confinedPath(root, file);
  if (!fs.existsSync(target)) return null;
  const bytes = fs.readFileSync(target);
  return { hash: hash(bytes), mode: fs.statSync(target).mode & 0o777, ...(contents ? { bytes: bytes.toString('base64') } : {}) };
}
const withoutBytes = value => value ? { hash: value.hash, mode: value.mode } : null;
function write(root, file, value) {
  const target = confinedPath(root, file);
  fs.mkdirSync(dirname(target), { recursive: true });
  const temp = `${target}.${process.pid}.tmp`;
  fs.writeFileSync(temp, json(value), { flag: 'wx', mode: 0o600 });
  fs.renameSync(temp, target);
}
function read(root, file) { return JSON.parse(fs.readFileSync(confinedPath(root, file, { mustExist: true }), 'utf8')); }
function packageMetadata(root) { return read(root, `node_modules/${PACKAGE_NAME}/package.json`); }

// Inspect the archive without npm, extraction, project code or network access.
export function inspectTarball(path, version) { return readTarball(path, version).identity; }

// Content hashes of the managed kit files a release archive ships, keyed by
// their package path (`kit/...`). Only hashes leave this function.
export function tarballKit(path, version) { return readTarball(path, version).kit; }


// Compare every customized managed file with the target release before any
// install: a customization blocks only when the release changes the file.
// Without the archive (registry route before download) kit rows stay pending.
function managedCustomizations(root, kit, migration, archive, version) {
  const originals = migration?.value.files ?? recordedOriginals(root);
  const rows = [];
  const targetKit = archive?.kit;
  const existing = kit.files.filter(row => row.before);
  const candidates = new Set(existing.filter(row => row.kind === 'skill' &&
    row.before.hash !== originals[row.file]?.hash).map(row => row.file));
  const adapters = packageAdapterHashes(root, archive?.files, candidates);
  for (const row of existing) {
    const original = originals[row.file]?.hash ?? null;
    if (row.kind !== 'kit') {
      if (!candidates.has(row.file)) continue;
      const target = adapters.get(row.file);
      const adapter = { file: row.file, kind: row.kind, original_source: null };
      if (target) {
        const action = classifyManaged(row.before.hash, target, original);
        if (action === 'preserved') rows.push({ ...adapter, release_changes: false, blocking: false, reason: `Customized here; ${version} leaves this adapter unchanged, so the project text stays.` });
        if (action === 'conflict') rows.push({ ...adapter, release_changes: original ? true : null, blocking: true, reason: original ? `Customized generated adapter; ${version} changes it.` : 'No recorded original proves ownership of this differing adapter.' });
      } else if (original || ['conflict', 'preserved'].includes(row.action)) {
        const blocking = archive || !original ? true : null;
        rows.push({ ...adapter, release_changes: null, blocking, reason: blocking
          ? 'Customized generated adapter; the available package bytes do not prove the target text.'
          : `Customized generated adapter; ${version} is compared when its archive is inspected.` });
      }
      continue;
    }
    const packageFile = relative(PACKAGE_DIR, kitPath(row.file)).split('\\').join('/');
    const installed = `node_modules/${PACKAGE_NAME}/${packageFile}`;
    const originalSource = original && state(root, installed)?.hash === original ? installed : null;
    if (!targetKit) {
      if (original && row.before.hash === original) continue;
      rows.push({ file: row.file, kind: 'kit', release_changes: null, blocking: null, original_source: originalSource, reason: `Customized here; whether ${version} changes it is decided when its archive is inspected, before installation.` });
      continue;
    }
    const target = targetKit.get(packageFile) ?? null;
    if (!target) continue;
    const action = classifyManaged(row.before.hash, target, original);
    if (action === 'preserved') rows.push({ file: row.file, kind: 'kit', release_changes: false, blocking: false, original_source: originalSource, reason: `Customized here; ${version} leaves this file unchanged, so the project text stays.` });
    if (action === 'conflict') rows.push({ file: row.file, kind: 'kit', release_changes: original ? true : null, blocking: true, original_source: originalSource, reason: original ? `Customized here; ${version} changes this file.` : 'Differs from the release and no recorded or installed original proves which text the package shipped.' });
  }
  return rows;
}

export function planUpgrade(root, { version, tarball } = {}) {
  if (!exactPackageVersion(version)) throw new Error('Choose an exact version, for example 1.2.0; ranges and tags are not accepted.');
  const identity = rootIdentity(root);
  root = identity.path;
  const project = read(root, 'package.json');
  if (project.packageManager && !/^npm@/.test(project.packageManager)) throw new Error('This upgrade adapter supports npm projects only. Use the declared manager, then update --plan.');
  if (['pnpm-lock.yaml', 'yarn.lock', 'bun.lock', 'bun.lockb'].some(file => fs.existsSync(confinedPath(root, file)))) throw new Error('A non-npm lockfile exists. Resolve package-manager ownership before using this npm adapter.');
  if (project.dependencies?.groundworks || project.devDependencies?.groundworks) throw new Error('Legacy unscoped dependency needs deliberate migration before this scoped package upgrade.');
  const archive = tarball ? readTarball(isAbsolute(tarball) ? tarball : resolve(root, tarball), version) : null;
  const source = archive ? archive.identity : { kind: 'registry', name: PACKAGE_NAME, version, spec: `${PACKAGE_NAME}@${version}` };
  const kit = planUpdate(root);
  const migration = verifiedBaseline(root);
  const customizations = managedCustomizations(root, kit, migration, archive, version);
  const { manifest } = loadManifest(root);
  const inputs = new Set(kit.files.map(row => row.file));
  const addedPolicies = [];
  if (manifest.runtimes.includes('codex')) {
    for (const entry of manifest.skills) {
      if (entry.source !== 'package') continue;
      const file = relative(root, skillPolicyPath(root, 'codex', entry.name)).split('\\').join('/');
      if (inputs.has(file)) continue;
      const before = state(root, file);
      addedPolicies.push({ file, before });
      if (!before) continue;
      const target = packagePolicyHash(archive?.files, entry);
      if (target === null || target === before.hash) continue;
      customizations.push({ file, kind: 'skill', release_changes: target ? true : null, blocking: archive ? true : null, original_source: null,
        reason: target ? 'The selected release starts managing this existing skill policy.' : 'The selected archive must prove whether the existing skill policy stays untouched.' });
    }
  }
  const sources = manifest.skills.filter(entry => entry.source !== 'package').map(entry => relative(root, resolveSkillSource(root, entry)).split('\\').join('/'));
  const plan = {
    schema_version: 1, type: 'groundworks-upgrade-plan', root: identity, source,
    dependency_kind: project.dependencies?.[PACKAGE_NAME] ? 'production' : 'development',
    package_files: PACKAGE_FILES.map(file => ({ file, before: state(root, file, true) })),
    kit_plan_id: kit.id,
    baseline_migration: migration,
    project_files: [...kit.files.map(row => ({ file: row.file, before: row.before })), ...sources.map(file => ({ file, before: state(root, file) })), ...addedPolicies, { file: 'groundworks/skills.json', before: state(root, 'groundworks/skills.json') }, { file: '.groundworks/installation.json', before: state(root, '.groundworks/installation.json') }],
    customizations,
    existing_conflicts: customizations.filter(row => row.blocking === true),
    steps: [...(migration ? ['Import baseline ownership only for files matching the bound old installed package.'] : []), 'Install the exact package locally with npm lifecycle scripts disabled.', 'Check installed package name and version.', 'Plan managed-file reconciliation using the installed CLI.', 'Stop on customizations the release changes; keep customizations it leaves unchanged; otherwise apply the bound local plan.'],
    network_access: 'Only explicit apply may invoke npm and access the configured registry; even tarball installs may resolve other project dependencies.', recovery_limitation: limitation,
  };
  return { ...plan, id: hash(json(plan)) };
}
function validatePlan(root, plan, { source = true } = {}) {
  const { id, ...body } = plan ?? {};
  if (plan?.schema_version !== 1 || plan.type !== 'groundworks-upgrade-plan' || !HASH.test(id) || id !== hash(json(body))) throw new Error('Invalid or modified upgrade plan.');
  if (!same(rootIdentity(root), plan.root)) throw new Error('Upgrade plan belongs to a different or replaced project root.');
  if (!exactPackageVersion(plan.source?.version) || plan.source?.name !== PACKAGE_NAME || !['tarball', 'registry'].includes(plan.source.kind)) throw new Error('Invalid package target.');
  if (!same(plan.package_files.map(row => row.file), PACKAGE_FILES)) throw new Error('Invalid package recovery targets.');
  for (const row of plan.package_files) if (row.before && (!HASH.test(row.before.hash) || hash(Buffer.from(row.before.bytes, 'base64')) !== row.before.hash || !Number.isInteger(row.before.mode))) throw new Error('Invalid package recovery bytes.');
  for (const row of plan.project_files) confinedPath(root, row.file);
  if (plan.baseline_migration) {
    const migration = plan.baseline_migration;
    if (migration.file !== '.groundworks/installation.json' || hash(json(migration.value)) !== migration.after?.hash || (migration.before && hash(Buffer.from(migration.before.bytes, 'base64')) !== migration.before.hash)) throw new Error('Invalid baseline migration recovery data.');
    for (const row of migration.sources) confinedPath(root, row.file);
  }
  if (source && plan.source.kind === 'tarball' && !same(inspectTarball(plan.source.path, plan.source.version), plan.source)) throw new Error('Tarball changed after the plan was prepared.');
}
const packageTargets = plan => [...plan.package_files, ...(plan.baseline_migration ? [{ file: plan.baseline_migration.file, before: plan.baseline_migration.before }] : [])];
const afterFiles = (root, plan) => packageTargets(plan).map(row => ({ file: row.file, after: state(root, row.file) }));

function withoutGroundworks(entry) {
  const result = { ...entry };
  for (const section of ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']) {
    if (!Object.hasOwn(result[section] ?? {}, PACKAGE_NAME)) continue;
    result[section] = { ...result[section] };
    delete result[section][PACKAGE_NAME];
    if (!Object.keys(result[section]).length) delete result[section];
  }
  return result;
}

function unrelatedLockfileChanges(root, plan) {
  const result = [];
  for (const { file, before } of plan.package_files) {
    if (file === 'package.json' || !before) continue;
    const after = state(root, file, true);
    if (after?.hash === before.hash) continue;
    if (!after) { result.push({ file, reason: 'Existing lockfile was removed.' }); continue; }
    let old, next;
    try {
      old = JSON.parse(Buffer.from(before.bytes, 'base64'));
      next = JSON.parse(Buffer.from(after.bytes, 'base64'));
    } catch { result.push({ file, reason: 'The changed lockfile could not be compared as JSON.' }); continue; }
    if (Boolean(old?.packages) !== Boolean(next?.packages)) {
      result.push({ file, reason: 'The lockfile package layout changed. Review the dependency diff.' });
      continue;
    }
    const prior = old?.packages ?? old?.dependencies ?? {};
    const current = next?.packages ?? next?.dependencies ?? {};
    const direct = `node_modules/${PACKAGE_NAME}`;
    const entries = [];
    for (const path of [...new Set([...Object.keys(prior), ...Object.keys(current)])].sort()) {
      if (path === direct || path.startsWith(direct + '/node_modules/') || (!old?.packages && path === PACKAGE_NAME)) continue;
      const had = Object.hasOwn(prior, path), has = Object.hasOwn(current, path);
      const oldEntry = path ? prior[path] : withoutGroundworks(prior[path]);
      const newEntry = path ? current[path] : withoutGroundworks(current[path]);
      if (!had) entries.push({ path: path || '.', change: 'added' });
      else if (!has) entries.push({ path: path || '.', change: 'removed' });
      else if (!isDeepStrictEqual(oldEntry, newEntry)) entries.push({ path: path || '.', change: 'changed' });
    }
    if (entries.length) result.push({ file, entries });
  }
  return result;
}
const projectInputs = (plan, seeded) => plan.project_files.map(row => seeded && row.file === plan.baseline_migration?.file ? { ...row, before: plan.baseline_migration.after } : row);
function assertFiles(root, rows, field = 'before') {
  for (const row of rows) if (!same(state(root, row.file), withoutBytes(row[field]))) throw new Error(`Upgrade plan or recovery state is stale: ${row.file} changed. Preserve the later edit and prepare a fresh plan.`);
}
function lock(root) {
  const file = confinedPath(root, '.groundworks/updates/upgrade.lock', { allowDirectory: true });
  fs.mkdirSync(dirname(file), { recursive: true });
  try { fs.mkdirSync(file); } catch (error) { if (error.code === 'EEXIST') throw new Error('Another upgrade holds .groundworks/updates/upgrade.lock. Verify that no installer is running before removing an abandoned lock.'); throw error; }
  return () => fs.rmdirSync(file);
}

export function runOperation(command, args, { cwd, timeout = 600000, env = process.env } = {}) {
  return new Promise((accept, reject) => {
    const child = spawn(command, args, { cwd, env, shell: false, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let stdout = ''; let stderr = ''; let timedOut = false; let killer;
    const retain = (current, chunk) => (current + chunk.toString()).slice(-4 * 1024 * 1024);
    child.stdout.on('data', chunk => { stdout = retain(stdout, chunk); });
    child.stderr.on('data', chunk => { stderr = retain(stderr, chunk); });
    const timer = setTimeout(() => { timedOut = true; child.kill('SIGTERM'); killer = setTimeout(() => child.kill('SIGKILL'), 3000); }, timeout);
    child.on('error', error => { clearTimeout(timer); clearTimeout(killer); reject(error); });
    child.on('close', (code, signal) => { clearTimeout(timer); clearTimeout(killer); accept({ code: code ?? 1, signal, stdout, stderr, timed_out: timedOut }); });
  });
}
function installedCli(root, version) {
  const installed = packageMetadata(root);
  if (installed.name !== PACKAGE_NAME || installed.version !== version) throw new Error(`Installed package identity is not ${PACKAGE_NAME}@${version}.`);
  return confinedPath(root, `node_modules/${PACKAGE_NAME}/bin/groundworks.mjs`, { mustExist: true });
}
function parseRun(run, label, { allowConflict = false } = {}) {
  let data;
  try { data = JSON.parse(run.stdout); } catch { throw new Error(`${label} did not return supported JSON. The installed package may predate local reconciliation.`); }
  if (run.code !== 0 && !(allowConflict && Array.isArray(data.files) && data.files.some(row => row.action === 'conflict'))) throw new Error(`${label} failed: ${data.error ?? run.stderr ?? 'unknown failure'}`);
  return data;
}

export async function applyUpgrade(root, plan, { run = runOperation } = {}) {
  validatePlan(root, plan);
  root = plan.root.path;
  const file = journalFile(plan.id);
  let journal = fs.existsSync(confinedPath(root, file)) ? read(root, file) : null;
  if (journal && !same(journal.plan, plan)) throw new Error('Upgrade journal does not match its plan.');
  if (journal?.state === 'recovered') throw new Error('This upgrade was recovered. Prepare a new plan from the reviewed package state.');
  if (journal?.state === 'complete') {
    installedCli(root, plan.source.version);
    assertFiles(root, journal.after_files, 'after');
    return { schema_version: 1, status: 'unchanged', journal: file, package: plan.source, package_artifact: journal.package_artifact ?? null, unrelated_lockfile_changes: journal.unrelated_lockfile_changes ?? [], recovery_limitation: limitation };
  }
  if (!journal) {
    assertFiles(root, plan.package_files);
    if (planUpdate(root).id !== plan.kit_plan_id) throw new Error('Upgrade plan is stale; managed files or package sources changed.');
  } else if (journal.state === 'installing' || journal.state === 'reconciling') throw new Error(`Upgrade was interrupted during ${journal.state}; inspect upgrade recover ${plan.id} before continuing.`);
  else assertFiles(root, journal.after_files, 'after');
  assertFiles(root, projectInputs(plan, journal?.baseline_seeded));
  const unlock = lock(root);
  const resumed = Boolean(journal);
  journal ??= { schema_version: 1, type: 'groundworks-upgrade-journal', plan, state: 'prepared', steps: [], after_files: packageTargets(plan).map(row => ({ file: row.file, after: withoutBytes(row.before) })) };
  let ownsJournal = resumed;
  try {
    // Repeat the preflight under the operation lock before its first write.
    if (!resumed) {
      if (fs.existsSync(confinedPath(root, file))) throw new Error('Another upgrade completed or attempted this plan; inspect its journal.');
      assertFiles(root, plan.package_files);
      if (planUpdate(root).id !== plan.kit_plan_id) throw new Error('Upgrade plan became stale before installation.');
    } else {
      if (!same(read(root, file), journal)) throw new Error('Upgrade journal changed before the operation lock.');
      assertFiles(root, journal.after_files, 'after');
    }
    assertFiles(root, projectInputs(plan, journal.baseline_seeded));
    if (plan.baseline_migration && !journal.baseline_seeded && !same(verifiedBaseline(root), plan.baseline_migration)) {
      throw new Error('Baseline migration plan is stale or contains unverified ownership; prepare a fresh plan.');
    }
    ownsJournal = true;
    if (plan.baseline_migration && !journal.baseline_seeded) {
      assertFiles(root, plan.baseline_migration.sources);
      journal.state = 'baseline-seeding';
      journal.after_files = [...plan.package_files.map(row => ({ file: row.file, after: withoutBytes(row.before) })), { file: plan.baseline_migration.file, after: plan.baseline_migration.after }];
      write(root, file, journal);
      write(root, plan.baseline_migration.file, plan.baseline_migration.value);
      fs.chmodSync(confinedPath(root, plan.baseline_migration.file), plan.baseline_migration.after.mode);
      journal.baseline_seeded = true;
      journal.state = 'prepared'; write(root, file, journal);
    }
    let cli;
    try { cli = installedCli(root, plan.source.version); } catch { /* Installation below establishes the target identity. */ }
    if (!journal.steps.some(step => step.step === 'npm-install' && step.code === 0)) {
      journal.state = 'installing'; write(root, file, journal);
      let source = `${PACKAGE_NAME}@${plan.source.version}`;
      if (plan.source.kind === 'tarball') {
        const bytes = fs.readFileSync(plan.source.path);
        if (hash(bytes) !== plan.source.hash) throw new Error('Tarball changed before installation.');
        source = confinedPath(root, `.groundworks/packages/gstangl-groundworks-${plan.source.version}-${plan.source.hash}.tgz`);
        fs.mkdirSync(dirname(source), { recursive: true });
        if (fs.existsSync(source) && hash(fs.readFileSync(source)) !== plan.source.hash) throw new Error('Journaled package artifact changed; preserve and inspect it.');
        if (!fs.existsSync(source)) fs.writeFileSync(source, bytes, { flag: 'wx', mode: 0o600 });
        journal.package_artifact = source;
        write(root, file, journal);
      }
      const args = ['install', plan.dependency_kind === 'production' ? '--save-prod' : '--save-dev', '--save-exact', '--ignore-scripts', '--no-audit', '--no-fund', '--', source];
      const outcome = await run(process.platform === 'win32' ? 'npm.cmd' : 'npm', args, { cwd: root });
      journal.steps.push({ step: 'npm-install', ...outcome });
      journal.after_files = afterFiles(root, plan);
      journal.unrelated_lockfile_changes = unrelatedLockfileChanges(root, plan);
      journal.state = outcome.code === 0 ? 'installed' : 'install-failed'; write(root, file, journal);
      if (outcome.code !== 0) throw new Error('npm installation failed; inspect the journal and preview recovery before retrying.');
      cli = installedCli(root, plan.source.version);
    }
    // npm must never be allowed to silently replace project-owned kit inputs.
    assertFiles(root, projectInputs(plan, journal.baseline_seeded));
    journal.state = 'installed'; write(root, file, journal);
    const outcome = await run(process.execPath, [cli, 'update', root, '--plan', '--json'], { cwd: root });
    const kitPlan = parseRun(outcome, 'Installed-package reconciliation plan', { allowConflict: true });
    if (kitPlan.type !== 'groundworks-update-plan' || kitPlan.package?.name !== PACKAGE_NAME || kitPlan.package?.version !== plan.source.version || kitPlan.root?.path !== root) throw new Error('Installed package returned an incompatible reconciliation plan.');
    journal.kit_plan = kitPlan;
    const kitFile = `.groundworks/updates/upgrades/${plan.id}.kit-plan.json`;
    write(root, kitFile, kitPlan);
    if (kitPlan.files.some(row => row.action === 'conflict')) {
      journal.state = 'conflicts'; write(root, file, journal);
      const error = new Error(`Package installed; managed files remain unchanged because customizations conflict: ${kitPlan.files.filter(row => row.action === 'conflict').map(row => row.file).join(', ')}. Reconcile deliberately or recover the package manifests.`);
      error.journal = file; throw error;
    }
    journal.state = 'reconciling'; write(root, file, journal);
    const applied = parseRun(await run(process.execPath, [cli, 'update', root, '--apply', kitFile, '--json'], { cwd: root }), 'Installed-package reconciliation');
    journal.steps.push({ step: 'managed-files', result: applied });
    journal.state = 'complete';
    journal.after_files = [...PACKAGE_FILES, ...new Set([...plan.project_files.map(row => row.file), ...kitPlan.files.map(row => row.file)])].map(file => ({ file, after: state(root, file) }));
    write(root, file, journal);
    return { schema_version: 1, status: 'complete', journal: file, package: { name: PACKAGE_NAME, version: plan.source.version }, package_artifact: journal.package_artifact ?? null, managed_files: applied, unrelated_lockfile_changes: journal.unrelated_lockfile_changes ?? [], recovery_limitation: limitation };
  } catch (error) {
    if (!ownsJournal) throw error;
    journal.error = error.message;
    if (journal.state === 'installing') { journal.state = 'install-failed'; journal.after_files = afterFiles(root, plan); }
    write(root, file, journal);
    error.journal = file;
    throw error;
  } finally { unlock(); }
}

export async function recoverUpgrade(root, id, { write: doWrite = false, run = runOperation } = {}) {
  if (!HASH.test(id)) throw new Error('Recovery needs a journal ID.');
  const file = journalFile(id);
  const journal = read(root, file);
  validatePlan(root, journal.plan, { source: false });
  if (journal.plan.id !== id || journal.type !== 'groundworks-upgrade-journal') throw new Error('Invalid upgrade journal.');
  root = journal.plan.root.path;
  const targets = packageTargets(journal.plan);
  const seeded = row => row.file === journal.plan.baseline_migration?.file ? journal.plan.baseline_migration.after : undefined;
  const after = new Map((journal.after_files ?? []).map(row => [row.file, row.after]));
  const conflicts = targets.filter(row => !same(state(root, row.file), withoutBytes(row.before)) && !same(state(root, row.file), after.get(row.file)) && !same(state(root, row.file), seeded(row))).map(row => row.file);
  const needsKitRecovery = Boolean(journal.kit_plan && (journal.state === 'reconciling' || journal.steps.some(step => step.step === 'managed-files' && step.result?.journal)) && journal.state !== 'recovered');
  const preview = { schema_version: 1, status: 'preview', journal: file, completed_steps: journal.steps, interrupted_at: journal.state, files: targets.map(row => ({ file: row.file, action: same(state(root, row.file), withoutBytes(row.before)) ? 'unchanged' : 'restore' })), conflicts, managed_file_journal: needsKitRecovery ? journal.kit_plan.id : null, recovery_limitation: limitation };
  if (!doWrite) return preview;
  if (conflicts.length) throw new Error(`Recovery would overwrite later or unrecorded edits: ${conflicts.join(', ')}. Preserve them and reconcile manually.`);
  if (journal.state === 'installing') throw new Error('The installer was interrupted before its resulting files were recorded. Ensure no process is running, inspect package files and use npm to recover deliberately.');
  const unlock = lock(root);
  try {
    if (!same(read(root, file), journal)) throw new Error('Upgrade journal changed before recovery.');
    for (const row of targets) if (!same(state(root, row.file), withoutBytes(row.before)) && !same(state(root, row.file), after.get(row.file)) && !same(state(root, row.file), seeded(row))) throw new Error(`File changed before recovery: ${row.file}`);
    if (needsKitRecovery) {
      // Existing reconciliation rollback checks each byte against both sides.
      const cli = installedCli(root, journal.plan.source.version);
      parseRun(await run(process.execPath, [cli, 'update', root, '--rollback', journal.kit_plan.id, '--json'], { cwd: root }), 'Managed-file recovery');
    }
    const restored = [];
    for (const row of targets) {
      const current = state(root, row.file);
      if (same(current, withoutBytes(row.before))) continue;
      if (!same(current, after.get(row.file)) && !same(current, seeded(row))) throw new Error(`File changed during recovery: ${row.file}`);
      const target = confinedPath(root, row.file);
      if (row.before) { fs.writeFileSync(target, Buffer.from(row.before.bytes, 'base64')); fs.chmodSync(target, row.before.mode); }
      else fs.unlinkSync(target);
      restored.push(row.file);
    }
    journal.state = 'recovered'; write(root, file, journal);
    return { ...preview, status: 'recovered', restored };
  } finally { unlock(); }
}
