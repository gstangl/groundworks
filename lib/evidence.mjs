// Explicit subjects for recorded execution. These hashes describe inputs;
// they cannot authenticate a reviewer or prove the meaning of a prose rule.
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync, lstatSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { confinedPath } from './references.mjs';
import { prepareContext } from './context.mjs';
import { loadSpecs, matchesPath, listRepositoryFiles } from './specs.mjs';
import { loadMethods, METHODS_FILE } from './methods.mjs';

export const digest = value => createHash('sha256').update(typeof value === 'string' || Buffer.isBuffer(value) ? value : JSON.stringify(value)).digest('hex');

// Tracked objects bind shared code, dependency manifests and new input files
// without rereading an entire working tree for every registered check.
export function trackedInputs(root) {
  const result = spawnSync('git', ['ls-tree', '-rz', '--full-tree', 'HEAD'], { cwd: root, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
  if (result.status !== 0) return null;
  return result.stdout.split('\0').filter(Boolean).map(line => {
    const tab = line.indexOf('\t');
    return { file: line.slice(tab + 1), object: line.slice(0, tab) };
  });
}

function inputFeatures(entry, index) {
  const selected = new Set(index.features.filter(feature =>
    [...feature.contracts, ...feature.checks].includes(entry.id) ||
    feature.requirements.some(requirement => requirement.id === entry.requirement_id)).map(feature => feature.id));
  let grew = true;
  while (grew) {
    const before = selected.size;
    for (const feature of index.features) if (selected.has(feature.id)) for (const id of feature.depends_on) selected.add(id);
    grew = selected.size !== before;
  }
  return selected;
}

export function entrySources(root, entry, index = loadSpecs(root), entries = [entry], options) {
  try {
  const selected = inputFeatures(entry, index);
  const features = index.features.filter(feature => selected.has(feature.id));
  if (!Object.hasOwn(index, '_inputFiles')) {
    const files = listRepositoryFiles(root, { includeSymlinks: true });
    Object.defineProperty(index, '_inputFiles', { value: files });
    Object.defineProperty(index, '_inputLinks', { value: files.filter(file => lstatSync(join(root, file)).isSymbolicLink()) });
  }
  const unsafe = index._inputLinks.find(file => features.some(feature => feature.files.some(pattern => {
    const prefix = pattern.split(/[?*]/)[0];
    return matchesPath(pattern, file) || file.startsWith(prefix) || prefix.startsWith(file + '/');
  })));
  if (unsafe) throw new Error('Unsupported symlink in declared input scope: ' + unsafe);
  const patterns = features.flatMap(feature => feature.files);
  const mapped = index._inputFiles.filter(file => patterns.some(pattern => matchesPath(pattern, file)));
  // Literal paths are explicit inputs even when recursive discovery skips their directory.
  const literals = patterns.filter(pattern => !/[?*]/.test(pattern));
  const scoped = entries.filter(candidate => candidate.id === entry.id || features.some(feature =>
    [...feature.contracts, ...feature.checks].includes(candidate.id) || feature.requirements.some(requirement => requirement.id === candidate.requirement_id)));
  return sourceSnapshot(root, [...scoped, { sources: [...mapped, ...literals] }], { specs: features.filter(feature => feature.spec).map(feature => ({ path: feature.spec })) }, options);
  } catch (error) { return { schema_version: 1, files: [], digest: null, invalid: error.message }; }
}

export function executionInputs(root, entry, tree = trackedInputs(root), index = loadSpecs(root)) {
  if (!tree || index.findings.some(item => item.level === 'fail')) return null;
  const selected = inputFeatures(entry, index);
  const explicit = new Set([entry.defined_in, ...(entry.sources ?? [])].filter(Boolean).map(path => path.split('#')[0]));
  // A command with no declared implementation inputs retains the whole tree.
  // Unmapped/shared files and all config/lock files remain conservative inputs.
  const files = tree.filter(({ file }) => {
    if (!entry.sources?.length || !selected.size || explicit.has(file)) return true;
    if (file.split('/').some(part => part.startsWith('.'))) return true;
    if (/(?:^|\/)(?:AGENTS\.md|SOUL\.md|package(?:-lock)?\.json|[^/]*lock[^/]*|[^/]*config[^/]*|\.github)(?:\/|$)/i.test(file) || file.startsWith('groundworks/')) return true;
    // Unknown data/config formats stay global, even when a feature maps them.
    // Only clearly declared source/document files can be unrelated inputs.
    if (!/\.(?:[cm]?js|jsx|tsx?|css|s[ac]ss|less|html|vue|svelte|md|mdx)$/i.test(file)) return true;
    const owners = index.features.filter(feature => feature.files.some(pattern => matchesPath(pattern, file)) || feature.spec === file);
    return !owners.length || owners.some(feature => selected.has(feature.id));
  });
  return { schema_version: 1, digest: digest(files), files: files.length };
}

// Git preserves the owner's execute bit, while the checkout's umask sets the
// other permission bits. Equal trees can have different group permissions.
const executableMode = path => lstatSync(path).mode & 0o100;

export function sourceSnapshot(root, contracts, selection = null, { permissions = false, includeRegisterFiles = true } = {}) {
  const paths = new Set(['groundworks/specs.json', 'groundworks/gates.json', METHODS_FILE]);
  if (includeRegisterFiles) {
    paths.add('groundworks/contracts.mjs');
    paths.add('groundworks/checks.mjs');
  }
  for (const file of ['package.json', 'package-lock.json', 'npm-shrinkwrap.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'yarn.lock', 'bun.lock', 'bun.lockb', '.env', '.env.local', '.env.development', '.env.test', '.env.production', '.npmrc', '.nvmrc', '.node-version']) paths.add(file);
  for (const file of readdirSync(root, { withFileTypes: true })) {
    if ((file.isFile() || file.isSymbolicLink()) && !['.git', '.DS_Store'].includes(file.name) &&
      (file.name.startsWith('.') || /config|lock/i.test(file.name))) paths.add(file.name);
  }
  for (const entry of contracts) {
    if (entry?.defined_in) paths.add(entry.defined_in.split('#')[0]);
    for (const reference of entry?.sources ?? []) paths.add(reference.split('#')[0]);
  }
  for (const method of loadMethods(root).methods) for (const source of method.sources) paths.add(source.path);
  for (const spec of selection?.specs ?? []) paths.add(spec.path);
  if (!selection) for (const feature of loadSpecs(root).features) if (feature.spec) paths.add(feature.spec);
  const files = [...paths].sort().map(file => {
    const path = confinedPath(root, file);
    const present = existsSync(path);
    return { file, hash: present ? digest(readFileSync(path)) : null, ...(permissions ? { mode: present ? executableMode(path) : null } : {}) };
  });
  return { schema_version: 1, files, digest: digest(files) };
}

export function snapshotCurrent(root, snapshot) {
  if (!snapshot?.files) return true; // Legacy evidence retains its original, narrower semantics.
  try {
    return snapshot.files.every(({ file, hash, mode }) => {
      const path = confinedPath(root, file);
      const present = existsSync(path);
      return (present ? digest(readFileSync(path)) : null) === hash &&
        (mode === undefined || (present ? executableMode(path) : null) === mode);
    });
  } catch { return false; }
}

export function validSnapshot(snapshot) {
  if (snapshot?.schema_version !== 1 || !Array.isArray(snapshot.files) || snapshot.digest !== digest(snapshot.files)) return false;
  const names = snapshot.files.map(item => item?.file);
  return new Set(names).size === names.length &&
    ['groundworks/contracts.mjs', 'groundworks/checks.mjs', 'groundworks/specs.json', 'groundworks/gates.json', METHODS_FILE].every(file => names.includes(file)) &&
    snapshot.files.every(item => typeof item?.file === 'string' && (item.hash === null || /^[a-f0-9]{64}$/.test(item.hash)) &&
      (!Object.hasOwn(item, 'mode') || (item.hash === null ? item.mode === null : item.mode === 0 || item.mode === 0o100)));
}

export function resolveSelection(root, input, contracts) {
  if (!input) return null;
  let selection = input;
  if (typeof input === 'string') {
    const file = input.endsWith('.json') ? input : `.groundworks/evidence/selections/${input}.json`;
    selection = JSON.parse(readFileSync(confinedPath(root, file, { mustExist: true }), 'utf8'));
  }
  if (selection?.schema_version !== 1 || !selection.inputs || !Array.isArray(selection.contract_ids)) {
    throw new Error('Selection is not a version 1 context result; run groundworks context again');
  }
  const current = prepareContext(root, { ...selection.inputs, contracts });
  if (current.selection_id !== selection.selection_id) throw new Error('Selection is stale; prepare context again for the current specifications and revision');
  if (current.findings.some(item => item.level === 'fail')) throw new Error('Selection has invalid references or configuration; run groundworks check --refs');
  return current; // Never trust edited contract_ids in the supplied JSON.
}

export function saveSelection(root, selection) {
  if (!/^[a-f0-9]{64}$/.test(selection.selection_id)) throw new Error('Invalid selection identity');
  const file = `.groundworks/evidence/selections/${selection.selection_id}.json`;
  const path = confinedPath(root, file);
  mkdirSync(dirname(path), { recursive: true });
  if (!existsSync(path)) writeFileSync(path, `${JSON.stringify(selection, null, 2)}\n`, { flag: 'wx' });
  return file;
}

export function storeEvidence(root, evidence) {
  const id = randomUUID();
  const run_file = `.groundworks/evidence/runs/${id}.json`;
  const archive = confinedPath(root, run_file);
  const latest = confinedPath(root, '.groundworks/evidence/contracts.json');
  const temporary = confinedPath(root, `.groundworks/evidence/.contracts-${id}.json`);
  const result = { ...evidence, run_id: id, run_file };
  const text = `${JSON.stringify(result, null, 2)}\n`;
  mkdirSync(dirname(archive), { recursive: true });
  writeFileSync(archive, text, { flag: 'wx' });
  writeFileSync(temporary, text, { flag: 'wx' });
  renameSync(temporary, latest);
  return result;
}
