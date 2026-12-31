// The contract register: loading, the deterministic check, running the
// command harnesses into evidence, and the status ladder.
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { finding } from './report.mjs';
import { REGISTER_FILE, EVIDENCE_FILE, LADDER, gitHead, projectPath } from './paths.mjs';
import { checkReference, confinedPath } from './references.mjs';
import { checkSpecs, loadSpecs } from './specs.mjs';
import { loadMethods } from './methods.mjs';
import { resolveSelection, snapshotCurrent, sourceSnapshot, storeEvidence, validSnapshot, executionInputs, trackedInputs, entrySources, digest } from './evidence.mjs';
import { boundedInteger, executeLogged } from './assurance-process.mjs';
import { observe, saveObservation, traceEnvironment } from './observed-inputs.mjs';
import { collectSummaries, summaryNames, turboEnvironment } from './turbo.mjs';

const ID_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const CADENCES = ['on_change', 'daily', 'weekly', 'monthly', 'release'];
// Cadences that promise the harness runs again on its own. `release` is driven
// by a person cutting one, so it is not expected to name a lane.
const SCHEDULED_CADENCES = ['on_change', 'daily', 'weekly', 'monthly'];
// Where a project keeps the files that could run a harness on a schedule. The
// last four are the homes a native app ships from: Xcode Cloud (`ci_scripts`),
// Bitrise, Codemagic and fastlane; without them a store-bound project was never
// asked for a lane or a ladder.
export const LANE_HOMES = ['.github/workflows', '.gitlab-ci.yml', 'ci_scripts', 'bitrise.yml', 'codemagic.yaml', 'fastlane'];
const HARNESS_KINDS = ['command', 'manual', 'unguarded'];
export const CHECKS_FILE = 'groundworks/checks.mjs';
export const registerKind = entry => entry?.register_kind === 'check' ? 'check' : 'contract';

// How long a passing run keeps describing the present, per cadence. `on_change`
// is bound to the revision and not to the clock, and `release` evidence never
// expires by time alone; the rest go stale when the window has passed.
const CADENCE_WINDOW_DAYS = { daily: 1, weekly: 7, monthly: 31 };

// The environment says "CI" only with these values: the literal string "false"
// is a denial, and every shell exports it as truthy text.
const CI_TRUE = ['1', 'true', 'yes'];
const CI_VARIABLES = ['CI', 'GITHUB_ACTIONS', 'GITLAB_CI'];

// Monotonic within the process, so a re-read is never served from the cache.
let registerReads = 0;

export async function loadRegister(root) {
  try {
    // The query string defeats the module cache so a rewritten register is
    // re-read. A timestamp alone does not: two reads inside the same
    // millisecond produce the same URL and the second one gets the cached
    // module. That is not hypothetical — it made a test pass here and fail on a
    // faster CI runner, which is the same way it would silently hand a tool the
    // register it just replaced.
    const read = async (name, optional = false) => {
      const file = confinedPath(root, name);
      if (!existsSync(file)) {
        if (optional) return [];
        throw new Error(`${name} is missing`);
      }
      let module;
      try { module = await import(`${pathToFileURL(file).href}?t=${Date.now()}-${(registerReads += 1)}`); }
      catch (error) { throw new Error(`${name} failed to import: ${error.message}`); }
      if (!Array.isArray(module.default)) throw new Error(`${name} must default-export an array`);
      return module.default;
    };
    const hard_contracts = (await read(REGISTER_FILE)).map(entry => entry && typeof entry === 'object' ? { ...entry, ...(entry.register_kind !== undefined ? { register_kind: 'contract' } : {}) } : entry);
    const checks = (await read(CHECKS_FILE, true)).map(entry => entry && typeof entry === 'object' ? { ...entry, register_kind: 'check' } : entry);
    const hardIds = new Set(hard_contracts.map(entry => entry?.id));
    const collision = checks.find(entry => hardIds.has(entry?.id));
    if (collision) throw new Error(`duplicate id across contracts and checks: ${collision.id}`);
    // Preserve existing consumers: this property is the executable register.
    // New consumers can distinguish hard obligations through register_kind.
    return { contracts: [...hard_contracts, ...checks], hard_contracts, checks, error: null };
  } catch (error) {
    return { contracts: null, hard_contracts: null, checks: null, error: error.message };
  }
}

export async function checkContracts(root) {
  const { contracts, error } = await loadRegister(root);
  if (error) return [finding('fail', 'contracts', error, { file: REGISTER_FILE })];

  const findings = [];
  const seen = new Set();
  // Only ask where a cadence is realised in a project that HAS somewhere to
  // realise it. A project without CI is a project without CI, and telling it so
  // once per contract would be noise, not a finding.
  const hasLanes = LANE_HOMES.some((home) => existsSync(projectPath(root, home)));

  contracts.forEach((entry, index) => {
    const item = entry && typeof entry === 'object' ? entry : {};
    const file = registerKind(item) === 'check' ? CHECKS_FILE : REGISTER_FILE;
    const fail = (message) => findings.push(finding('fail', 'contracts', message, { file }));
    const warn = (message) => findings.push(finding('warn', 'contracts', message, { file }));
    const validId = typeof item.id === 'string' && ID_PATTERN.test(item.id);
    const label = validId ? `${registerKind(item)} "${item.id}"` : `${registerKind(item)} #${index}`;

    if (!validId) {
      fail(`${label}: id must be a non-empty kebab-case string`);
    } else if (seen.has(item.id)) {
      fail(`${label}: duplicate id`);
    } else {
      seen.add(item.id);
    }

    if (!nonEmptyString(item.requirement)) {
      fail(`${label}: requirement must be a non-empty string`);
    }

    if (!nonEmptyString(item.defined_in)) {
      fail(`${label}: defined_in must be a path or path#fragment`);
    } else {
      for (const issue of checkReference(root, item.defined_in)) fail(`${label}: defined_in ${issue.message}`);
    }

    const harness = item.harness;
    if (!harness || typeof harness !== 'object' || Array.isArray(harness)) {
      fail(`${label}: harness must be an object with kind "command", "manual" or "unguarded"`);
    } else if (!HARNESS_KINDS.includes(harness.kind)) {
      fail(`${label}: harness.kind must be "command", "manual" or "unguarded"`);
    } else if (harness.kind === 'command' && !nonEmptyString(harness.run)) {
      fail(`${label}: harness.run must be a non-empty shell command`);
    } else if (harness.kind === 'unguarded' && !nonEmptyString(harness.reason)) {
      fail(`${label}: harness.reason must explain why no executable seam exists`);
    } else if (harness.kind === 'manual') {
      if (!nonEmptyString(harness.by)) fail(`${label}: manual harness needs a named decision maker (by)`);
      try { confinedPath(root, harness.file); } catch (error) { fail(`${label}: manual harness ${error.message}`); }
    }
    if (harness?.independent !== undefined && typeof harness.independent !== 'boolean') fail(`${label}: harness.independent must be a boolean`);
    if (harness?.shared_run !== undefined && (harness.kind !== 'command' || !nonEmptyString(harness.shared_run))) fail(`${label}: harness.shared_run must be a non-empty command covering this check`);
    if (harness?.timeout_ms !== undefined && (!Number.isInteger(harness.timeout_ms) || harness.timeout_ms < 1 || harness.timeout_ms > 86400000)) fail(`${label}: harness.timeout_ms must be an integer from 1 to 86400000`);
    if (item.sources !== undefined) {
      if (!Array.isArray(item.sources)) fail(`${label}: sources must contain local reference paths`);
      else for (const reference of item.sources) for (const issue of checkReference(root, reference)) fail(`${label}: source ${issue.message}`);
    }

    if (!CADENCES.includes(item.cadence)) {
      fail(`${label}: cadence must be one of ${CADENCES.join(', ')}`);
    }

    // A cadence says WHEN this harness runs, which is a promise about CI — but
    // it only ever controlled how long a pass keeps describing the present. A
    // register can be entirely green and entirely unwired: every harness passed
    // when somebody last ran it, and none of them is scheduled to run again.
    // `lane` is where the project says which file realises the cadence. It is
    // optional and reported, never failed: a project without CI is a project
    // without CI, not a broken one.
    if (item.lane !== undefined) {
      if (!nonEmptyString(item.lane)) {
        fail(`${label}: lane must be a path to the file that runs this harness`);
      } else if (!existsSync(projectPath(root, item.lane))) {
        warn(`${label}: lane "${item.lane}" does not exist; the cadence names a file that is not there`);
      }
    } else if (hasLanes && SCHEDULED_CADENCES.includes(item.cadence)) {
      warn(`${label}: cadence "${item.cadence}" promises the harness runs again, but no lane says where`);
    }
  });

  return findings;
}

// Which subject a run checked: the commit, whether anything was uncommitted
// while it ran, and the exact command behind each result.
export function harnessFingerprint(run) {
  return createHash('sha256').update(String(run ?? '')).digest('hex');
}

export function matchesHarness(harness, result) {
  const command = result?.shared_run ?? harness?.run;
  return Boolean(command && (!result?.shared_run || result.shared_run === harness?.shared_run) && result?.harness_fingerprint === harnessFingerprint(command));
}

// 'clean' when nothing is modified or untracked, 'dirty' when something is,
// null when this is not a git repository and the subject cannot be identified.
export function treeState(root, { exact = false } = {}) {
  const config = exact ? [
    '-c', 'core.fileMode=true', '-c', 'core.symlinks=true', '-c', 'core.ignoreStat=false',
    '-c', 'core.fsmonitor=false', '-c', 'core.trustctime=true', '-c', 'core.checkStat=default',
  ] : [];
  const result = spawnSync('git', [...config, 'status', '--porcelain', '--untracked-files=normal', '--ignore-submodules=none'], { cwd: root, encoding: 'utf8' });
  if (result.status !== 0) return null;
  return result.stdout.trim().length === 0 ? 'clean' : 'dirty';
}

/**
 * What a provider publishes about the run itself. An environment variable
 * saying "CI" is a claim anyone can make — `CI=1 groundworks status --run` on a
 * laptop used to reach `reproduced_in_ci`, the one level the ladder reserves
 * for "never the producing agent". A run identity does not make forgery
 * impossible; it makes the claim CHECKABLE, because it points at something a
 * later reader can go and look at.
 *
 * `attempt` is here for a second reason: a suite that went green on its third
 * try is not the same evidence as one that went green on its first, and until
 * it is recorded nobody can tell the two apart afterwards.
 */
const CI_RUNS = [
  {
    provider: 'github-actions',
    repository: 'GITHUB_REPOSITORY',
    run_id: 'GITHUB_RUN_ID',
    attempt: 'GITHUB_RUN_ATTEMPT',
    sha: 'GITHUB_SHA',
  },
  {
    provider: 'gitlab-ci',
    repository: 'CI_PROJECT_PATH',
    run_id: 'CI_PIPELINE_ID',
    attempt: 'CI_JOB_ID',
    sha: 'CI_COMMIT_SHA',
  },
];

/** The provider's own account of this run, or null when it gave none. */
export function detectCiRun(env = process.env) {
  for (const shape of CI_RUNS) {
    const runId = env[shape.run_id];
    if (typeof runId !== 'string' || !runId.trim()) continue;
    const attempt = Number.parseInt(env[shape.attempt] ?? '', 10);
    return {
      provider: shape.provider,
      repository: env[shape.repository] ?? null,
      run_id: runId.trim(),
      attempt: Number.isFinite(attempt) && attempt > 0 ? attempt : 1,
      sha: env[shape.sha] ?? null,
    };
  }
  return null;
}

export function detectCi(env = process.env) {
  for (const name of CI_VARIABLES) {
    const value = env[name];
    if (typeof value === 'string' && CI_TRUE.includes(value.trim().toLowerCase())) {
      return { ci: true, ci_source: name, ci_run: detectCiRun(env) };
    }
  }
  return { ci: false, ci_source: null, ci_run: null };
}

export async function runContracts(root, options = {}) {
  const { contracts, error } = await loadRegister(root);
  if (error) throw new Error(error);
  const invalid = [...await checkContracts(root), ...checkSpecs(root, contracts)].filter(item => item.level === 'fail');
  if (invalid.length) throw new Error(invalid.map(item => item.message).join('\n'));
  const selection = resolveSelection(root, options.selection, contracts);
  if (options.ids !== undefined && (!Array.isArray(options.ids) || new Set(options.ids).size !== options.ids.length || options.ids.some(id => !contracts.some(entry => entry.id === id)))) throw new Error('Execution IDs must be unique registered check or contract IDs');
  const selected = options.ids !== undefined ? contracts.filter(entry => options.ids.includes(entry.id)) : selection ? contracts.filter(entry => [...selection.contract_ids, ...(selection.check_ids ?? [])].includes(entry.id)) : contracts;
  const inputIndex = loadSpecs(root);
  const sourceOptions = { permissions: options.exact === true };
  const inputSources = new Map(selected.map(entry => [entry.id, entrySources(root, entry, inputIndex, contracts, sourceOptions)]));
  for (const [id, snapshot] of inputSources) if (!validSnapshot(snapshot)) throw new Error('Cannot bind inputs for ' + id + ': ' + snapshot.invalid);
  const sources = sourceSnapshot(root, selected, selection, sourceOptions);
  const sourceFiles = new Map(sources.files.map(source => [source.file, source]));
  for (const snapshot of inputSources.values()) for (const source of snapshot.files) sourceFiles.set(source.file, source);
  sources.files = [...sourceFiles.values()].sort((a, b) => a.file.localeCompare(b.file));
  sources.digest = digest(sources.files);
  const methods = loadMethods(root).methods.map(({ id, version, hash, runtime, sources }) => ({ id, version, hash, runtime, sources }));

  const { ci, ci_source, ci_run } =
    options.ci === undefined
      ? detectCi(process.env)
      : { ci: Boolean(options.ci), ci_source: options.ci ? 'option' : null, ci_run: options.ci_run ?? null };
  // The state before the harnesses run is the state they judged; anything a
  // harness changes shows up as a dirty tree at status time.
  const revision = gitHead(root);
  const tree_state = treeState(root);
  options.assertSubject?.();
  const inputTree = trackedInputs(root);

  const timeoutMs = boundedInteger(options.timeoutMs, 300000, 'timeout-ms');
  const retries = boundedInteger(options.retries, 0, 'retries', { min: 0, max: 10 });
  const jobs = boundedInteger(options.jobs, 1, 'jobs', { max: 8 });
  const logGroup = randomUUID();
  const results = [];
  // Observation runs each check's own command so its inputs can be attributed.
  const observing = options.observe === true;
  // Turborepo projects share one cache across worktrees; target evidence executes every task.
  const turbo = turboEnvironment(root, { exact: options.exact === true });
  const baseEnv = turbo ? { ...process.env, ...turbo.env } : process.env;
  const run = async (group, batchSize = 1) => {
    const entry = group.entries[0];
    const command = !observing && group.entries.length > 1 ? entry.harness.shared_run : entry.harness.run;
    const attempts = [];
    const traceDirectory = observing ? mkdtempSync(join(tmpdir(), 'groundworks-inputs-')) : null;
    let observed, workspace = null;
    const summariesBefore = turbo?.summaries ? summaryNames(root) : null;
    try {
      const started = Date.now();
      for (let attempt = 1; attempt <= retries + 1; attempt += 1) {
        const outcome = await executeLogged(root, command, { timeoutMs: Math.min(timeoutMs, entry.harness.timeout_ms ?? timeoutMs), logPrefix: `.groundworks/evidence/logs/${logGroup}/${entry.id}/attempt-${attempt}`,
          env: observing ? traceEnvironment(root, traceDirectory, baseEnv) : baseEnv });
        attempts.push({ attempt, ...outcome, result: outcome.exit_code === 0 ? 'passed' : 'failed' });
        if (outcome.exit_code === 0 || outcome.interrupted) break;
      }
      // Only a first-attempt pass is remembered; a retried pass may be flaky.
      if (observing && attempts.length === 1 && attempts[0].result === 'passed') {
        const record = observe(root, command, traceDirectory, { durationMs: Date.now() - started, revision });
        saveObservation(root, record);
        observed = { inputs: record.inputs.length, processes: record.processes, open: record.open, digest: record.digest };
      }
      if (summariesBefore) workspace = collectSummaries(root, summariesBefore, { attributed: batchSize === 1, forced: turbo.forced });
    } finally { if (traceDirectory) rmSync(traceDirectory, { recursive: true, force: true }); }
    const last = attempts.at(-1);
    return group.entries.map(covered => ({ id: covered.id, ...last, harness_fingerprint: harnessFingerprint(command), attempts, inputs: executionInputs(root, covered, inputTree, inputIndex), input_sources: inputSources.get(covered.id),
      ...(!observing && group.entries.length > 1 ? { shared_run: command, shared_checks: group.entries.map(item => item.id) } : {}),
      ...(observed ? { observed_inputs: observed } : {}),
      ...(workspace ? { turbo: { ...workspace, shared_cache: turbo.shared_cache } } : {}),
      passed_after_retry: last.result === 'passed' && attempts.length > 1 }));
  };
  // Sharing is an explicit declaration that this command covers each check.
  // Equal commands without that declaration still execute separately.
  const groups = [];
  const shared = new Map();
  for (const entry of selected.filter(entry => entry.harness.kind === 'command')) {
    const sharedCommand = observing ? entry.harness.run : entry.harness.shared_run;
    const key = sharedCommand && JSON.stringify([sharedCommand, Math.min(timeoutMs, entry.harness.timeout_ms ?? timeoutMs), entry.harness.independent === true]);
    if (key && shared.has(key)) shared.get(key).entries.push(entry);
    else {
      const group = { entries: [entry], harness: entry.harness };
      groups.push(group);
      if (key) shared.set(key, group);
    }
  }
  // Only explicit independent harnesses share a batch; every other command is
  // a serial barrier. A caller cannot parallelize unknown side effects.
  const executable = groups;
  for (let index = 0; index < executable.length;) {
    const batch = [executable[index++]];
    if (batch[0].harness.independent === true) {
      while (batch.length < jobs && executable[index]?.harness.independent === true) batch.push(executable[index++]);
    }
    results.push(...(await Promise.all(batch.map(group => run(group, batch.length)))).flat());
    options.assertSubject?.();
    if (results.some(result => result.interrupted)) break;
  }

  const evidence = {
    schema_version: 2,
    revision,
    tree_state,
    finished_revision: gitHead(root),
    finished_tree_state: treeState(root),
    sources,
    sources_unchanged: snapshotCurrent(root, sources),
    environment: { node: process.version, platform: process.platform, arch: process.arch },
    execution: { timeout_ms: timeoutMs, retries, jobs, plan_id: options.planId ?? null, ...(observing ? { observed_inputs: true } : {}) },
    methods,
    selection_id: selection?.selection_id ?? null,
    selection_complete: selection?.complete ?? true,
    selection: selection ? { inputs: selection.inputs, features: selection.features, requirement_ids: selection.requirement_ids, contract_ids: selection.contract_ids, check_ids: selection.check_ids, methods: selection.methods, specs: selection.specs, unmapped_paths: selection.unmapped_paths, omissions: selection.omissions } : null,
    selected_contracts: selected.filter(entry => registerKind(entry) === 'contract').map(entry => entry.id),
    selected_checks: selected.filter(entry => registerKind(entry) === 'check').map(entry => entry.id),
    checked_at: new Date().toISOString(),
    ci,
    ci_source,
    ci_run,
    results,
  };
  return storeEvidence(root, evidence);
}

export async function contractsStatus(root, { evidence: suppliedEvidence, now = Date.now() } = {}) {
  const { contracts, error } = await loadRegister(root);
  if (error) throw new Error(error);

  const evidence = suppliedEvidence ?? readEvidence(root);
  const head = gitHead(root);
  const tree = treeState(root);
  // The ladder reserves this level for CI, "never the producing agent". A bare
  // CI=1 is a claim the producing agent can make about itself, so it is not
  // enough: the level needs a run a later reader can go and check. Without one
  // the evidence is honest and simply stays a rung lower.
  const baseMoved = Boolean(head && evidence?.revision && evidence.revision !== head);
  const ciMismatch = Boolean(evidence?.ci_run?.sha && (evidence.ci_run.sha !== evidence.revision || baseMoved));
  const passedLevel = evidence?.ci && evidence?.ci_run?.run_id && !ciMismatch ? 'reproduced_in_ci' : 'checked_locally';
  const resultsById = new Map((evidence?.results ?? []).map((item) => [item.id, item]));

  // Evidence describes the present only when the subject is still identifiable
  // and unchanged: the same commit, nothing uncommitted then, nothing now.
  // Without a resolvable HEAD there is no subject at all, so nothing rises
  // above declared.
  const cleanRun = !evidence?.untrusted_import && Boolean(head) && evidence?.tree_state === 'clean' && tree === 'clean' &&
    (evidence?.schema_version !== 2 || (/^[a-f0-9]{40}$/.test(evidence.revision ?? '') && validSnapshot(evidence.sources) && evidence.finished_revision === evidence.revision && evidence.finished_tree_state === 'clean' && evidence.sources_unchanged === true));
  const inputTree = baseMoved ? trackedInputs(root) : null, inputIndex = loadSpecs(root);
  // Reuse only the list of specification paths for this status read. Each
  // entry still resolves and hashes its own sources and validates its proof.
  const requiredSelection = evidence?.selection ?? {
    specs: inputIndex.features.filter(feature => feature.spec).map(feature => ({ path: feature.spec })),
  };
  const describesNow = cleanRun && evidence.revision === head && snapshotCurrent(root, evidence?.sources);

  const by_kind = { command: 0, unguarded: 0 };
  const rows = contracts.map((entry) => {
    const kind = HARNESS_KINDS.includes(entry?.harness?.kind) ? entry.harness.kind : 'command';
    by_kind[kind] = (by_kind[kind] ?? 0) + 1;
    const record = kind === 'command' ? resultsById.get(entry?.id) ?? null : null;
    const last_result = record?.result ?? null;

    const requiredSources = record?.input_sources ? entrySources(root, entry, inputIndex, contracts) : sourceSnapshot(root, [entry], requiredSelection);
    const recordedSources = record?.input_sources ?? evidence?.sources;
    const sourceCoverage = evidence?.schema_version !== 2 || (
      validSnapshot(requiredSources) &&
      (!record?.input_sources || (validSnapshot(record.input_sources) &&
        record.input_sources.files.every(source => evidence.sources?.files?.some(actual => actual.file === source.file && actual.hash === source.hash && actual.mode === source.mode)))) &&
      snapshotCurrent(root, recordedSources) &&
      requiredSources.files.every(source => recordedSources?.files?.some(actual => actual.file === source.file && actual.hash === source.hash)));
    const reusable = Boolean(baseMoved && cleanRun && evidence.schema_version === 2 && entry.cadence !== 'release' &&
      record?.inputs?.schema_version === 1 && /^[a-f0-9]{64}$/.test(record.inputs.digest ?? '') &&
      evidence.environment?.node === process.version && evidence.environment?.platform === process.platform && evidence.environment?.arch === process.arch &&
      record.inputs.digest === executionInputs(root, entry, inputTree, inputIndex)?.digest);
    const describesEntry = describesNow || reusable;
    const commandMatches = matchesHarness(entry?.harness, record);
    const checkedAt = record?.checked_at ?? evidence?.checked_at;
    const current = Boolean(record && describesEntry && sourceCoverage && commandMatches && !expired(checkedAt, entry?.cadence, now));
    let level = 'declared';
    if (record && last_result === 'passed' && head) {
      if (!describesEntry || !sourceCoverage) level = 'stale';
      else if (!commandMatches) level = 'stale';
      else if (expired(checkedAt, entry?.cadence, now)) level = 'stale';
      else level = passedLevel;
    }
    const state = kind === 'unguarded' ? 'unguarded' : !record ? 'missing' : !current ? 'stale' : ['failed', 'passed'].includes(last_result) ? last_result : 'unknown';
    return { id: entry?.id, kind, ...(registerKind(entry) === 'check' ? { register_kind: 'check' } : {}), cadence: entry?.cadence, level, last_result, state, current,
      ...(current ? { valid_until: evidenceDeadline(checkedAt, entry?.cadence) } : {}),
      ...(current && reusable ? { reused: true, evidence_revision: evidence.revision, reuse_note: 'base moved, declared inputs unchanged' } : {}),
      ...(record?.turbo ? { turbo_replayed: record.turbo.attributed ? record.turbo.replayed : null } : {}) };
  });
  const stale = rows.some((row) => row.level === 'stale');

  const aggregate =
    rows.length === 0
      ? 'declared'
      : LADDER[Math.min(...rows.map((row) => levelIndex(row.level)))];

  return { total: rows.length, by_kind, evidence, stale, contracts: rows, aggregate, ci_subject_mismatch: ciMismatch,
    reused: rows.some(row => row.reused), ...(rows.some(row => row.reused) ? { reuse_note: 'base moved, declared inputs unchanged; original execution retained' } : {}) };
}

export function levelIndex(level) {
  if (level === 'stale') return 0;
  return Math.max(0, LADDER.indexOf(level));
}

export function evidenceDeadline(checkedAt, cadence) {
  const days = CADENCE_WINDOW_DAYS[cadence];
  return days ? Date.parse(checkedAt ?? '') + days * 24 * 60 * 60 * 1000 : null;
}

export function expired(checkedAt, cadence, now = Date.now()) {
  const deadline = evidenceDeadline(checkedAt, cadence);
  return deadline !== null && !(deadline > now);
}

function readEvidence(root) {
  try {
    const file = confinedPath(root, EVIDENCE_FILE);
    if (!existsSync(file)) return null;
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function nonEmptyString(value) {
  return typeof value === 'string' && value.trim().length > 0;
}
