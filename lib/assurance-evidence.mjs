// Portable evidence checks integrity, not identity. Imports are deliberately
// isolated from the latest local run and cannot satisfy a CI or local gate.
import { accessSync, constants, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { delimiter, dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { digest, snapshotCurrent, validSnapshot } from './evidence.mjs';
import { confinedPath } from './references.mjs';
import { gitHead } from './paths.mjs';
import { treeState, loadRegister, runContracts, matchesHarness } from './contracts.mjs';
import { loadMethods } from './methods.mjs';
import { prepareContext } from './context.mjs';
import { runtimeMatches, testMethod } from './assurance-methods.mjs';

export function readExecution(root, input) {
  const file = !input || input === 'latest' ? '.groundworks/evidence/contracts.json' : input.endsWith('.json') || input.includes('/') ? input : `.groundworks/evidence/runs/${input}.json`;
  const path = confinedPath(root, file, { mustExist: true });
  const value = JSON.parse(readFileSync(path, 'utf8'));
  return { file, value };
}

function validateRecord(record) {
  if (record?.kind === 'method-comparison') {
    if (record.schema_version !== 1 || !Array.isArray(record.sources) || typeof record.method_hash !== 'string') throw new Error('Invalid method comparison record');
  } else if (record?.schema_version !== 2 || !validSnapshot(record.sources) || !Array.isArray(record.results) || !Array.isArray(record.selected_contracts) || !Array.isArray(record.selected_checks)) throw new Error('Expected a version 2 execution record with exact sources');
  if (typeof record.revision !== 'string' || !/^[a-f0-9]{40,64}$/.test(record.revision)) throw new Error('Execution record has no identifiable code revision');
  return record;
}

function logSources(record) {
  const paths = new Map();
  const include = result => {
    for (const stream of ['stdout', 'stderr']) if (result?.[`${stream}_file`]) {
      const path = result[`${stream}_file`];
      const source = { path, sha256: result[`${stream}_sha256`] ?? null, bytes: result[`${stream}_bytes`] ?? null };
      if (paths.has(path) && digest(paths.get(path)) !== digest(source)) throw new Error('Conflicting log identities in execution record');
      paths.set(path, source);
    }
    for (const attempt of result?.attempts ?? []) include(attempt);
  };
  for (const result of record.results ?? []) include(result);
  include(record.execution);
  include(record.runtime_observation?.probe);
  return [...paths.values()].sort((a, b) => a.path.localeCompare(b.path));
}

function bundleContent(bundle) { const { digest: omitted, ...content } = bundle; return content; }

export function verifyBundle(bundle) {
  if (bundle?.schema_version !== 1 || bundle.kind !== 'groundworks-evidence-bundle' || !Array.isArray(bundle.artifacts)) throw new Error('Expected a version 1 Groundworks evidence bundle');
  if (digest(bundleContent(bundle)) !== bundle.digest) throw new Error('Evidence bundle digest mismatch; content changed');
  validateRecord(bundle.record);
  const paths = new Set();
  for (const artifact of bundle.artifacts) {
    if (typeof artifact?.path !== 'string' || !artifact.path.startsWith('.groundworks/evidence/') || paths.has(artifact.path) || artifact.encoding !== 'base64' || typeof artifact.content !== 'string') throw new Error('Invalid or duplicate evidence artifact');
    // Validate path structure before any import; extraction never follows the
    // source path, but a portable manifest must not contain traversal names.
    if (artifact.path.split('/').some(part => !part || part === '.' || part === '..') || artifact.path.includes('\\') || artifact.path.includes('\0')) throw new Error('Unsafe evidence artifact path');
    const bytes = Buffer.from(artifact.content, 'base64');
    if (bytes.toString('base64') !== artifact.content || bytes.length !== artifact.bytes || digest(bytes) !== artifact.sha256) throw new Error(`Evidence artifact digest mismatch: ${artifact.path}`);
    paths.add(artifact.path);
  }
  for (const source of logSources(bundle.record)) {
    const artifact = bundle.artifacts.find(item => item.path === source.path);
    if (!artifact) throw new Error('Evidence bundle is missing execution logs');
    if ((source.sha256 && source.sha256 !== artifact.sha256) || (source.bytes !== null && source.bytes !== artifact.bytes)) throw new Error(`Execution log differs from recorded content: ${source.path}`);
  }
  return { integrity: 'verified', origin: 'unauthenticated', digest: bundle.digest, artifacts: bundle.artifacts.length };
}

function sourceState(root, record) {
  if (record.kind === 'method-comparison') {
    const method = loadMethods(root).methods.find(item => item.id === record.method);
    return method?.valid === true && method.hash === record.method_hash;
  }
  return validSnapshot(record.sources) && snapshotCurrent(root, record.sources);
}

function writeUnique(root, file, value) {
  const path = confinedPath(root, file);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, { flag: 'wx' });
  return file;
}

function demotedRecord(bundle, bundleFile) {
  return { ...bundle.record, untrusted_import: true, ci: false, ci_source: null, ci_run: null,
    import_origin: { digest: bundle.digest, bundle_file: bundleFile, integrity: 'verified', authentication: 'none', claimed_ci: bundle.record.ci ?? false, claimed_ci_run: bundle.record.ci_run ?? null } };
}

function checkLocalLogs(root, record) {
  for (const source of logSources(record)) {
    const bytes = readFileSync(confinedPath(root, source.path, { mustExist: true }));
    if ((source.sha256 && digest(bytes) !== source.sha256) || (source.bytes !== null && source.bytes !== bytes.length)) throw new Error(`Execution log differs from recorded content: ${source.path}`);
  }
}

function importedBundle(root, record) {
  const bundle = readExecution(root, record.import_origin?.bundle_file).value;
  verifyBundle(bundle);
  if (bundle.digest !== record.import_origin?.digest || digest(record) !== digest(demotedRecord(bundle, record.import_origin.bundle_file))) throw new Error('Imported record no longer matches its origin bundle');
  return bundle;
}

export function exportEvidence(root, input, output) {
  if (!output) throw new Error('evidence export requires --output <repository-relative file>');
  const { value } = readExecution(root, input);
  const record = validateRecord(value.kind === 'groundworks-evidence-bundle' ? (verifyBundle(value), value.record) : value);
  let sourceBundle = value.kind === 'groundworks-evidence-bundle' ? value : null;
  if (!sourceBundle && record.import_origin?.bundle_file) {
    sourceBundle = importedBundle(root, record);
  }
  const artifacts = sourceBundle ? sourceBundle.artifacts : logSources(record).map(source => {
    const file = source.path;
    if (!file.startsWith('.groundworks/evidence/')) throw new Error(`Log is outside the evidence directory: ${file}`);
    const bytes = readFileSync(confinedPath(root, file, { mustExist: true }));
    if ((source.sha256 && digest(bytes) !== source.sha256) || (source.bytes !== null && source.bytes !== bytes.length)) throw new Error(`Execution log differs from recorded content: ${file}`);
    return { path: file, encoding: 'base64', bytes: bytes.length, sha256: digest(bytes), content: bytes.toString('base64') };
  });
  const content = { schema_version: 1, kind: 'groundworks-evidence-bundle', exported_at: new Date().toISOString(), record, artifacts };
  const bundle = { ...content, digest: digest(content) };
  writeUnique(root, output, bundle);
  return { schema_version: 1, file: output, ...verifyBundle(bundle), revision: record.revision,
    meaning: 'Content hashes detect changes against this manifest; they are not signatures or independent execution proof.' };
}

export function importEvidence(root, input) {
  const { value: bundle } = readExecution(root, input);
  const integrity = verifyBundle(bundle);
  const id = randomUUID();
  const base = `.groundworks/evidence/imports/${id}`;
  const record = demotedRecord(bundle, `${base}/bundle.json`);
  writeUnique(root, `${base}/bundle.json`, bundle);
  writeUnique(root, `${base}/record.json`, record);
  return { schema_version: 1, file: `${base}/record.json`, bundle_file: `${base}/bundle.json`, ...integrity, revision: record.revision,
    sources_match: sourceState(root, record), trusted_for_gates: false,
    meaning: 'Imported claims are kept separately, never promoted to local or CI proof. Replay explicitly to obtain a new execution.' };
}

export function inspectEvidence(root, input) {
  const { file, value } = readExecution(root, input);
  const bundle = value.kind === 'groundworks-evidence-bundle';
  const integrity = bundle ? verifyBundle(value) : { integrity: 'not-bundled', origin: value.untrusted_import ? 'unauthenticated-import' : 'local-record; identity is not authenticated' };
  const record = validateRecord(bundle ? value.record : value);
  if (!bundle) {
    if (record.untrusted_import) importedBundle(root, record);
    else checkLocalLogs(root, record);
  }
  return { schema_version: 1, file, ...integrity, revision_matches: record.revision === gitHead(root), sources_match: sourceState(root, record),
    current_tree: treeState(root), record, meaning: 'Matching hashes establish content identity, not authenticated origin or correctness.' };
}

export async function replayEvidence(root, input, flags = {}) {
  const inspected = inspectEvidence(root, input);
  const record = inspected.record;
  const prerequisites = [
    { id: 'revision', met: inspected.revision_matches, reason: 'The exact recorded Git revision must be checked out' },
    { id: 'clean-tree', met: inspected.current_tree === 'clean' && record.tree_state === 'clean', reason: 'Both original and current source trees must be clean' },
    { id: 'sources', met: inspected.sources_match, reason: 'Declared source hashes must match' },
  ];
  let ids;
  let selection = null;
  if (record.kind === 'method-comparison') {
    const method = loadMethods(root).methods.find(item => item.id === record.method);
    const command = method?.adapter?.command?.[0];
    const suffixes = process.platform === 'win32' ? ['', ...(process.env.PATHEXT ?? '.EXE;.CMD').split(';')] : [''];
    const available = command === 'node' || (process.env.PATH ?? '').split(delimiter).some(directory => directory && suffixes.some(suffix => {
      try { accessSync(join(directory, `${command}${suffix}`), constants.X_OK); return true; } catch { return false; }
    }));
    prerequisites.push({ id: 'adapter', met: Boolean(method?.adapter), reason: 'The method adapter must still be declared' });
    prerequisites.push({ id: 'interpreter', met: Boolean(command && available), reason: 'The declared adapter interpreter must be available' });
    if (command === 'node') prerequisites.push({ id: 'node-runtime', met: runtimeMatches(process.version, method.runtime.version) && (!record.runtime_observation?.observed_version || record.runtime_observation.observed_version === process.version.replace(/^v/, '')), reason: 'Use the recorded exact Node adapter runtime; comparison-only records must satisfy the declaration' });
  } else {
    const { contracts, error } = await loadRegister(root);
    if (error) throw new Error(error);
    ids = [...record.selected_contracts, ...record.selected_checks];
    if (record.selection?.inputs) selection = prepareContext(root, { ...record.selection.inputs, contracts });
    prerequisites.push({ id: 'selection', met: record.selection_id ? selection?.selection_id === record.selection_id && !selection.findings.some(item => item.level === 'fail') : record.selection_complete !== false,
      reason: 'Recorded context selection must still resolve without losing its coverage limits' });
    prerequisites.push({ id: 'node-runtime', met: record.environment?.node === process.version, reason: 'Use the exact recorded Node version for check orchestration' });
    prerequisites.push({ id: 'commands', met: ids.every(id => contracts.some(entry => entry.id === id)) && record.results.every(result => contracts.some(entry => entry.id === result.id && matchesHarness(entry.harness, result))), reason: 'Selected checks and command identities must still exist' });
  }
  const ready = prerequisites.every(item => item.met);
  const preparation = { schema_version: 1, ready, executed: false, prerequisites,
    limitations: ['Project-specific services, credentials, library installations and network availability are not automatically certified. No command runs without --execute.'] };
  if (!flags.execute || !ready) return preparation;
  const result = record.kind === 'method-comparison' ? await testMethod(root, record.method, flags)
    : await runContracts(root, { ids, selection, timeoutMs: flags['timeout-ms'], retries: flags.retries, jobs: flags.jobs });
  return { ...preparation, executed: true, result };
}
