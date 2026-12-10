// Project-owned adapters compare independently selected numeric cases. This is
// a finite-case comparison, never a proof of scientific validity or equivalence.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';
import { loadMethods } from './methods.mjs';
import { confinedPath, resolveReference } from './references.mjs';
import { digest } from './evidence.mjs';
import { gitHead } from './paths.mjs';
import { treeState } from './contracts.mjs';
import { boundedInteger, executeLogged } from './assurance-process.mjs';

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const text = value => typeof value === 'string' && value.trim().length > 0;
const numeric = value => typeof value === 'number' && Number.isFinite(value);
const version = value => String(value).replace(/^v/, '');
const runtimeName = value => value === 'python3' ? 'python' : value;
export function runtimeMatches(actual, declared) {
  const lowerBound = /^>=(\d+)$/.exec(declared);
  return lowerBound ? /^\d+\.\d+\.\d+(?:[-+][\w.-]+)?$/.test(version(actual)) && Number(version(actual).split('.')[0]) >= Number(lowerBound[1]) : version(actual) === version(declared);
}

export function methodCases(root, id) {
  const index = loadMethods(root);
  if (index.findings.some(item => item.level === 'fail')) throw new Error(index.findings.filter(item => item.level === 'fail').map(item => item.message).join('; '));
  const method = index.methods.find(item => item.id === id);
  if (!method) throw new Error(`Unknown method: ${id}`);
  if (!method.adapter) throw new Error(`Method ${id} has no declared adapter; use its registered reference checks`);
  const cases = [];
  const ids = new Set();
  for (const reference of method.reference_expectations) {
    const source = resolveReference(root, reference.source);
    if (source.fragment || !/\.json$/i.test(source.path)) throw new Error(`Adapter reference cases must be complete JSON files: ${reference.source}`);
    const fixture = JSON.parse(readFileSync(confinedPath(root, source.path, { mustExist: true }), 'utf8'));
    if (fixture.schema_version !== 1 || !Array.isArray(fixture.cases) || !fixture.cases.length) throw new Error(`Invalid reference fixture: ${reference.source}`);
    for (const item of fixture.cases) {
      if (!object(item) || !text(item.id) || ids.has(item.id) || !Object.hasOwn(item, 'input') || !object(item.expected) || !numeric(item.expected.value) || !text(item.expected.unit)) throw new Error(`Reference cases need unique IDs, inputs and finite expected values with units: ${reference.source}`);
      ids.add(item.id);
      const tolerance = { absolute: 0, relative: 0, ...item.tolerance };
      if ((item.tolerance !== undefined && !object(item.tolerance)) || !numeric(tolerance.absolute) || !numeric(tolerance.relative) || tolerance.absolute < 0 || tolerance.relative < 0) throw new Error(`Invalid tolerance for ${item.id}`);
      cases.push({ ...item, tolerance, source: reference.source, provenance: reference.provenance });
    }
  }
  if (!cases.length) throw new Error(`Method ${id} has no reference cases`);
  return { method, cases };
}

export function compareMethodCases(method, cases, results) {
  if (!object(results) || results.schema_version !== 1 || !object(results.runtime) || !text(results.runtime.name) || !text(results.runtime.version) || !Array.isArray(results.cases)) throw new Error('Adapter results need schema_version 1, runtime name/version and cases');
  if (runtimeName(results.runtime.name) !== runtimeName(method.runtime.name) || !runtimeMatches(results.runtime.version, method.runtime.version)) throw new Error('Adapter-reported runtime differs from the declared method runtime');
  const byId = new Map();
  for (const item of results.cases) {
    if (!object(item) || !text(item.id) || byId.has(item.id) || !numeric(item.value) || !text(item.unit)) throw new Error('Adapter cases need unique IDs and finite values with units');
    if (!cases.some(expected => expected.id === item.id)) throw new Error(`Unexpected adapter case: ${item.id}`);
    byId.set(item.id, item);
  }
  return cases.map(expected => {
    const actual = byId.get(expected.id);
    const allowance = Math.max(expected.tolerance.absolute, Math.abs(expected.expected.value) * expected.tolerance.relative);
    const difference = actual ? Math.abs(actual.value - expected.expected.value) : null;
    const sameUnit = actual?.unit === expected.expected.unit;
    const passed = Boolean(actual && sameUnit && difference <= allowance);
    return { id: expected.id, input: expected.input, expected: expected.expected, actual: actual ? { value: actual.value, unit: actual.unit } : null,
      tolerance: expected.tolerance, allowance, difference, result: passed ? 'passed' : 'failed',
      reason: !actual ? 'missing result' : !sameUnit ? 'unit mismatch; no implicit unit conversion' : passed ? 'within declared tolerance' : 'outside declared tolerance',
      source: expected.source, provenance: expected.provenance };
  });
}

function record(root, file, data) {
  const path = confinedPath(root, file);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(data, null, 2)}\n`, { flag: 'wx' });
  return { ...data, file };
}

export async function testMethod(root, id, flags = {}) {
  const { method, cases } = methodCases(root, id);
  const comparisonOnly = typeof flags.results === 'string';
  const runId = randomUUID();
  const base = `.groundworks/evidence/methods/${runId}`;
  const revision = gitHead(root);
  const tree_state = treeState(root);
  const timeoutMs = Math.min(boundedInteger(flags['timeout-ms'], 300000, 'timeout-ms'), method.adapter.timeout_ms ?? 300000);
  const input = { schema_version: 1, method: method.id, cases: cases.map(item => ({ id: item.id, input: item.input })) };
  let results;
  let execution = null;
  let runtime = null;
  let error = null;
  let resultSource = null;
  if (comparisonOnly) {
    const bytes = readFileSync(confinedPath(root, flags.results, { mustExist: true }));
    resultSource = { file: flags.results, digest: digest(bytes) };
    results = JSON.parse(bytes.toString('utf8'));
  } else {
    const inputFile = `${base}/input.json`;
    record(root, inputFile, input);
    const command = [...method.adapter.command];
    if (command[0] === 'node') command[0] = process.execPath;
    const probe = await executeLogged(root, [command[0], '--version'], { logPrefix: `${base}/runtime`, timeoutMs: Math.min(timeoutMs, 10000) });
    const probeText = `${probe.stdout_tail}\n${probe.stderr_tail}`.trim();
    const observedVersion = probeText.match(/(?:^|[^0-9])(\d+\.\d+\.\d+(?:[-+][\w.-]+)?)/)?.[1];
    runtime = { interpreter: command[0], declared: method.runtime, observed_version: observedVersion ?? null, version_output: probeText,
      observation: command[0] === process.execPath ? 'exact Node executable used for adapter' : 'version output from the same interpreter command; dependencies and origin are not authenticated', probe };
    if (probe.exit_code !== 0 || !runtimeMatches(observedVersion, method.runtime.version)) error = 'Observed interpreter version differs from the declared method runtime or its probe failed';
    else {
      execution = await executeLogged(root, command, { logPrefix: `${base}/adapter`, timeoutMs,
        env: { ...process.env, GROUNDWORKS_METHOD_INPUT: inputFile, GROUNDWORKS_METHOD_ID: method.id } });
      if (execution.exit_code !== 0) error = execution.error ?? `Adapter exited ${execution.exit_code}`;
      else {
        try { results = JSON.parse(readFileSync(confinedPath(root, execution.stdout_file), 'utf8')); }
        catch (issue) { error = `Adapter stdout must be one JSON result: ${issue.message}`; }
      }
    }
  }
  let comparisons = [];
  if (!error) {
    try {
      comparisons = compareMethodCases(method, cases, results);
      if (runtime && version(results.runtime.version) !== runtime.observed_version) throw new Error('Adapter-reported runtime differs from the observed interpreter version');
    }
    catch (issue) { error = issue.message; }
  }
  const after = loadMethods(root).methods.find(item => item.id === id);
  const sources_unchanged = after?.valid === true && after.hash === method.hash;
  const finished_revision = gitHead(root);
  const finished_tree_state = treeState(root);
  if (!sources_unchanged || finished_revision !== revision || finished_tree_state !== tree_state) error ??= 'Method sources or code subject changed during comparison';
  const data = { schema_version: 1, kind: 'method-comparison', run_id: runId, method: method.id, method_version: method.version,
    method_hash: method.hash, sources: method.sources, revision, tree_state, finished_revision, finished_tree_state, sources_unchanged,
    executed: !comparisonOnly && execution !== null, checked_at: new Date().toISOString(), runtime_observation: runtime,
    adapter_reported_runtime: results?.runtime ?? null, results_source: resultSource, execution, comparisons, error,
    result: !error && comparisons.length === cases.length && comparisons.every(item => item.result === 'passed') ? 'passed' : 'failed',
    meaning: comparisonOnly ? 'Supplied results compared with bound cases; execution and runtime are not independently observed.' : 'Finite reference cases only. Provenance is declared; business correctness, scientific validity and independence require review.' };
  return record(root, `${base}/result.json`, data);
}
