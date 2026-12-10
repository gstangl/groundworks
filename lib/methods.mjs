// Bind project-owned calculation/reference methods without importing or running
// them. A valid binding is a declaration, never a claim of scientific validity.
import { existsSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { confinedPath, resolveReference } from './references.mjs';
import { finding } from './report.mjs';

export const METHODS_FILE = 'groundworks/methods.json';
export const METHOD_ID_PATTERN = /^[a-z0-9]+(?:[.-][a-z0-9]+)*$/;
const CHECK_ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const hash = value => createHash('sha256').update(value).digest('hex');
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const line = value => typeof value === 'string' && value.trim().length > 0 && !/[\r\n\0]/.test(value);
const uniqueStrings = value => Array.isArray(value) && value.every(line) && new Set(value).size === value.length;
const sortObject = value => Array.isArray(value) ? value.map(sortObject) : object(value)
  ? Object.fromEntries(Object.keys(value).sort().map(key => [key, sortObject(value[key])])) : value;

export function loadMethods(root) {
  const findings = [];
  const result = { schema_version: 1, present: false, manifest: null, manifest_hash: null, methods: [], findings };
  const fail = message => findings.push(finding('fail', 'methods', message, { file: METHODS_FILE }));
  let manifest;
  try {
    const path = confinedPath(root, METHODS_FILE);
    if (!existsSync(path)) return result;
    result.present = true;
    const bytes = readFileSync(path);
    result.manifest_hash = hash(bytes);
    manifest = JSON.parse(bytes.toString('utf8'));
  } catch (error) { fail(`cannot read method bindings: ${error.message}`); return result; }
  result.manifest = manifest;
  if (!object(manifest) || manifest.schema_version !== 1 || !Array.isArray(manifest.methods)) {
    fail('method bindings need schema_version: 1 and a methods array');
    return result;
  }
  const ids = new Set();
  for (const entry of manifest.methods) {
    if (!object(entry) || typeof entry.id !== 'string' || !METHOD_ID_PATTERN.test(entry.id)) {
      fail('each method needs a stable lowercase kebab-case or dotted id');
      continue;
    }
    if (ids.has(entry.id)) { fail(`duplicate method id: ${entry.id}`); continue; }
    ids.add(entry.id);
    const before = findings.length;
    const invalid = message => fail(`method "${entry.id}": ${message}`);
    const warn = message => findings.push(finding('warn', 'methods', `method "${entry.id}": ${message}`, { file: METHODS_FILE }));
    const sources = new Map();
    const addSource = (path, role) => {
      const absolute = confinedPath(root, path, { mustExist: true });
      if (!sources.has(path)) sources.set(path, { path, hash: hash(readFileSync(absolute)), roles: [] });
      const source = sources.get(path);
      if (!source.roles.includes(role)) source.roles.push(role);
      return absolute;
    };
    const addReference = (reference, role) => {
      const resolved = resolveReference(root, reference);
      addSource(resolved.path, role);
      return resolved;
    };
    const files = (values, field, role) => {
      if (!uniqueStrings(values)) { invalid(`${field} must be an array of unique local file paths`); return; }
      for (const path of values) {
        try { addSource(path, role); }
        catch (error) { invalid(`${field}: ${error.message}`); }
      }
    };
    if (!line(entry.version)) invalid('version must name the project-owned method revision');
    let definition_path = null;
    let definition_content = null;
    try {
      if (typeof entry.definition !== 'string' || !/\.md(?:#|$)/i.test(entry.definition)) throw new Error('definition must reference a readable Markdown file or heading');
      const reference = addReference(entry.definition, 'definition');
      definition_path = reference.path;
      definition_content = readFileSync(confinedPath(root, reference.path, { mustExist: true }), 'utf8');
    } catch (error) { invalid(error.message); }
    if (!object(entry.implementation)) invalid('implementation must bind a canonical project-owned source');
    else {
      if (!['module', 'library', 'expression', 'reference-model'].includes(entry.implementation.kind)) invalid('implementation.kind must be module, library, expression or reference-model');
      try { addSource(entry.implementation.entrypoint, 'implementation'); }
      catch (error) { invalid(`implementation.entrypoint: ${error.message}`); }
      files(entry.implementation.artifacts, 'implementation.artifacts', 'implementation');
    }
    if (!object(entry.runtime) || !line(entry.runtime.name) || !line(entry.runtime.version)) invalid('runtime needs a name and a declared version; this does not attest the runtime used by a check');
    else files(entry.runtime.artifacts, 'runtime.artifacts', 'runtime');
    if (entry.adapter !== undefined) {
      const adapter = entry.adapter;
      if (!object(adapter) || !Array.isArray(adapter.command) || adapter.command.length < 2 || !adapter.command.every(line)) invalid('adapter.command must be an argument array naming an interpreter and a local entrypoint');
      else {
        if (!['node', 'python', 'python3', 'ruby'].includes(adapter.command[0])) invalid('adapter interpreter must be node, python, python3 or ruby; other runtimes can use a registered command check');
        try { addSource(adapter.command[1], 'adapter'); } catch (error) { invalid(`adapter entrypoint: ${error.message}`); }
        files(adapter.sources ?? [], 'adapter.sources', 'adapter');
        const runtimeName = adapter.command[0] === 'python3' ? 'python' : adapter.command[0];
        if ((entry.runtime?.name === 'python3' ? 'python' : entry.runtime?.name) !== runtimeName) invalid('adapter interpreter must match the declared method runtime');
      }
      if (adapter?.timeout_ms !== undefined && (!Number.isInteger(adapter.timeout_ms) || adapter.timeout_ms < 1 || adapter.timeout_ms > 86400000)) invalid('adapter.timeout_ms must be an integer from 1 to 86400000');
    }
    files(entry.configuration, 'configuration', 'configuration');
    files(entry.datasets, 'datasets', 'dataset');
    const reference_checks = uniqueStrings(entry.reference_checks) && entry.reference_checks.every(id => CHECK_ID_PATTERN.test(id)) ? entry.reference_checks : [];
    if (reference_checks !== entry.reference_checks) invalid('reference_checks must contain unique check IDs');
    else if (!reference_checks.length) warn('no reference checks are declared; method behavior is unverified');
    const reference_expectations = entry.reference_expectations ?? [];
    if (!Array.isArray(reference_expectations)) invalid('reference_expectations must be an array of source and provenance references');
    else {
      if (!reference_expectations.length) warn('independent reference expectations are undeclared; registered checks alone do not establish an independent oracle');
      const seen = new Set();
      for (const expectation of reference_expectations) {
        if (!object(expectation)) { invalid('reference expectations need a local source and provenance reference'); continue; }
        try {
          const source = addReference(expectation.source, 'reference expectations');
          const provenance = addReference(expectation.provenance, 'reference provenance');
          const identity = `${expectation.source}\0${expectation.provenance}`;
          if (seen.has(identity)) invalid(`duplicate reference expectation: ${expectation.source}`);
          seen.add(identity);
          if (source.path === entry.implementation?.entrypoint) warn('reference expectations share the implementation entrypoint; independence requires separate human review');
          if (!/\.md$/i.test(provenance.path)) invalid('reference expectation provenance must be readable Markdown');
        } catch (error) { invalid(`reference expectation: ${error.message}`); }
      }
    }
    const sourceList = [...sources.values()].map(source => ({ ...source, roles: source.roles.sort() })).sort((a, b) => a.path.localeCompare(b.path));
    result.methods.push({
      ...entry, reference_checks, reference_expectations, definition_path, definition_content,
      sources: sourceList,
      hash: hash(JSON.stringify({ declaration: sortObject(entry), sources: sourceList })),
      valid: !findings.slice(before).some(item => item.level === 'fail'),
      verification: 'not-run',
    });
  }
  result.methods.sort((a, b) => a.id.localeCompare(b.id));
  return result;
}

export function checkMethods(root, checks) {
  const index = loadMethods(root);
  const findings = [...index.findings];
  if (checks === undefined) return findings;
  if (!Array.isArray(checks)) throw new Error('checks must be an array');
  const byId = new Map(checks.map(check => [check.id, check]));
  for (const method of index.methods) {
    for (const id of method.reference_checks) {
      const check = byId.get(id);
      if (!check) findings.push(finding('fail', 'methods', `method "${method.id}": unknown reference check: ${id}`, { file: METHODS_FILE }));
      else if (check.harness?.kind !== 'command') findings.push(finding('warn', 'methods', `method "${method.id}": reference check "${id}" is not an executable command check; its declaration is not an executed comparison`, { file: METHODS_FILE }));
    }
  }
  return findings;
}

export function listMethods(root) {
  const index = loadMethods(root);
  return { schema_version: 1, present: index.present, methods: index.methods.map(({ definition_content, ...method }) => method), findings: index.findings };
}

export function showMethod(root, id) {
  const index = loadMethods(root);
  const method = index.methods.find(entry => entry.id === id);
  if (!method) throw new Error(`unknown method: ${id}`);
  return { schema_version: 1, method, findings: index.findings };
}
