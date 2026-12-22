// Reconcile locally installed kit files against recorded originals. Plans
// contain hashes, never executable instructions or replacement file contents.
import fs from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { kitFiles, kitPath, MANIFEST_FILE, PACKAGE_DIR, SANDBOX_ASSETS, skillOutputPath, skillPolicyPath } from './paths.mjs';
import { loadManifest, planSkills, resolveSkillSource } from './skills.mjs';
import { readTarball } from './package-archive.mjs';

export const INSTALLATION_FILE = '.groundworks/installation.json';
const JOURNAL_DIR = '.groundworks/updates';
const LOCK_DIR = '.groundworks/update.lock';
const SCHEMA = 1;
const HASH = /^[a-f0-9]{64}$/;
const ASSETS = new Set(SANDBOX_ASSETS.map(file => `groundworks/sandbox/${file}`));
const packageRoot = fs.realpathSync(PACKAGE_DIR);

function hash(bytes) { return createHash('sha256').update(bytes).digest('hex'); }
function ordered(value) {
  if (Array.isArray(value)) return value.map(ordered);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(key => [key, ordered(value[key])]));
  return value;
}
function same(left, right) { return JSON.stringify(ordered(left)) === JSON.stringify(ordered(right)); }
function json(value) { return Buffer.from(`${JSON.stringify(value, null, 2)}\n`); }
function posix(file) { return file.split(sep).join('/'); }

function projectRoot(root) {
  const absolute = resolve(root);
  if (fs.lstatSync(absolute).isSymbolicLink()) throw new Error(`symbolic link is not allowed: ${absolute}`);
  const canonical = fs.realpathSync(absolute);
  if (!fs.statSync(canonical).isDirectory()) throw new Error(`project root is not a directory: ${canonical}`);
  return canonical;
}
const writesManagedFile = ({ action }) => ['create', 'update', 'merge'].includes(action);

// Check every component inside the canonical project/package boundary. An OS
// alias such as macOS /tmp is resolved with the root; project symlinks are not.
function validateFileName(file) {
  if (typeof file !== 'string' || !file || isAbsolute(file) || file.includes('\\') || file.split('/').some(part => !part || part === '.' || part === '..')) {
    throw new Error(`invalid project-relative path: ${file}`);
  }
}
function safePath(root, file) {
  validateFileName(file);
  let current = root;
  const parts = file.split('/');
  for (let index = 0; index < parts.length; index++) {
    current = join(current, parts[index]);
    let stat;
    try { stat = fs.lstatSync(current); } catch (error) {
      if (error.code === 'ENOENT') continue;
      throw error;
    }
    if (stat.isSymbolicLink()) throw new Error(`symbolic link is not allowed: ${current}`);
    if (index < parts.length - 1 && !stat.isDirectory()) throw new Error(`path ancestor is not a directory: ${current}`);
  }
  return current;
}

function state(root, file, { contents = false } = {}) {
  const path = safePath(root, file);
  let stat;
  try { stat = fs.lstatSync(path); } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
  if (!stat.isFile()) throw new Error(`expected a regular file: ${path}`);
  const bytes = fs.readFileSync(path);
  return { hash: hash(bytes), mode: stat.mode & 0o777, ...(contents ? { bytes } : {}) };
}

function managedKit(file) {
  return /^docs\/groundworks\/[^/]+\.md$/.test(file) || file === 'docs/lessons/README.md' || ['groundworks/hooks/guard-bash.sh', 'groundworks/hooks/guard-preview-handoff.mjs'].includes(file) || ASSETS.has(file);
}

// These optional formats did not exist in older scoped packages. Empty
// registers add no policy or duplicate the older starter hard contract.
// Once present they belong to the project, even if this plan created them.
const EMPTY_REGISTERS = {
  'groundworks/checks.mjs': '// Project-owned ordinary checks. Existing contracts remain unchanged.\nexport default [];\n',
  'groundworks/specs.json': json({ schema_version: 1, required_contracts: [], required_checks: [], features: [] }),
  'groundworks/gates.json': json({ schema_version: 1, targets: {} }),
  'groundworks/methods.json': json({ schema_version: 1, methods: [] }),
};

function readBaseline(root, { selected = null } = {}) {
  const current = state(root, INSTALLATION_FILE, { contents: true });
  if (!current) return { current: null, value: { schema_version: SCHEMA, files: {} } };
  let value;
  try { value = JSON.parse(current.bytes); } catch { throw new Error(`${INSTALLATION_FILE} is not valid JSON`); }
  if (value?.schema_version !== SCHEMA || !value.files || typeof value.files !== 'object' || Array.isArray(value.files)) {
    throw new Error(`${INSTALLATION_FILE} has an unsupported format`);
  }
  for (const [file, entry] of Object.entries(value.files)) {
    validateFileName(file);
    if (!selected || selected.has(file)) safePath(root, file);
    if (!HASH.test(entry?.hash) || !['kit', 'skill'].includes(entry.kind)) throw new Error(`${INSTALLATION_FILE} has an invalid entry for ${file}`);
  }
  return { current, value };
}

function catalog(root, { selected = null } = {}) {
  safePath(root, INSTALLATION_FILE);
  if (!selected) {
    safePath(root, `${JOURNAL_DIR}/probe.json`);
    safePath(root, `${LOCK_DIR}/probe`);
  }
  const needsSkills = !selected || [...selected].some(file => /^(?:\.agents|\.claude)\/skills\/[^/]+\/(?:SKILL\.md|agents\/openai\.yaml)$/.test(file));
  const manifestState = needsSkills ? state(root, MANIFEST_FILE) : null;
  let manifest = { runtimes: [], skills: [] };
  if (needsSkills) {
    const loaded = loadManifest(root);
    if (loaded.error) throw new Error(`${loaded.error}; adopt the project before planning an update`);
    manifest = loaded.manifest;
  }
  if (selected) manifest = {
    ...manifest,
    skills: manifest.skills.filter(entry => manifest.runtimes.some(runtime => selectedSkill(root, selected, runtime, entry.name))),
  };
  const outputs = new Map();
  const sourceHashes = [];
  const source = (base, file, label) => {
    const value = state(base, file, { contents: true });
    if (!value) throw new Error(`update source is missing: ${label}`);
    sourceHashes.push({ file: label, hash: value.hash });
    return value.bytes;
  };
  const metadata = JSON.parse(source(packageRoot, 'package.json', 'package:package.json'));
  for (const file of ['lib/reconcile.mjs', 'lib/paths.mjs', 'lib/skills.mjs', 'lib/frontmatter.mjs']) source(packageRoot, file, `package:${file}`);
  for (const file of kitFiles(root).filter(file => managedKit(file) && (!selected || selected.has(file)))) {
    const sourceFile = posix(relative(packageRoot, kitPath(file)));
    const bytes = source(packageRoot, sourceFile, `package:${sourceFile}`);
    safePath(root, file);
    outputs.set(file, { file, kind: 'kit', bytes, hash: hash(bytes), mode: file.endsWith('.sh') ? 0o755 : 0o644 });
  }
  // The generator is bound by the lib/reconcile.mjs source hash above.
  // Keep it out of recordInstallation: existing registers are never owned.
  if (!selected) for (const [file, content] of Object.entries(EMPTY_REGISTERS)) {
    if (state(root, file)) continue;
    const bytes = Buffer.from(content);
    outputs.set(file, { file, kind: 'kit', bytes, hash: hash(bytes), mode: 0o644 });
  }
  for (const entry of manifest.skills) {
    const base = entry.source === 'package' ? packageRoot : root;
    const sourceFile = posix(relative(base, resolveSkillSource(root, entry)));
    source(base, sourceFile, `${entry.source === 'package' ? 'package' : 'project'}:${sourceFile}`);
  }
  for (const runtime of manifest.runtimes) {
    const runtimeManifest = {
      runtimes: [runtime],
      skills: manifest.skills.filter(entry => !selected || selectedSkill(root, selected, runtime, entry.name)),
    };
    for (const output of planSkills(root, { manifest: runtimeManifest }).outputs) {
      if (selected && !selected.has(output.file)) continue;
      safePath(root, output.file);
      const bytes = Buffer.from(output.content);
      outputs.set(output.file, { file: output.file, kind: 'skill', bytes, hash: hash(bytes), mode: 0o644 });
    }
  }
  const stat = fs.statSync(root);
  return {
    outputs: [...outputs.values()].sort((a, b) => a.file.localeCompare(b.file)),
    root: { path: root, device: stat.dev, inode: stat.ino },
    package: { name: metadata.name, version: metadata.version, root: packageRoot, digest: hash(json(sourceHashes)) },
    manifest: { file: MANIFEST_FILE, hash: manifestState?.hash ?? null },
  };
}

function selectedSkill(root, selected, runtime, name) {
  return [skillOutputPath(root, runtime, name), skillPolicyPath(root, runtime, name)]
    .some(path => path && selected.has(posix(relative(root, path))));
}

// One rule for every managed file: a customization (current text differs from
// the recorded package original) blocks only when the package text itself
// changes; otherwise the project text stays without a write.
export function classifyManaged(current, target, original) {
  if (!current) return 'create';
  if (current === target) return 'unchanged';
  if (original && current === original) return 'update';
  if (original && original === target) return 'preserved';
  return 'conflict';
}

function mergeGuide(root, output, original, archive) {
  if (output.kind !== 'kit' || !output.file.endsWith('.md') || !original) return null;
  const packageFile = posix(relative(packageRoot, kitPath(output.file)));
  const base = archive.files.get(packageFile);
  if (!base || hash(base) !== original) return { reason: 'The previous archive does not match the recorded original.' };
  const project = state(root, output.file, { contents: true })?.bytes;
  if (!project || [project, base, output.bytes].some(bytes => bytes.length > 1024 * 1024 ||
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\ufffd]/.test(bytes.toString('utf8')))) {
    return { reason: 'The guide is too large or is not supported UTF-8 text.' };
  }
  const temp = fs.mkdtempSync(join(tmpdir(), 'gw-merge-guide-'));
  try {
    const paths = ['project', 'original', 'package'].map(name => join(temp, name));
    for (const [index, bytes] of [project, base, output.bytes].entries()) fs.writeFileSync(paths[index], bytes, { mode: 0o600 });
    const merged = spawnSync('git', ['merge-file', '-p', '--', ...paths], { timeout: 5000, maxBuffer: 4 * 1024 * 1024 });
    if (merged.error) throw new Error(`Cannot prepare the guide merge: ${merged.error.message}`);
    return merged.status === 0 ? { bytes: merged.stdout } : { reason: 'Git could not merge the edits without conflicts.' };
  } finally { fs.rmSync(temp, { recursive: true, force: true }); }
}

function createPlan(root, sources, baseline, { archive, merged = new Map() } = {}) {
  const files = sources.outputs.map(output => {
    const before = state(root, output.file);
    const original = baseline.value.files[output.file]?.hash ?? null;
    const after = { hash: output.hash, mode: before?.mode ?? output.mode };
    const action = classifyManaged(before?.hash ?? null, after.hash, original);
    const merge = action === 'conflict' && archive ? mergeGuide(root, output, original, archive) : null;
    if (merge?.bytes) {
      merged.set(output.file, merge.bytes);
      return { file: output.file, kind: output.kind, action: 'merge', before, after: { ...after, hash: hash(merge.bytes) }, package_hash: output.hash };
    }
    return {
      file: output.file, kind: output.kind, action, before, after,
      ...(action === 'conflict' ? { reason: merge?.reason ?? (original ? 'The project customized this file and this package changes it; preserve and reconcile the project text deliberately.' : 'No recorded original proves that this differing file is package-owned.') } : {}),
      ...(action === 'preserved' ? { reason: 'The project customized this file; this package leaves its recorded original unchanged, so the project text stays.' } : {}),
    };
  });
  const plan = {
    schema_version: SCHEMA, type: 'groundworks-update-plan',
    root: sources.root, package: sources.package, manifest: sources.manifest,
    installation: { file: INSTALLATION_FILE, hash: baseline.current?.hash ?? null }, files,
    ...(archive ? { merge_source: archive.identity } : {}),
  };
  return { ...plan, id: hash(json(ordered(plan))) };
}

export function recordedOriginals(root) {
  return readBaseline(projectRoot(root)).value.files;
}

export function planUpdate(root) {
  root = projectRoot(root);
  return createPlan(root, catalog(root), readBaseline(root));
}

export function planMergedUpdate(root, previousArchive) {
  root = projectRoot(root);
  const archive = readTarball(resolve(root, previousArchive));
  const merged = new Map();
  const plan = createPlan(root, catalog(root), readBaseline(root), { archive, merged });
  return { plan, previews: [...merged].map(([file, bytes]) => ({ file, text: bytes.toString('utf8') })) };
}

// Called only with the successful write list from init/adopt/generation.
// Matching generated content prevents recording pre-existing customizations.
export function recordInstallation(root, { files = [] } = {}) {
  root = projectRoot(root);
  const sources = catalog(root, { selected: new Set(files) });
  const byFile = new Map(sources.outputs.map(output => [output.file, output]));
  const baseline = readBaseline(root, { selected: new Set(byFile.keys()) });
  const value = structuredClone(baseline.value);
  for (const file of files) {
    const output = byFile.get(file);
    if (!output) continue;
    const current = state(root, file);
    if (!current || current.hash !== output.hash) throw new Error(`cannot record an unwritten or customized installation file: ${file}`);
    value.files[file] = { hash: current.hash, kind: output.kind };
  }
  const changed = !same(value, baseline.value);
  if (changed) atomicWrite(root, INSTALLATION_FILE, json(value), baseline.current?.mode ?? 0o600);
  return { schema_version: SCHEMA, files: Object.keys(value.files).sort(), written: changed };
}

function validPlan(plan) {
  if (!plan || plan.schema_version !== SCHEMA || plan.type !== 'groundworks-update-plan' || !HASH.test(plan.id)) throw new Error('unsupported update plan');
  const { id, ...body } = plan;
  if (hash(json(ordered(body))) !== id) throw new Error('update plan was modified; create a fresh plan');
}

function journalFile(id) {
  if (!HASH.test(id)) throw new Error('invalid update journal id');
  return `${JOURNAL_DIR}/${id}.json`;
}

function readJournal(root, id) {
  const saved = state(root, journalFile(id), { contents: true });
  if (!saved) return null;
  let journal;
  try { journal = JSON.parse(saved.bytes); } catch { throw new Error('update journal is not valid JSON'); }
  if (journal?.schema_version !== SCHEMA || journal.plan?.id !== id) throw new Error('unsupported update journal');
  validPlan(journal.plan);
  return journal;
}

function exactResult(root, journal) {
  return journal.plan.files.every(item => same(state(root, item.file), item.after)) && same(state(root, INSTALLATION_FILE), journal.installation.after);
}

function checkContext(sources, plan) {
  if (!same(sources.root, plan.root)) throw new Error('update plan belongs to a different or replaced project root');
  if (!same(sources.manifest, plan.manifest)) throw new Error('skill manifest changed; create a fresh update plan');
  if (!same(sources.package, plan.package)) throw new Error('installed package or selected skill sources changed; create a fresh update plan');
}

export function applyUpdate(root, plan) {
  root = projectRoot(root);
  validPlan(plan);
  const sources = catalog(root);
  checkContext(sources, plan);
  const saved = readJournal(root, plan.id);
  if (saved) {
    if (!same(saved.plan, plan)) throw new Error('update journal does not match this plan');
    if (saved.state === 'applied' && exactResult(root, saved)) return { schema_version: SCHEMA, status: 'unchanged', plan_id: plan.id, written: [], journal: journalFile(plan.id) };
    if (saved.state !== 'rolled_back') throw new Error('update was already attempted and no longer has its exact applied state; inspect or roll back its journal');
  }
  const baseline = readBaseline(root);
  const archive = plan.merge_source ? readTarball(plan.merge_source.path, plan.merge_source.version) : undefined;
  const merged = new Map();
  const fresh = createPlan(root, sources, baseline, { archive, merged });
  if (!same(fresh, plan)) throw new Error('update plan is stale; files or installation records changed');
  const conflicts = plan.files.filter(item => item.action === 'conflict');
  if (conflicts.length) throw new Error(`update conflicts require manual reconciliation: ${conflicts.map(item => item.file).join(', ')}`);
  const changed = plan.files.filter(writesManagedFile);
  if (!changed.length) return { schema_version: SCHEMA, status: 'unchanged', plan_id: plan.id, written: [], journal: null };
  const updated = structuredClone(baseline.value);
  for (const item of changed) updated.files[item.file] = { hash: item.package_hash ?? item.after.hash, kind: item.kind };
  const baselineBytes = json(updated);
  const installation = {
    file: INSTALLATION_FILE,
    before: backup(root, INSTALLATION_FILE),
    after: { hash: hash(baselineBytes), mode: baseline.current?.mode ?? 0o600 },
  };
  const journal = {
    schema_version: SCHEMA, state: 'prepared', attempt: (saved?.attempt ?? 0) + 1, plan,
    files: changed.map(item => ({ file: item.file, before: backup(root, item.file), after: item.after })),
    installation,
  };
  const lock = acquireLock(root);
  const written = [];
  let baselineWritten = false;
  let journalWritten = false;
  try {
    // Recheck under our lock before the first transaction write.
    const currentArchive = archive ? readTarball(archive.identity.path, archive.identity.version) : undefined;
    if (!same(createPlan(root, catalog(root), readBaseline(root), { archive: currentArchive }), plan)) throw new Error('update plan became stale before writing');
    atomicWrite(root, journalFile(plan.id), json(journal), 0o600);
    journalWritten = true;
    const byFile = new Map(sources.outputs.map(output => [output.file, output]));
    for (const item of changed) {
      if (!same(state(root, item.file), item.before)) throw new Error(`file changed during update: ${item.file}`);
      atomicWrite(root, item.file, merged.get(item.file) ?? byFile.get(item.file).bytes, item.after.mode);
      written.push(item.file);
    }
    atomicWrite(root, INSTALLATION_FILE, baselineBytes, installation.after.mode);
    baselineWritten = true;
    journal.state = 'applied';
    atomicWrite(root, journalFile(plan.id), json(journal), 0o600);
    return { schema_version: SCHEMA, status: 'applied', plan_id: plan.id, written, journal: journalFile(plan.id) };
  } catch (error) {
    const failures = [];
    if (baselineWritten) try { restoreUnchanged(root, installation); } catch (failure) { failures.push(failure.message); }
    for (const file of written.reverse()) {
      try { restoreUnchanged(root, journal.files.find(item => item.file === file)); } catch (failure) { failures.push(failure.message); }
    }
    if (journalWritten) {
      journal.state = failures.length ? 'recovery_required' : 'rolled_back';
      journal.error = error.message;
      journal.recovery_errors = failures;
      try { atomicWrite(root, journalFile(plan.id), json(journal), 0o600); } catch (failure) { failures.push(failure.message); }
    }
    throw new Error(`${error.message}${failures.length ? `; recovery requires ${journalFile(plan.id)}: ${failures.join('; ')}` : '; written files were rolled back'}`);
  } finally { fs.rmdirSync(lock); }
}

// Explicit rollback refuses edits made since the transaction. The journal
// keeps original bytes (base64, including binary assets) for manual recovery.
export function rollbackUpdate(root, id) {
  root = projectRoot(root);
  const journal = readJournal(root, id);
  if (!journal) throw new Error('update journal is missing');
  const stat = fs.statSync(root);
  if (!same(journal.plan.root, { path: root, device: stat.dev, inode: stat.ino })) throw new Error('update journal belongs to a different or replaced project root');
  const expected = journal.plan.files.filter(writesManagedFile);
  const states = item => ({ file: item.file, before: item.before ? { hash: item.before.hash, mode: item.before.mode } : null, after: item.after });
  if (!Array.isArray(journal.files) || !same(journal.files.map(states), expected.map(states)) || journal.installation?.file !== INSTALLATION_FILE || (journal.installation.before?.hash ?? null) !== journal.plan.installation.hash) throw new Error('update journal has invalid recovery targets');
  for (const item of [...journal.files, journal.installation]) validateBackup(root, item);
  const all = [...journal.files, journal.installation];
  const original = item => item.before ? { hash: item.before.hash, mode: item.before.mode } : null;
  if (journal.state === 'rolled_back' && all.every(item => same(state(root, item.file), original(item)))) return { schema_version: SCHEMA, status: 'unchanged', plan_id: id, restored: [] };
  // An interrupted process may have written any prefix. Recover only files
  // still matching either side of the recorded transaction.
  if (!all.every(item => same(state(root, item.file), original(item)) || same(state(root, item.file), item.after))) throw new Error('files changed after the update; rollback would overwrite local work');
  const lock = acquireLock(root);
  try {
    const restored = [];
    for (const item of all.reverse()) {
      const current = state(root, item.file);
      if (same(current, original(item))) continue;
      if (!same(current, item.after)) throw new Error(`file changed during rollback: ${item.file}`);
      restore(root, item);
      restored.push(item.file);
    }
    journal.state = 'rolled_back';
    atomicWrite(root, journalFile(id), json(journal), 0o600);
    return { schema_version: SCHEMA, status: 'rolled_back', plan_id: id, restored };
  } finally { fs.rmdirSync(lock); }
}

function backup(root, file) {
  const before = state(root, file, { contents: true });
  return before ? { hash: before.hash, mode: before.mode, bytes: before.bytes.toString('base64') } : null;
}

function validateBackup(root, item) {
  safePath(root, item.file);
  if (!HASH.test(item.after?.hash) || !Number.isInteger(item.after?.mode)) throw new Error(`invalid recovery entry: ${item.file}`);
  if (item.before && (typeof item.before.bytes !== 'string' || hash(Buffer.from(item.before.bytes, 'base64')) !== item.before.hash || !Number.isInteger(item.before.mode))) throw new Error(`invalid original bytes: ${item.file}`);
}

function restore(root, item) {
  validateBackup(root, item);
  if (item.before) atomicWrite(root, item.file, Buffer.from(item.before.bytes, 'base64'), item.before.mode);
  else {
    const path = safePath(root, item.file);
    if (fs.existsSync(path)) fs.unlinkSync(path);
  }
}

function restoreUnchanged(root, item) {
  if (!same(state(root, item.file), item.after)) throw new Error(`file changed after writing; original retained in journal: ${item.file}`);
  restore(root, item);
}

function acquireLock(root) {
  const path = safePath(root, LOCK_DIR);
  fs.mkdirSync(dirname(path), { recursive: true });
  try { fs.mkdirSync(path); } catch (error) {
    if (error.code === 'EEXIST') throw new Error(`${LOCK_DIR} exists; another update may be running. Inspect its journal before removing a stale lock.`);
    throw error;
  }
  return path;
}

function atomicWrite(root, file, bytes, mode) {
  const path = safePath(root, file);
  fs.mkdirSync(dirname(path), { recursive: true });
  const temporary = `${file}.groundworks-${randomUUID()}.tmp`;
  const temporaryPath = safePath(root, temporary);
  try {
    fs.writeFileSync(temporaryPath, bytes, { flag: 'wx', mode });
    fs.chmodSync(temporaryPath, mode);
    safePath(root, file);
    fs.renameSync(temporaryPath, path);
  } finally {
    if (fs.existsSync(temporaryPath)) fs.unlinkSync(temporaryPath);
  }
}
