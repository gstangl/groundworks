// Argument parsing and command routing. Every command resolves the project
// root, calls one library function and renders the result. Exit codes:
// 0 success, 1 findings or failure, 2 usage error.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { PACKAGE_DIR, PACKAGE_NAMES, resolveRoot, gitHead, statusFile } from './paths.mjs';
import { render, exitCode } from './report.mjs';
import { expandedUsage, dispatchExpanded, catalog, commandHelp, completion } from './command-catalog.mjs';

const USAGE = `groundworks <command> [dir] [options]

  nudge setup [all|claude-code|codex] | nudge <command>
      Set up or use the shared browser and agent bridge.
  init [dir] [--name <project>] [--runtimes claude-code,codex]
      Write the kit into a project that has no AGENTS.md yet.
  adopt [dir] [--write] [--name <project>] [--runtimes ...] [--json]
      Report onboarding signals; with --write create only what is missing.
      init/adopt with an explicit dir target it exactly, never its parent.
  check [dir] [--refs] [--json]
      Verify the contract register, the entry budget, the documents and the
      generated skills.
  status [dir] [--run] [--selection <id|file>] [--feature <id>] [--json] [--brief] [--no-update-check]
      Report contracts, checks, evidence, receipts and entry cost; --run executes the
      command harnesses first and records the evidence. --brief omits budget
      history, receipt lines and harness output. Without --brief, --json is
      the full object. Locally checks for releases at most daily; never
      installs an update or changes project files.
  update [dir] [--channel stable|beta|--to <version>] [--package <archive>]
      [--write|--preview] [--no-input] [--json]
      Discover, confirm, install and verify a project-local update. --write
      accepts without prompting; --json/--no-input without --write only preview.
      GROUNDWORKS_NO_UPDATE_CHECK=1 disables discovery, not explicit --to.
  update [dir] --plan [--merge-from <previous archive>] [--output <new local file>] [--json]
  update [dir] --apply <local plan> | --rollback <journal ID> [--json]
      Reconcile installed package files locally, with hashes and recovery.
      Project rules and custom files remain protected. No package installation.
  spec list [dir] | spec validate [dir] [--json]
  spec show <id> [dir] [--json]
  spec new <id> [dir] [--title <text>] [--file <path|glob>] [--depends-on <id>]
      [--contract <id>] [--check <id>] [--method <id>] [--write] [--json]
      Preview a draft specification and mapping; --write saves missing files.
      Edit Markdown directly; validate references after changing it.
  context [dir] [--feature <id>] [--changed-from <ref>] [--file <path>]
      [--later <path>] [--effect <trial|reversible|business|critical|unknown>]
      [--resume <ticket-id>] [--max-bytes <count>] [--write] [--json]
      Compare optional refinements. --write stores the combined selection.
  gate <target> [dir] [--evidence <local run JSON>] [--write] [--json]
      Evaluate declared conditions; unknown or blocked exits 1. No release.
  method list|validate [dir] [--json]
  method show <id> [dir] [--json]
      Inspect project-owned executable methods and their exact source bindings.
      Does not execute methods or claim engineering acceptance.
  ticket new <id> [dir] --title <text> [--type change|bug|investigation]
      [--feature <id>] [--language en|de] [--write] [--json]
  ticket show|check <id> [dir] [--json]
  ticket publish|update|readback|finish <id> [dir] [--repo owner/name]
      [--completion <local JSON>] [--json]
      GitHub operations are explicit; finish requires criterion evidence.
  skills generate [dir] | skills check [dir] [--json] | skills list [dir] [--json]
      Render the runtime skill adapters from groundworks/skills.json, report
      drift, or list each skill with its source and per-runtime state.
  skills migrate [dir] [--include-new] [--write] [--json]
      Preview known renames; optionally select missing package skills.
      --write applies the plan if conflict-free and keeps recoverable originals.
  sandbox new [dir] --name <slug> --title <title> --question <question> [--from variants.json]
  sandbox round [dir] --name <slug> --question <question> [--from variants.json] [--nudge <id>] [--preview]
  sandbox ready|building [dir] --name <slug> [--round <number>]
  sandbox serve [dir] [--port 4179]
  sandbox mcp
  sandbox connect [--remove] [--json]
      Keep experiments as preserved rounds; open the local Sandbox launchscreen.
  budget freeze [dir] [--reason <text>]
      Freeze the entry sizes; growth needs --reason. Snapshot growth is
      advisory; the 32 KiB instruction chain remains the hard check.
  verify <sha> [dir] [--remove]
      Create a detached review worktree for one commit and print the brief.
  receipt [dir] [--project <dir>] --sha <sha> --verdict pass|fail|inconclusive
          --independence <rank> --accepted-on-proof yes|no [--note <text>]
          [--beyond-ci yes|no] [--criteria <text>] [--finding <text>]
          [--context fresh|inherited]
      Record one verification receipt; --project names the project it belongs
      to, so a review worktree can record into the project it reviews.
      --accepted-on-proof rates evidence readiness, not human acceptance.
      --context inherited cannot be combined with separate_session or higher.
  help | --version
` + expandedUsage();

// A flag is either a switch that never takes a value or a flag that always
// takes one. Without the split, `--write /tmp/target` reads the directory as
// the flag's value and writes somewhere else entirely.
const BOOLEAN_FLAGS = new Set(['write', 'run', 'json', 'brief', 'remove', 'force', 'help', 'version', 'include-new', 'no-update-check', 'refs', 'plan', 'preview', 'no-preview', 'no-install', 'no-input', 'execute', 'remote', 'stop', 'services', 'detach', 'after-merge', 'affected', 'shadow', 'retry', 'offline']);
const VALUE_FLAGS = new Set([
  'name',
  'title',
  'question',
  'nudge',
  'from',
  'port',
  'runtimes',
  'reason',
  'sha',
  'verdict',
  'independence',
  'accepted-on-proof',
  'note',
  'project',
  'channel',
  'beyond-ci',
  'criteria',
  'context',
  'finding',
  'feature', 'changed-from', 'file', 'later', 'effect', 'resume', 'max-bytes', 'selection',
  'depends-on', 'contract', 'type', 'language', 'repo', 'completion', 'evidence',
  'output', 'apply', 'rollback', 'merge-from',
  'check', 'method',
  'release', 'sha256', 'ref', 'out', 'dir', 'archive',
  'repair', 'to', 'package', 'target', 'plan-file', 'timeout-ms', 'retries', 'jobs', 'results', 'id', 'tag', 'artifact', 'kind', 'decision', 'consequence', 'review-trigger',
  'candidate', 'by',
  'touching', 'filter', 'source', 'draft', 'expect-hash', 'script', 'task', 'base', 'checkout', 'owner', 'app', 'browser', 'tab', 'url', 'proof-file', 'body-file', 'validation',
]);
const REPEAT_FLAGS = new Set(['touching', 'filter', 'finding', 'feature', 'file', 'later', 'effect', 'depends-on', 'contract', 'check', 'method', 'app', 'validation']);

// How many arguments each command takes after its own name.
const POSITIONAL_LIMIT = {
  init: 1,
  adopt: 1,
  check: 1,
  status: 1,
  update: 1,
  receipt: 1,
  skills: 2,
  sandbox: 2,
  budget: 2,
  verify: 2,
  spec: 3,
  context: 1,
  ticket: 3,
  gate: 2,
  method: 3,
};

export function parseArgs(argv) {
  const positional = [];
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith('--')) {
      positional.push(arg);
      continue;
    }
    const eq = arg.indexOf('=');
    const key = eq > -1 ? arg.slice(2, eq) : arg.slice(2);
    const inline = eq > -1 ? arg.slice(eq + 1) : null;

    if (BOOLEAN_FLAGS.has(key)) {
      if (inline === null) {
        flags[key] = true;
      } else if (inline === 'true' || inline === 'false') {
        flags[key] = inline === 'true';
      } else {
        return { positional, flags, error: `--${key} takes true or false, not "${inline}"` };
      }
      continue;
    }

    if (VALUE_FLAGS.has(key)) {
      let value = inline;
      if (value === null) {
        const next = argv[i + 1];
        if (next === undefined || next.startsWith('--')) {
          return { positional, flags, error: `--${key} needs a value` };
        }
        value = next;
        i += 1;
      }
      if (REPEAT_FLAGS.has(key)) {
        if (!Array.isArray(flags[key])) flags[key] = [];
        flags[key].push(value);
      } else {
        flags[key] = value;
      }
      continue;
    }

    return { positional, flags, error: `unknown option "--${key}"` };
  }
  if (positional[0] !== 'context' && (flags.effect || flags.later)) {
    return { positional, flags, error: '--effect and --later apply only to context' };
  }
  return { positional, flags, error: null };
}

function version() {
  return JSON.parse(readFileSync(join(PACKAGE_DIR, 'package.json'), 'utf8')).version;
}

function runtimesFrom(flags) {
  if (typeof flags.runtimes !== 'string') return undefined;
  return flags.runtimes.split(',').map((item) => item.trim()).filter(Boolean);
}

function formatBytes(value) {
  return value === undefined || value === null ? '-' : `${value.toLocaleString('en-US')} B`;
}

function percent(share) {
  return share === null || share === undefined ? '-' : `${Math.round(share * 100)}%`;
}

async function commandCheck(root, flags) {
  const [{ loadRegister }, { checkSpecs }, { checkGates }] = await Promise.all([import('./contracts.mjs'), import('./specs.mjs'), import('./gates.mjs')]);
  const register = await loadRegister(root);
  const referenceFindings = [...checkSpecs(root, register.contracts ?? []), ...await checkGates(root)];
  const { confinedPath } = await import('./references.mjs');
  const { checkTicket } = await import('./tickets.mjs');
  try {
    const tickets = confinedPath(root, 'docs/tickets', { allowDirectory: true });
    if (existsSync(tickets)) for (const name of readdirSync(tickets).filter(file => file.endsWith('.md')).sort()) referenceFindings.push(...checkTicket(root, `docs/tickets/${name}`).findings);
  } catch (error) { referenceFindings.push({ level: 'fail', area: 'tickets', message: error.message }); }
  const [{ checkKit }, { checkContracts }, { checkBudget }, { checkDocs }, { checkSkills }, { checkLadder }, { checkInstallCi }] = await Promise.all([
    import('./kit.mjs'),
    import('./contracts.mjs'),
    import('./budget.mjs'),
    import('./docs.mjs'),
    import('./skills.mjs'),
    import('./ladder.mjs'),
    import('./install-ci.mjs'),
  ]);
  // The kit first: a missing document is why the checks below find nothing.
  const findings = [
    ...(await checkContracts(root)),
    ...referenceFindings,
    ...(flags.refs ? [] : [...checkKit(root), ...checkBudget(root), ...checkDocs(root), ...checkSkills(root), ...checkLadder(root), ...checkInstallCi(root)]),
  ];
  console.log(render(findings, { json: Boolean(flags.json), title: `groundworks check: ${root}` }));
  return exitCode(findings);
}

async function commandMethod(root, sub, id, flags) {
  if (!['list', 'show', 'validate'].includes(sub) || (sub === 'show' && !id) || Object.keys(flags).some(key => key !== 'json')) {
    const message = 'method needs list, validate, or show <id>; only --json is supported';
    if (flags.json) console.log(JSON.stringify({ schema_version: 1, error: message }));
    else console.error(message);
    return 2;
  }
  try {
    const { listMethods, showMethod, checkMethods } = await import('./methods.mjs');
    const { loadRegister } = await import('./contracts.mjs');
    const register = await loadRegister(root);
    if (register.error) throw new Error(register.error);
    const result = sub === 'show' ? showMethod(root, id) : listMethods(root);
    result.findings = checkMethods(root, register.contracts);
    if (flags.json) console.log(JSON.stringify(result, null, 2));
    else {
      if (sub === 'show') console.log(result.method.definition_content);
      else for (const method of result.methods) console.log(`${method.id} ${method.version} ${method.hash ?? 'invalid'} (${method.verification})`);
      console.log(render(result.findings, { title: 'Method bindings; execution is a separate check' }));
    }
    return exitCode(result.findings);
  } catch (error) {
    if (flags.json) console.log(JSON.stringify({ schema_version: 1, error: error.message }));
    else console.error(`groundworks method: ${error.message}`);
    return 1;
  }
}

async function commandStatus(root, flags) {
  const [{ runContracts, contractsStatus }, { receiptsSummary }, { measure, readBudget }] =
    await Promise.all([import('./contracts.mjs'), import('./verify.mjs'), import('./budget.mjs')]);
  let contracts;
  let run = null;
  let selection = null;
  try {
    if (flags.feature && flags.selection) throw new Error('choose --feature or --selection');
    if (flags.feature) selection = await (await import('./workflow-cli.mjs')).contextResult(root, flags);
    if (flags.selection) {
      const { loadRegister } = await import('./contracts.mjs');
      const { resolveSelection } = await import('./evidence.mjs');
      const loaded = await loadRegister(root);
      if (loaded.error) throw new Error(loaded.error);
      selection = resolveSelection(root, flags.selection, loaded.contracts);
    }
    if (selection?.findings.some(item => item.level === 'fail')) throw new Error(selection.findings.filter(item => item.level === 'fail').map(item => item.message).join('; '));
    if (flags.run) run = await runContracts(root, { selection });
    contracts = await contractsStatus(root);
  } catch (error) {
    if (flags.json) console.log(JSON.stringify({ schema_version: 1, error: error.message }));
    else console.error(`groundworks status: ${error.message}`);
    return 1;
  }
  // A run that failed is an outcome, not a level: the table below keeps them
  // apart, and the exit code follows the run.
  const failures = flags.run ? failedResults(run) : [];
  const code = failures.length > 0 ? 1 : 0;
  const receipts = receiptsSummary(root);
  const measured = measure(root);
  const budget = readBudget(root);
  const head = gitHead(root);
  const result = { root, head, contracts, receipts, entry: { measured, budget } };
  if (head) {
    try {
      const { worktreePressure } = await import('./task-environment.mjs');
      const worktrees = worktreePressure(root);
      if (worktrees?.warning) result.worktrees = worktrees;
    } catch { /* Worktree inventory is advisory and does not change check evidence. */ }
  }
  if (selection) result.context = selection;
  const { checkUpdates, updateText, installedByHomebrew, cliUpdateText } = await import('./updates.mjs');
  result.updates = await checkUpdates(projectVersion(root), { disabled: Boolean(flags['no-update-check']) });
  // Homebrew owns the command itself; the project's pinned version is separate.
  if (installedByHomebrew()) result.cli_updates = await checkUpdates(version(), { disabled: Boolean(flags['no-update-check']) });
  if (flags.run) result.run = run;
  if (flags.json) {
    console.log(JSON.stringify(flags.brief ? briefStatus(result) : result, null, 2));
    return code;
  }
  const lines = [`groundworks status: ${root}${head ? ` (HEAD ${head.slice(0, 7)})` : ''}`];
  if (result.worktrees) lines.push(result.worktrees.warning);
  if (selection) lines.push(`Context: ${selection.features.join(', ') || '(none)'}; ${selection.complete ? 'complete' : 'incomplete'}; checks ${[...selection.contract_ids, ...(selection.check_ids ?? [])].join(', ')}`);
  const evidence = contracts.evidence;
  lines.push(
    `Contracts and checks: ${contracts.total} total, ${contracts.by_kind.command} command, ${contracts.by_kind.unguarded} unguarded` +
      (evidence
        ? `; evidence from ${evidence.revision ? evidence.revision.slice(0, 7) : 'unknown'} at ${evidence.checked_at}${contracts.stale ? ' (stale)' : ''}`
        : '; no evidence yet (run status --run)'),
  );
  if (contracts.reused) lines.push('  Reused evidence: ' + contracts.reuse_note);
  // Name the run the CI evidence rests on, and say which attempt it was. A
  // level a reader cannot trace back is a level they have to take on trust,
  // and a pass on the third attempt is not the evidence a first-attempt pass is.
  const ciRun = evidence?.ci_run;
  if (ciRun?.run_id) {
    lines.push(
      `  CI run: ${ciRun.provider} ${ciRun.repository ? `${ciRun.repository} ` : ''}#${ciRun.run_id}` +
        `${ciRun.attempt > 1 ? `, attempt ${ciRun.attempt}` : ''}`,
    );
  } else if (evidence?.ci) {
    lines.push(
      `  CI claimed via ${evidence.ci_source}, but no run identity was published — ` +
        'evidence stays at checked_locally',
    );
  }
  if (!flags.brief && contracts.contracts.length > 0) {
    lines.push(`  ${'id'.padEnd(40)} ${'kind'.padEnd(10)} ${'cadence'.padEnd(10)} ${'level'.padEnd(16)} outcome`);
  }
  if (!flags.brief) {
    for (const item of contracts.contracts) {
      lines.push(
        `  ${String(item.id).padEnd(40)} ${String(item.kind).padEnd(10)} ${String(item.cadence).padEnd(10)} ` +
          `${levelOf(contracts, item).padEnd(16)} ${outcomeOf(contracts, item)}`,
      );
    }
  }
  lines.push(`Aggregate: ${contracts.aggregate}`);
  if (flags.brief) {
    const failedIds = contracts.contracts
      .filter((item) => outcomeOf(contracts, item) === 'failed')
      .map((item) => item.id);
    if (failedIds.length > 0 && failures.length === 0) lines.push(`Failed checks: ${failedIds.join(', ')}`);
  }
  if (receipts.count === 0) {
    lines.push('Receipts: none yet (record one with groundworks receipt)');
  } else {
    lines.push(
      `Receipts: ${receipts.count}, fail share ${percent(receipts.fail_share)}, reviewer-rated evidence readiness ${percent(receipts.accepted_on_proof_share)} (not human acceptance)`,
    );
    if (receipts.beyond_ci_count > 0) {
      lines.push(`  independent receipts that found something CI missed: ${receipts.beyond_ci_count}`);
    }
    if (!flags.brief) {
      for (const item of receipts.last) {
        lines.push(`  ${item.date} ${item.sha.slice(0, 7)} ${item.verdict} ${item.independence} evidence-ready:${item.accepted_on_proof}`);
      }
    }
  }
  const entry = Object.entries(measured.files)
    .map(([file, bytes]) => `${file} ${formatBytes(bytes)} (frozen ${formatBytes(budget?.files?.[file])})`)
    .join(', ');
  lines.push(
    `Entry cost: ${entry}; skill descriptions ${formatBytes(measured.skills_descriptions)} (frozen ${formatBytes(budget?.skills_descriptions)})`,
  );
  const chain = measured.chain;
  if (chain) {
    const imports = Object.keys(measured.imports ?? {}).length;
    lines.push(
      `Instruction chain: ${formatBytes(chain.bytes)} at its deepest (${chain.path === '.' ? 'the root files' : chain.path}), ` +
        `${imports} import${imports === 1 ? '' : 's'}; the 32 KiB Codex default is ${formatBytes(32768)}`,
    );
  }
  if (failures.length > 0) {
    lines.push('', `Failed harnesses: ${failures.length} of ${contracts.by_kind.command} run`);
    for (const item of failures) {
      lines.push(`  ${item.id}: exit ${item.exit_code ?? 'unknown'}${item.error ? ` (${item.error})` : ''}`);
      for (const line of outputTail(item)) lines.push(`    ${line}`);
    }
  }
  if (!['skipped', 'current', 'no-release', 'unknown-version'].includes(result.updates.state)) {
    lines.push(`Updates: ${updateText(result.updates)}`);
  }
  if (result.cli_updates?.state === 'available') lines.push(`Command: ${cliUpdateText(result.cli_updates)}`);
  console.log(lines.join('\n'));
  return code;
}

// Optional projection. Default --json stays the full object, including budget
// history, so existing consumers keep their fields.
function briefStatus(result) {
  const copy = structuredClone(result);
  copy.brief = true;
  if (copy.entry?.budget && typeof copy.entry.budget === 'object') delete copy.entry.budget.history;
  if (Array.isArray(copy.contracts?.contracts)) {
    copy.contracts.contracts = copy.contracts.contracts.map((item) => {
      const next = { ...item };
      delete next.requirement;
      delete next.statement;
      delete next.prose;
      return next;
    });
  }
  const stripTails = (list) => list.map((item) => {
    const next = { ...item };
    delete next.stdout_tail;
    delete next.stderr_tail;
    return next;
  });
  if (Array.isArray(copy.contracts?.evidence?.results)) {
    copy.contracts.evidence.results = stripTails(copy.contracts.evidence.results);
  }
  if (Array.isArray(copy.run?.results)) copy.run.results = stripTails(copy.run.results);
  if (copy.receipts && typeof copy.receipts === 'object') {
    copy.receipts = {
      count: copy.receipts.count,
      fail_share: copy.receipts.fail_share,
      accepted_on_proof_share: copy.receipts.accepted_on_proof_share,
      beyond_ci_count: copy.receipts.beyond_ci_count,
    };
  }
  return copy;
}

function projectVersion(root) {
  if (root === PACKAGE_DIR) return version();
  try {
    // Use the target's resolver, including hoisted installs and manager hooks;
    // read metadata only, never execute the dependency's code.
    const require = createRequire(join(root, 'package.json'));
    for (const name of PACKAGE_NAMES) {
      let manifest;
      try { manifest = require.resolve(`${name}/package.json`); } catch { continue; }
      const installed = JSON.parse(readFileSync(manifest, 'utf8'));
      if (PACKAGE_NAMES.includes(installed.name) && typeof installed.version === 'string') return installed.version;
    }
    return null;
  } catch { return null; }
}

function lockfileChangeText(changes = []) {
  if (!changes.length) return '';
  const rows = changes.map(({ file, entries, reason }) => {
    const details = reason ?? entries.map(({ path, change }) => `${path} (${change})`).join(', ');
    return `- ${file}: ${details}`;
  });
  return `\nReview npm lockfile changes outside the direct Groundworks dependency:\n${rows.join('\n')}`;
}

async function commandUpdate(root, flags) {
  const local = flags.plan || flags.apply || flags.rollback || flags.output || flags['merge-from'];
  const usageError = message => {
    if (flags.json) console.log(JSON.stringify({ schema_version: 1, error: { code: 'usage.invalid', message } }));
    else console.error(`groundworks update: ${message}`);
    return 2;
  };
  if (local) {
    if (Object.keys(flags).some(key => !['plan', 'apply', 'rollback', 'output', 'json', 'merge-from'].includes(key))) return usageError('Local --plan/--apply/--rollback cannot be combined with package update options.');
    if (flags['merge-from'] && !flags.plan) return usageError('--merge-from requires a local --plan.');
    return (await import('./workflow-cli.mjs')).commandReconcile(root, flags);
  }
  if (flags.preview && flags.write) return usageError('--preview cannot be combined with --write.');
  if (flags.package && !flags.to) return usageError('--package requires --to <exact-version>.');
  if (flags.channel && flags.to) return usageError('Choose either --channel or an exact --to version.');
  const { exactPackageVersion } = await import('./operations-upgrade.mjs');
  if (flags.to && !exactPackageVersion(flags.to)) return usageError('--to requires an exact version, not a tag or range.');
  const { checkUpdates, updateText } = await import('./updates.mjs');
  const current = projectVersion(root);
  const discovery = flags.to
    ? { schema_version: 1, state: 'selected', current_version: current, target: { version: flags.to }, message: `Selected Groundworks ${flags.to}. No update installed.` }
    : await checkUpdates(current, { channel: flags.channel, refresh: true });
  const target = discovery.target?.version;
  const eligible = target && ['selected', 'available', 'current'].includes(discovery.state);
  const preview = { ...discovery, schema_version: 1, status: 'preview', installed: false,
    ...(eligible ? { next_command: ['groundworks', 'update', root, '--to', target, ...(flags.package ? ['--package', flags.package] : []), '--write'] } : {}) };
  // The preview names the same customizations --write would refuse on. It
  // reads only local files and a supplied archive; nothing is downloaded.
  let customizationText = '';
  if (eligible && !flags.write && target !== current) {
    try {
      const { planUpgrade } = await import('./operations-upgrade.mjs');
      const { conflictMessage } = await import('./update-workflow.mjs');
      const plan = planUpgrade(root, { version: target, ...(flags.package ? { tarball: flags.package } : {}) });
      const pending = plan.customizations.filter(row => row.blocking === null);
      Object.assign(preview, { customizations: plan.customizations, conflicts: plan.existing_conflicts, blocked: plan.existing_conflicts.length > 0 ? true : pending.length ? null : false });
      if (plan.existing_conflicts.length) customizationText += `\n${conflictMessage(target, plan.existing_conflicts, { preserved: plan.customizations.filter(row => row.blocking === false) })}\nThe command below refuses until these files are reconciled.`;
      else if (plan.customizations.some(row => row.blocking === false)) customizationText += `\nCustomized files ${target} leaves unchanged keep the project text: ${plan.customizations.filter(row => row.blocking === false).map(row => row.file).join(', ')}.`;
      if (pending.length) customizationText += `\nCustomized managed files: ${pending.map(row => row.file).join(', ')}. Whether ${target} changes them is decided when --write inspects the obtained archive, before installing; add --package <archive> to decide in this preview.`;
    } catch (error) { preview.conflict_check = { status: 'unavailable', reason: error.message }; }
  }
  let accepted = Boolean(flags.write);
  if (!accepted && !flags.preview && !flags.json && !flags['no-input'] && process.stdin.isTTY && process.stdout.isTTY && eligible) {
    console.log(flags.to ? discovery.message : updateText(discovery));
    const { createInterface } = await import('node:readline/promises');
    const prompt = createInterface({ input: process.stdin, output: process.stdout });
    try { accepted = /^(y|yes)$/i.test((await prompt.question(`Install and verify Groundworks ${target} in ${root}? [y/N] `)).trim()); }
    finally { prompt.close(); }
  }
  if (!accepted || !eligible) {
    const quote = value => /^[A-Za-z0-9_./-]+$/.test(value) ? value : `'${value.replaceAll("'", "'\"'\"'")}'`;
    const continuation = preview.next_command?.map(quote).join(' ');
    console.log(flags.json ? JSON.stringify(preview, null, 2) : `${flags.to ? discovery.message : updateText(discovery, { detailed: true })}${customizationText}${eligible ? `\nTo install and verify, run:\n${continuation}` : ''}`);
    return ['unavailable', 'unknown-version'].includes(discovery.state) || accepted && !eligible ? 1 : 0;
  }
  try {
    // Load the orchestration and its static dependencies before npm can replace this package.
    const { performUpdate } = await import('./update-workflow.mjs');
    const result = await performUpdate(root, { version: target, tarball: flags.package });
    const already = result.verification_summary?.preexisting_failures ?? [];
    console.log(flags.json ? JSON.stringify(result, null, 2) : `Groundworks ${result.package.version}: ${result.status}.\n${already.length ? `Package and managed files installed; verification found no new failures. Already failing before the update: ${already.map(row => `${row.command} (${row.count})`).join(', ')}.` : 'Package, managed files and installation checks verified.'}${result.customizations?.some(row => row.blocking === false) ? `\nCustomized files kept unchanged: ${result.customizations.filter(row => row.blocking === false).map(row => row.file).join(', ')}.` : ''}${lockfileChangeText(result.unrelated_lockfile_changes)}\nVerification record: ${result.verification_file}${result.reinstall_artifact ? `\nKeep this archive with the project manifest and lockfile: ${result.reinstall_artifact}` : ''}${result.journal ? `\nRecovery journal: ${result.journal}` : ''}`);
    return 0;
  } catch (error) {
    const result = { schema_version: 1, status: 'incomplete', ...error.update, error: { code: 'update.incomplete', message: error.message }, ...(error.journal ? { journal: error.journal } : {}) };
    console.log(flags.json ? JSON.stringify(result, null, 2) : `Groundworks update incomplete: ${error.message}${lockfileChangeText(result.unrelated_lockfile_changes)}${result.recovery ? `\n${result.recovery}` : ''}${result.journal ? `\nRecovery journal: ${result.journal}` : ''}${result.verification_file ? `\nVerification record: ${result.verification_file}` : ''}`);
    return 1;
  }
}

function failedResults(run) {
  const results = Array.isArray(run?.results) ? run.results : [];
  return results.filter((item) => item && (item.result === 'failed' || item.error));
}

// stderr carries the reason when there is one; stdout is the fallback for a
// harness that reports on stdout only.
function outputTail(item) {
  const stderr = typeof item.stderr_tail === 'string' ? item.stderr_tail.trim() : '';
  const stdout = typeof item.stdout_tail === 'string' ? item.stdout_tail.trim() : '';
  const text = stderr || stdout;
  return text === '' ? [] : text.split('\n');
}

// Evidence that no longer describes HEAD is marked in the row, not only in the
// evidence line, so the table and the aggregate read the same.
function levelOf(contracts, item) {
  const level = item.level ?? 'declared';
  if (level === 'declared' && contracts.stale && item.kind === 'command' && item.last_result) return 'stale';
  return String(level);
}

function outcomeOf(contracts, item) {
  const fromStatus = item.last_result;
  if (fromStatus === 'passed' || fromStatus === 'failed') return fromStatus;
  if (fromStatus === undefined) {
    const recorded = (contracts.evidence?.results ?? []).find((entry) => entry?.id === item.id)?.result;
    if (recorded === 'passed' || recorded === 'failed') return recorded;
  }
  return '-';
}

async function commandInit(root, flags) {
  const { init } = await import('./kit.mjs');
  try {
    const result = await init(root, {
      name: typeof flags.name === 'string' ? flags.name : undefined,
      runtimes: runtimesFrom(flags),
    });
    console.log(`groundworks init: ${root}`);
    for (const file of result.written) console.log(`  wrote ${file}`);
    for (const file of result.skills) console.log(`  wrote ${file}`);
    console.log(`  froze context budget (${Object.keys(result.budget.files).length} files)`);
    console.log(`Next: use AGENTS.md and ${statusFile(root)} to identify the stack, preview command, shared UI home and proof commands, then agree on one small task. The kit alone is not a runnable app; see the package README for preview installation.`);
    return 0;
  } catch (error) {
    console.error(`groundworks init: ${error.message}`);
    return 1;
  }
}

async function commandAdopt(root, flags) {
  const { adopt, renderInventory } = await import('./kit.mjs');
  let result;
  try {
    result = await adopt(root, {
    write: Boolean(flags.write),
    name: typeof flags.name === 'string' ? flags.name : undefined,
    runtimes: runtimesFrom(flags),
    });
  } catch (error) {
    if (flags.json) console.log(JSON.stringify({ error: error.message }));
    else console.error(`groundworks adopt: ${error.message}`);
    return 1;
  }
  if (flags.json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log(`groundworks adopt: ${root}${flags.write ? '' : ' (report only; add --write to create missing files)'}`);
    console.log(renderInventory(result));
  }
  return 0;
}

async function commandSkills(root, sub, flags) {
  if (sub === 'migrate') {
    try {
      const { migrateSkills } = await import('./skills-migration.mjs');
      const result = migrateSkills(root, { write: Boolean(flags.write), includeNew: Boolean(flags['include-new']) });
      if (flags.json) console.log(JSON.stringify(result, null, 2));
      else {
        console.log(`groundworks skills migrate: ${root}${flags.write ? '' : ' (preview only)'}`);
        for (const item of result.renames) console.log(`  rename ${item.from} -> ${item.to}`);
        for (const name of result.available) console.log(`  ${flags['include-new'] ? 'add' : 'available with --include-new'} ${name}`);
        for (const conflict of result.conflicts) console.log(`  CONFLICT ${conflict}`);
        for (const file of result.written) console.log(`  wrote ${file}`);
        if (result.backup) console.log(`  recoverable originals: ${result.backup}`);
        console.log(result.next);
      }
      return result.conflicts.length ? 1 : 0;
    } catch (error) {
      if (flags.json) console.log(JSON.stringify({ error: error.message }));
      else console.error(`groundworks skills migrate: ${error.message}`);
      return 1;
    }
  }
  const { generateSkills, checkSkills, listSkills } = await import('./skills.mjs');
  if (sub === 'list') {
    let rows;
    try {
      rows = listSkills(root);
    } catch (error) {
      console.error(`groundworks skills list: ${error.message}`);
      return 1;
    }
    if (flags.json) {
      console.log(JSON.stringify(rows, null, 2));
      return 0;
    }
    console.log(`groundworks skills list: ${root}`);
    for (const row of rows) {
      console.log(`  ${row.name.padEnd(24)} from ${row.source}`);
      if (row.error) console.log(`    ${row.error}`);
      for (const item of row.runtimes) {
        console.log(`    ${item.runtime.padEnd(12)} ${item.state.padEnd(8)} ${item.file}`);
      }
    }
    return 0;
  }
  if (sub === 'generate') {
    try {
      const { written, foreign } = generateSkills(root);
      const { recordInstallation } = await import('./reconcile.mjs');
      recordInstallation(root, { files: written });
      for (const file of written) console.log(`wrote ${file}`);
      for (const file of foreign) console.log(`left ${file}; it was not generated by groundworks`);
      return 0;
    } catch (error) {
      console.error(`groundworks skills generate: ${error.message}`);
      return 1;
    }
  }
  if (sub === 'check') {
    const findings = checkSkills(root);
    console.log(render(findings, { json: Boolean(flags.json), title: `groundworks skills check: ${root}` }));
    return exitCode(findings);
  }
  console.error(USAGE);
  return 2;
}

async function commandBudget(root, sub, flags) {
  const { freezeBudget } = await import('./budget.mjs');
  if (sub !== 'freeze') {
    console.error(USAGE);
    return 2;
  }
  try {
    const { budget, grew } = freezeBudget(root, {
      reason: typeof flags.reason === 'string' ? flags.reason : undefined,
    });
    console.log(`froze context budget at ${budget.frozen_at}${grew.length ? ` (grew: ${grew.join(', ')})` : ''}`);
    for (const [file, bytes] of Object.entries(budget.files)) console.log(`  ${file} ${formatBytes(bytes)}`);
    console.log(`  skill descriptions ${formatBytes(budget.skills_descriptions)}`);
    return 0;
  } catch (error) {
    console.error(`groundworks budget freeze: ${error.message}`);
    return 2;
  }
}

async function commandVerify(root, sha, flags) {
  const { createReviewWorktree, removeReviewWorktree, reviewBrief } = await import('./verify.mjs');
  if (!sha) {
    console.error('groundworks verify: a commit sha is required');
    return 2;
  }
  try {
    if (flags.remove) {
      console.log(`removed ${removeReviewWorktree(root, sha, { force: Boolean(flags.force) })}`);
      return 0;
    }
    console.log(reviewBrief(createReviewWorktree(root, sha)));
    return 0;
  } catch (error) {
    console.error(`groundworks verify: ${error.message}`);
    return 1;
  }
}

async function commandReceipt(root, flags) {
  const { appendReceipt } = await import('./verify.mjs');
  // A review worktree is deleted after the review, so the receipt belongs to
  // the project under review, which --project names.
  const target = typeof flags.project === 'string' ? resolveRoot(flags.project) : root;
  try {
    const receipt = appendReceipt(target, {
      sha: flags.sha,
      verdict: flags.verdict,
      independence: flags.independence,
      accepted_on_proof: flags['accepted-on-proof'],
      note: typeof flags.note === 'string' ? flags.note : '',
      context: flags.context,
      beyond_ci: flags['beyond-ci'],
      criteria: flags.criteria,
      findings: flags.finding,
    });
    console.log(`recorded ${receipt.date} ${receipt.sha} ${receipt.verdict} ${receipt.independence} evidence-ready:${receipt.accepted_on_proof} (not human acceptance)`);
    return 0;
  } catch (error) {
    console.error(`groundworks receipt: ${error.message}`);
    return 2;
  }
}

export async function main(argv) {
  if (argv[0] === 'nudge') return (await import('./nudge.mjs')).nudgeCommand(argv.slice(1));
  if (argv[0] === 'check-run') {
    if (argv.length === 2 && argv[1] === '--help') { console.log(commandHelp('check-run')); return 0; }
    return (await import('./check-run.mjs')).checkRunCommand(argv.slice(1));
  }
  const { positional, flags, error } = parseArgs(argv);
  if (error) {
    if (flags.json || argv.includes('--json')) console.log(JSON.stringify({ schema_version: 1, error: { code: 'usage.invalid', message: error } }));
    else console.error(`groundworks: ${error}\n\n${USAGE}`);
    return 2;
  }
  const [command, ...rest] = positional;
  if (flags.version || command === 'version') {
    console.log(version());
    return 0;
  }
  if (command === 'schema') { console.log(JSON.stringify(catalog(), null, 2)); return 0; }
  if (command === 'completion') { try { console.log(completion(rest[0])); return 0; } catch (error) { console.error(error.message); return 2; } }
  if (!command || command === 'help' || flags.help) {
    console.log(flags.json ? JSON.stringify(catalog(), null, 2) : commandHelp(command === 'help' ? rest.join(' ') : command) ?? USAGE);
    return command || flags.help ? 0 : 2;
  }
  // The brew test and a new project start clean; the card's own commands decide for themselves.
  if (!['init', 'adopt'].includes(command) && !(command === 'sandbox' && ['mcp', 'connect'].includes(rest[0]))) {
    (await import('./sandbox-card/connect.mjs')).connectAfterUpgrade();
  }
  const expanded = await dispatchExpanded(command, rest, flags);
  if (expanded !== null) return expanded;
  const limit = POSITIONAL_LIMIT[command];
  if (limit !== undefined && rest.length > limit) {
    console.error(`groundworks: unexpected argument "${rest[limit]}"\n\n${USAGE}`);
    return 2;
  }
  if ((flags.channel !== undefined && (command !== 'update' || !['stable', 'beta'].includes(flags.channel))) ||
      (flags['no-update-check'] !== undefined && command !== 'status') ||
      (command === 'update' && Object.keys(flags).some((key) => !['channel', 'json', 'plan', 'apply', 'rollback', 'output', 'write', 'preview', 'no-input', 'to', 'package', 'merge-from'].includes(key)))) {
    const message = 'update accepts --channel stable|beta, --to <version>, --package <archive>, --write, --preview, --no-input, local --plan/--apply/--rollback and --json; --no-update-check belongs to status.';
    if (flags.json) console.log(JSON.stringify({ schema_version: 1, error: { code: 'usage.invalid', message } }));
    else console.error(`groundworks: ${message}`);
    return 2;
  }
  const boundedFlags = command === 'status' ? ['run', 'json', 'brief', 'no-update-check', 'feature', 'selection'] : command === 'check' ? ['json', 'refs'] : null;
  if (boundedFlags && Object.keys(flags).some(key => !boundedFlags.includes(key))) {
    console.error(`groundworks ${command}: unsupported option; see --help`); return 2;
  }
  switch (command) {
    case 'init':
      return commandInit(rest[0] === undefined ? resolveRoot() : resolve(rest[0]), flags);
    case 'adopt':
      return commandAdopt(rest[0] === undefined ? resolveRoot() : resolve(rest[0]), flags);
    case 'check':
      return commandCheck(resolveRoot(rest[0]), flags);
    case 'status':
      return commandStatus(resolveRoot(rest[0]), flags);
    case 'update':
      return commandUpdate(resolveRoot(rest[0]), flags);
    case 'method': {
      if (rest[0] !== 'show' && rest.length > 2) { console.error('groundworks method: unexpected argument'); return 2; }
      return commandMethod(resolveRoot(rest[rest[0] === 'show' ? 2 : 1]), rest[0], rest[0] === 'show' ? rest[1] : undefined, flags);
    }
    case 'context':
    case 'gate':
    case 'spec':
    case 'ticket': {
      const { commandWorkflow } = await import('./workflow-cli.mjs');
      const simpleSpec = command === 'spec' && ['list', 'validate'].includes(rest[0]);
      if (simpleSpec && rest.length > 2) { console.error('groundworks spec: unexpected argument'); return 2; }
      const root = resolveRoot(command === 'context' ? rest[0] : command === 'gate' || simpleSpec ? rest[1] : rest[2]);
      return commandWorkflow(root, command, rest[0], simpleSpec ? undefined : rest[1], flags);
    }
    case 'skills':
      return commandSkills(resolveRoot(rest[1]), rest[0], flags);
    case 'sandbox': {
      const { commandSandbox } = await import('./sandbox.mjs');
      return commandSandbox(resolveRoot(rest[1]), rest[0], flags);
    }
    case 'budget':
      return commandBudget(resolveRoot(rest[1]), rest[0], flags);
    case 'verify':
      return commandVerify(resolveRoot(rest[1]), rest[0], flags);
    case 'receipt':
      return commandReceipt(resolveRoot(rest[0]), flags);
    default:
      console.error(`groundworks: unknown command "${command}"\n\n${USAGE}`);
      return 2;
  }
}
