// Deterministic, explainable selection. A mapping is a declaration, not proof
// of semantic coverage; unknown paths always retain broader checks.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { finding } from './report.mjs';
import { confinedPath, resolveReference } from './references.mjs';
import { loadSpecs, checkSpecs, contentHash, matchesPath, parseFrontmatter, SPECS_FILE } from './specs.mjs';
import { loadMethods, METHODS_FILE } from './methods.mjs';

const unique = (values) => [...new Set(values)].sort();
const splitIds = (value) => typeof value === 'string' ? value.split(',').map((item) => item.trim()).filter(Boolean) : [];

function git(root, args) {
  const result = spawnSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  if (result.status !== 0) throw new Error(`git ${args[0]} failed: ${(result.stderr || result.error?.message || 'unknown error').trim()}`);
  return result.stdout;
}

// NUL-delimited output preserves spaces, tabs and newlines in tracked names.
// A rename contributes both names, so an obsolete mapping stays visible.
export function changedPaths(root, changedFrom = 'HEAD') {
  if (typeof changedFrom !== 'string' || !changedFrom || changedFrom.includes('\0')) throw new Error('changed-from must name a Git commit');
  const revision = git(root, ['rev-parse', '--verify', '--end-of-options', `${changedFrom}^{commit}`]).trim();
  const tokens = git(root, ['diff', '--name-status', '-z', '--find-renames', revision, '--']).split('\0').filter(Boolean);
  const files = [];
  const renames = [];
  for (let index = 0; index < tokens.length;) {
    const status = tokens[index++];
    const from = tokens[index++];
    if (!from) throw new Error('Git returned an incomplete changed-path record');
    files.push(from);
    if (/^[RC]/.test(status)) {
      const to = tokens[index++];
      if (!to) throw new Error('Git returned an incomplete rename record');
      files.push(to);
      renames.push({ from, to, kind: status[0] === 'R' ? 'rename' : 'copy' });
    }
  }
  files.push(...git(root, ['ls-files', '--others', '--exclude-standard', '-z']).split('\0').filter(Boolean));
  return { files: unique(files), renames, base_revision: revision };
}

function readWork(root, path, findings) {
  try {
    const target = confinedPath(root, path, { mustExist: true });
    const content = readFileSync(target, 'utf8');
    const parsed = parseFrontmatter(content);
    if (parsed.errors.length) throw new Error(parsed.errors.join('; '));
    return { path, id: parsed.metadata.id ?? path, status: parsed.metadata.status ?? 'unknown', features: splitIds(parsed.metadata.features), hash: contentHash(content), content };
  } catch (error) {
    findings.push(finding('fail', 'context', `cannot load work record: ${error.message}`, { file: path }));
    return null;
  }
}

// Expand both directions with the same rule for a proposed scope and the binding selection.
function expand(features, selected, include) {
  let grew = true;
  while (grew) {
    const before = selected.size;
    for (const feature of features) {
      for (const dependency of feature.depends_on) {
        if (selected.has(dependency)) include(feature.id, `depends on affected feature: ${dependency}`);
        if (selected.has(feature.id)) include(dependency, `dependency of ${feature.id}`);
      }
    }
    grew = selected.size > before;
  }
}

const actions = {
  trial: 'Try one observable action with private synthetic inputs. Keep the trial isolated.',
  reversible: 'Demonstrate the main action and how to undo it. Defer only optional refinements.',
  business: 'Check the business rule with a worked example and a boundary case.',
  critical: 'Establish authority, containment and recovery before the affected step.',
  unknown: 'Identify the consequences of an error before choosing a lighter approach.',
};

function firstAction(effects) {
  if (!Array.isArray(effects) || effects.some(effect => typeof effect !== 'string' || !Object.hasOwn(actions, effect))) {
    throw new Error('effect must be trial, reversible, business, critical or unknown');
  }
  const effect = ['critical', 'unknown', 'business', 'reversible', 'trial'].find(value => effects.includes(value)) ?? 'unknown';
  return { effect, action: actions[effect], first: null, later: null, shared: null };
}

export function prepareContext(root, options = {}) {
  const { contracts = [] } = options;
  if (!Array.isArray(contracts)) throw new Error('contracts must be an array');
  const maxBytes = options.maxBytes ?? 64 * 1024;
  if (!Number.isInteger(maxBytes) || maxBytes < 0) throw new Error('maxBytes must be a nonnegative integer');
  const requestedFeatures = unique(options.feature === undefined ? [] : Array.isArray(options.feature) ? options.feature : [options.feature]);
  if (!requestedFeatures.every((value) => typeof value === 'string' && value)) throw new Error('feature must name one or more feature IDs');
  if (options.files !== undefined && (!Array.isArray(options.files) || !options.files.every((value) => typeof value === 'string' && value))) throw new Error('files must be an array of repository-relative paths');
  const later = options.later === undefined ? [] : options.later;
  if (!Array.isArray(later) || later.some(path => typeof path !== 'string' || !path)) throw new Error('later must name repository-relative paths');
  const planning = later.length || options.effects !== undefined ? firstAction(options.effects ?? []) : null;
  // An optional refinement is additive. In particular it cannot suppress the implicit HEAD comparison.
  const defaultChanges = !requestedFeatures.length && options.files === undefined && !options.resume;
  const inputs = { feature: requestedFeatures, changedFrom: options.changedFrom ?? (defaultChanges ? 'HEAD' : null), files: unique([...(options.files ?? []), ...later]), resume: options.resume ?? null, maxBytes };
  const index = loadSpecs(root);
  const methodIndex = loadMethods(root);
  const findings = checkSpecs(root, contracts);
  const reasons = {};
  const selected = new Set();
  const featuresById = new Map(index.features.map((feature) => [feature.id, feature]));
  const unknown = [];
  let revision = null;
  let tree_state = null;
  try {
    revision = git(root, ['rev-parse', '--verify', 'HEAD']).trim();
    tree_state = git(root, ['status', '--porcelain', '-z', '--untracked-files=all']).length ? 'dirty' : 'clean';
  } catch { /* Non-Git projects can still resolve explicit features. */ }
  const include = (id, reason) => {
    if (!featuresById.has(id)) {
      findings.push(finding('fail', 'context', `unknown feature: ${id}`, { file: SPECS_FILE }));
      return;
    }
    selected.add(id);
    reasons[id] ??= [];
    if (!reasons[id].includes(reason)) reasons[id].push(reason);
  };
  for (const id of requestedFeatures) include(id, 'explicit feature');
  let resumed = null;
  if (options.resume !== undefined && options.resume !== null) {
    if (typeof options.resume !== 'string' || !options.resume) throw new Error('resume must name a local work record');
    const path = options.resume.endsWith('.md') ? options.resume : `docs/tickets/${options.resume}.md`;
    resumed = readWork(root, path, findings);
    if (resumed && !resumed.features.length) findings.push(finding('fail', 'context', 'resumed work record has no mapped features', { file: path }));
    for (const id of resumed?.features ?? []) include(id, `resume ${path}`);
  }
  const firstRoots = later.length ? new Set(selected) : null;
  const laterRoots = later.length ? new Set() : null;
  const optional = new Set(later);
  let paths = [...(options.files ?? [])];
  let renames = [];
  let base_revision = null;
  if (inputs.changedFrom !== null) {
    try {
      const changed = changedPaths(root, inputs.changedFrom);
      paths.push(...changed.files);
      renames = changed.renames;
      base_revision = changed.base_revision;
    } catch (error) { findings.push(finding('fail', 'context', error.message)); }
  }
  const sharedPath = later.length && paths.some(path => optional.has(path));
  paths = unique([...paths, ...later]);
  for (const path of paths) {
    try { confinedPath(root, path); }
    catch (error) { findings.push(finding('fail', 'context', error.message, { file: path })); unknown.push(path); continue; }
    // Changing the selection manifest affects every declared feature. It is
    // itself an input to the selection, never an unaccounted configuration edit.
    const roots = optional.has(path) ? laterRoots : firstRoots;
    if (path === SPECS_FILE) {
      for (const feature of index.features) {
        roots?.add(feature.id);
        include(feature.id, `selection index changed: ${path}`);
      }
      if (!index.features.length) unknown.push(path);
      continue;
    }
    const affectedMethods = methodIndex.methods.filter(method => path === METHODS_FILE || method.sources.some(source => source.path === path)).map(method => method.id);
    const matches = index.features.filter((feature) => feature.spec === path || feature.work.includes(path) || feature.files.some((pattern) => matchesPath(pattern, path)) || feature.methods.some(id => affectedMethods.includes(id)));
    if (!matches.length) unknown.push(path);
    for (const feature of matches) {
      roots?.add(feature.id);
      include(feature.id, `mapped file: ${path}`);
    }
  }
  // Downstream declared dependencies must be checked when their prerequisite
  // changes. Then include prerequisites for every resulting feature as context.
  expand(index.features, selected, include);
  const unmapped_paths = unique(unknown);
  if (unmapped_paths.length) findings.push(finding('warn', 'context', `${unmapped_paths.length} path(s) have unknown coverage; mapped checks, hard contracts and required project checks remain selected`, { paths: unmapped_paths }));
  if (!index.present) findings.push(finding('warn', 'context', 'no specification index; coverage is unknown; retain hard contracts and required project checks', { file: SPECS_FILE }));
  const selectedFeatures = [...selected].sort().map((id) => featuresById.get(id));
  const unspecified = selectedFeatures.filter(feature => !feature.hash);
  for (const feature of unspecified) findings.push(finding('warn', 'context', `feature "${feature.id}" has no readable specification; intent and check coverage are unknown`, { file: SPECS_FILE }));
  const selectedMethods = methodIndex.methods.filter(method => selectedFeatures.some(feature => feature.methods.includes(method.id)));
  const workPaths = new Set(selectedFeatures.flatMap((feature) => feature.work));
  const work = new Map();
  if (resumed) { work.set(resumed.path, resumed); workPaths.add(resumed.path); }
  try {
    const directory = confinedPath(root, 'docs/tickets', { allowDirectory: true });
    if (existsSync(directory)) {
      for (const entry of readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
        if (!entry.name.endsWith('.md')) continue;
        const path = `docs/tickets/${entry.name}`;
        if (work.has(path)) continue;
        const record = readWork(root, path, findings);
        if (record && record.status !== 'done' && record.features.some((id) => selected.has(id))) { work.set(path, record); workPaths.add(path); }
      }
    }
  } catch (error) { findings.push(finding('fail', 'context', error.message, { file: 'docs/tickets' })); }
  for (const path of [...workPaths].sort()) if (!work.has(path)) {
    const record = readWork(root, path, findings);
    if (record) work.set(path, record);
  }
  const authorityReferences = new Map();
  for (const contract of contracts) {
    try { authorityReferences.set(contract.id, resolveReference(root, contract.defined_in)); }
    catch (error) { findings.push(finding('fail', 'context', `contract "${contract.id}": ${error.message}`)); }
  }
  const unknownCoverage = unmapped_paths.length > 0 || !index.present || unspecified.length > 0 || findings.some((item) => item.level === 'fail');
  function registered(features, methods) {
    const accepted = new Set(features.flatMap(feature => feature.requirements.filter(r => r.status === 'accepted').map(r => r.id)));
    const ids = unique([
      ...(findings.some(item => item.level === 'fail') ? contracts.map(contract => contract.id)
        : [...features.flatMap(feature => [...feature.contracts, ...feature.checks]), ...(unknownCoverage ? contracts.filter(entry => entry.register_kind !== 'check').map(entry => entry.id) : [])]),
      ...contracts.filter(contract => accepted.has(contract.requirement_id)).map(contract => contract.id),
      ...(Array.isArray(index.manifest?.required_contracts) ? index.manifest.required_contracts : []),
      ...(Array.isArray(index.manifest?.required_checks) ? index.manifest.required_checks : []),
      ...methods.flatMap(method => method.reference_checks),
    ]);
    return {
      ids,
      contract_ids: ids.filter(id => contracts.some(entry => entry.id === id && entry.register_kind !== 'check')),
      check_ids: ids.filter(id => contracts.some(entry => entry.id === id && entry.register_kind === 'check')),
    };
  }
  const { ids: selectedIds, contract_ids, check_ids } = registered(selectedFeatures, selectedMethods);
  const selectedContracts = contracts.filter((contract) => selectedIds.includes(contract.id)).map(({ id, register_kind, requirement_id, requirement, defined_in, harness, cadence, lane, sources }) => ({ id, ...(register_kind ? { register_kind } : {}), ...(requirement_id ? { requirement_id } : {}), requirement, defined_in, harness, cadence, ...(lane ? { lane } : {}), ...(sources ? { sources } : {}) })).sort((a, b) => a.id.localeCompare(b.id));
  const specs = selectedFeatures.filter((feature) => feature.hash).map((feature) => ({ path: feature.spec, hash: feature.hash, feature_id: feature.id, status: feature.status, requirement_ids: feature.requirements.map((requirement) => requirement.id) }));
  const sources = new Map();
  const addSource = (path, kind, content) => { if (!sources.has(path)) sources.set(path, { path, kind, content, hash: contentHash(content) }); };
  for (const feature of selectedFeatures) if (feature.content !== undefined) addSource(feature.spec, 'specification', feature.content);
  for (const feature of selectedFeatures) for (const ref of feature.documentation ?? []) {
    const path = ref.split('#')[0];
    try { addSource(path, 'existing documentation', readFileSync(confinedPath(root, path, { mustExist: true }), 'utf8')); }
    catch (error) { findings.push(finding('fail', 'context', error.message, { file: path })); }
  }
  for (const method of selectedMethods) if (typeof method.definition_path === 'string' && typeof method.definition_content === 'string') addSource(method.definition_path, 'method definition', method.definition_content);
  for (const contract of selectedContracts) {
    try {
      const reference = authorityReferences.get(contract.id);
      if (!reference) continue;
      if (!sources.has(reference.path)) addSource(reference.path, 'contract authority', readFileSync(confinedPath(root, reference.path, { mustExist: true }), 'utf8'));
    } catch (error) { findings.push(finding('fail', 'context', `contract "${contract.id}": ${error.message}`)); }
  }
  for (const record of [...work.values()].sort((a, b) => a.path.localeCompare(b.path))) addSource(record.path, 'active work', record.content);
  const contents = [];
  const omissions = [];
  let used_bytes = 0;
  for (const source of sources.values()) {
    const bytes = Buffer.byteLength(source.content);
    if (used_bytes + bytes > maxBytes) omissions.push({ path: source.path, kind: source.kind, bytes, reason: 'content budget exceeded', hash: source.hash });
    else { contents.push({ ...source, bytes }); used_bytes += bytes; }
  }
  if (omissions.length) findings.push(finding('warn', 'context', `${omissions.length} required source(s) omitted by the content budget; load the named paths or increase maxBytes`));
  const complete = !unknownCoverage && !omissions.length;
  const selection = {
    schema_version: 1, inputs, revision, tree_state, base_revision,
    manifest_hash: index.manifest_hash,
    features: selectedFeatures.map((feature) => feature.id),
    requirement_ids: unique(selectedFeatures.flatMap((feature) => feature.requirements.map((requirement) => requirement.id)).filter(Boolean)),
    contract_ids, check_ids, contracts: selectedContracts.filter(entry => entry.register_kind !== 'check'), checks: selectedContracts.filter(entry => entry.register_kind === 'check'), specs,
    methods: selectedMethods.map(({ definition_content, ...method }) => method),
    reasons: Object.fromEntries(Object.entries(reasons).sort(([a], [b]) => a.localeCompare(b)).map(([id, values]) => [id, values.sort()])),
    changed_paths: paths, renames, unmapped_paths,
    active_work: [...work.values()].sort((a, b) => a.path.localeCompare(b.path)).map(({ content, ...record }) => record),
    contents, omissions, content_budget_bytes: maxBytes, used_bytes,
    complete, check_scope: unknownCoverage ? (selectedIds.length === contracts.length ? 'all-contract fallback' : 'mapped and required checks; coverage unknown') : 'mapped and required contracts', findings,
  };
  // Keep timestamps and machine-specific absolute paths out of identity. The
  // selected authority text, mappings, checks and work content are all bound.
  const { contents: _contents, findings: _findings, ...identity } = selection;
  const source_hashes = [...sources.values()].map(({ path, hash }) => ({ path, hash }));
  const result = { ...selection, selection_id: contentHash(JSON.stringify({ ...identity, source_hashes })) };
  if (!planning) return result;
  // Project each side from the same mappings. A comparison cannot be used as evidence or saved in place of the complete selection.
  if (later.length) {
    if (sharedPath) planning.unavailable = 'A file occurs in both scopes.';
    else if (unknownCoverage || findings.some(item => item.level === 'fail')) planning.unavailable = 'Coverage is unknown.';
    else if (!firstRoots.size) planning.unavailable = 'No mapped first action.';
    else {
      function project(roots) {
        expand(index.features, roots, id => roots.add(id));
        const features = selectedFeatures.filter(f => roots.has(f.id));
        const methods = selectedMethods.filter(m => features.some(f => f.methods.includes(m.id)));
        const { check_ids, contract_ids } = registered(features, methods);
        return { features: features.map(f => f.id), check_ids, contract_ids };
      }
      planning.first = project(firstRoots);
      planning.later = project(laterRoots);
      planning.shared = Object.fromEntries(Object.entries(planning.first).map(([field, ids]) => {
        const other = new Set(planning.later[field]);
        return [field, ids.filter(id => other.has(id))];
      }));
    }
  }
  return { ...result, planning };
}
