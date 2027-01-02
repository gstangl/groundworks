// One catalog supplies routing, machine discovery, help and completion.
import { resolveRoot } from './paths.mjs';
import { resolve } from 'node:path';

const shared = ['json', 'project', 'no-input'];
const entry = (module, max, flags, usage, purpose, min = 0) => ({ module, min, max, flags: [...shared, ...flags], usage, purpose });
export const COMMANDS = {
  'change start': entry('task-workflow', 1, ['task', 'title', 'base', 'checkout', 'feature', 'resume', 'app', 'owner', 'write', 'preview', 'no-preview', 'no-install', 'detach', 'max-bytes', 'timeout-ms'], 'change start [task] --owner <session> [--app <path>|--preview] [--detach] [--no-preview] [--no-install] [--write]', 'Prepare and claim an environment. --no-install defers setup for source-only work. Otherwise restore dependencies and start a foreground preview, or with --detach one that outlives the shell, only when selected.'),
  'preview start': entry('preview-workflow', 0, ['name', 'script', 'write', 'timeout-ms'], 'preview start --project <dir> [--name <base>] [--script <script>] [--write]', 'Plan or supervise a worktree app through Portless; explicit start stays in the foreground.'),
  'preview status': entry('preview-workflow', 0, ['name', 'script'], 'preview status --project <dir> [--name <base>] [--script <script>]', 'Verify the live supervisor, worktree, branch, route owner and HTTP response.'),
  'preview stop': entry('preview-workflow', 0, ['name', 'script'], 'preview stop --project <dir> [--name <base>] [--script <script>]', 'Stop only the authenticated live preview supervisor.'),
  'change prepare': entry('task-workflow', 1, ['task', 'title', 'base', 'checkout', 'feature', 'resume', 'app', 'write'], 'change prepare [task] [--title <title>] [--app <path>] [--write]', 'Prepare or reuse one task branch and worktree; no writes without --write.'),
  'change setup': entry('task-workflow', 1, ['task', 'owner', 'write'], 'change setup [task] [--write]', 'Restore declared task dependencies and selected environment files.'),
  'change claim': entry('task-workflow', 1, ['task', 'owner', 'write'], 'change claim [task] --owner <session> [--write]', 'Claim or renew this task for a cooperating writer.'),
  'change state': entry('task-workflow', 1, ['task', 'to', 'note', 'owner', 'write'], 'change state [task] --to active|paused|review-ready|completed [--write]', 'Record task progress and its next action without inferring integration.'),
  'change preview': entry('task-workflow', 1, ['task', 'app', 'write', 'stop', 'services', 'owner', 'detach', 'timeout-ms'], 'change preview [task] [--app <id>] [--detach|--stop [--services] [--owner <session>]] [--write]', 'Start or reuse the selected task app through the checked launcher; --detach keeps it in its own process session with a log beside the task record.'),
  'change browser': entry('task-workflow', 1, ['task', 'app', 'browser', 'tab', 'url', 'proof-file', 'write'], 'change browser [task] --browser <host> --tab <id> --url <url> [--proof-file <file>] [--write]', 'Bind the observed task tab and optionally check application-executed source.'),
  'change pull-request': entry('task-workflow', 1, ['task', 'type', 'title', 'body-file', 'validation', 'base', 'owner', 'write'], 'change pull-request [task] [--type <type>] [--title <title>] [--validation <result>] [--body-file <file>] [--base <branch>] [--owner <session>] [--write]', 'Prepare or publish the matching task pull request. --base selects the target branch for a pinned commit. --title replaces the title, --body-file may live outside the repository. --write marks the task review-ready. Short form: change pr.'),
  'change cleanup': entry('task-workflow', 1, ['task', 'write', 'after-merge'], 'change cleanup [task] [--after-merge] [--write]', 'Inspect and explicitly retire only an integrated, inactive, recoverable task.'),
  'change park': entry('task-workflow', 1, ['task', 'write'], 'change park [task] [--write]', 'Plan or park an idle checkout whose open PR and origin branch name its exact local head.'),
  'change reconcile': entry('task-workflow', 0, ['write'], 'change reconcile [--write]', 'Plan or apply post-merge retirement for locally recorded pull requests.'),
  'change list': entry('task-workflow', 0, [], 'change list', 'List local task environments shared by this repository worktrees.'),
  doctor: entry('operations', 0, ['repair', 'write'], 'doctor [--repair missing-adapters|managed-files|portless] [--write]', 'Diagnose installation and preview bounded repairs; Portless setup installs the recommended local companion.'),
  'upgrade plan': entry('operations', 0, ['to', 'package', 'output'], 'upgrade plan --to <exact-version> [--package <local.tgz>] [--output <plan.json>]', 'Plan a project-local package upgrade and preserve customized files.'),
  'upgrade apply': entry('operations', 1, [], 'upgrade apply <plan.json>', 'Apply an exact upgrade plan with a recovery journal.', 1),
  'upgrade recover': entry('operations', 1, ['write'], 'upgrade recover <journal-id> [--write]', 'Inspect or restore known file changes; external effects remain explicit.', 1),
  'agent check': entry('operations', 1, [], 'agent check [codex|claude-code]', 'Inspect installed adapters; file presence is not observed invocation.'),
  'agent prepare': entry('operations', 1, ['task', 'feature', 'file', 'resume', 'max-bytes', 'output'], 'agent prepare <runtime> [--task <id>] [--feature <id>] [--resume <ticket>]', 'Prepare current context for a supported runtime.', 1),
  'test plan': entry('assurance-workflow', 0, ['feature', 'selection', 'target', 'write', 'output', 'affected', 'touching'], 'test plan [--feature <id>] [--target <target>] [--affected [--touching <path>]] [--write]', 'Explain selected checks and bind a plan to their exact subject; --affected names the checks whose observed inputs changed.'),
  'test run': entry('assurance-workflow', 0, ['plan-file', 'feature', 'selection', 'target', 'timeout-ms', 'retries', 'jobs', 'affected', 'shadow'], 'test run [--plan-file <plan>] [--target <target>] [--affected [--shadow]] [--timeout-ms <n>] [--retries <n>] [--jobs <n>]', 'Run bounded checks and retain all attempts and complete logs; --affected runs only checks whose observed inputs changed.'),
  'candidate qualify': entry('candidates', 0, ['target', 'candidate', 'retry', 'offline'], 'candidate qualify [--target <production-target>] [--candidate <ref>] [--retry] [--offline]', 'Qualify the deployed source tip, or a named revision, against the destination in a separate worktree and record the result for that exact range.'),
  'candidate watch': entry('candidates', 0, ['target', 'offline'], 'candidate watch [--target <production-target>] [--offline]', 'One scheduled observation: qualify the newest deployed source tip once; never approves, migrates or publishes.'),
  'candidate list': entry('candidates', 0, ['target', 'offline'], 'candidate list [--target <production-target>] [--offline]', 'List recorded candidates with range, verdict, age, expiry, attention groups, timings and the next action.'),
  'candidate approve': entry('candidates', 1, ['target', 'candidate', 'by', 'reason', 'offline'], 'candidate approve <ref> --by <name> --reason <text> [--target <production-target>]', 'Record an actual owner approval of one qualified exact range; opens the publication window.', 1),
  'candidate check': entry('candidates', 1, ['target', 'candidate', 'offline'], 'candidate check <ref> [--target <production-target>] [--offline]', 'Recheck an approved candidate immediately before publication without running checks; exits 0 only when it may be published.', 1),
  'candidate nightly': entry('candidates', 0, ['target', 'candidate', 'offline'], 'candidate nightly [--target <production-target>] [--candidate <ref>] [--offline]', 'Run every check, including deferred ones, as strict nightly proof that answers for deferrals only.'),
  'turbo setup': entry('turbo', 0, ['write'], 'turbo setup [--write]', 'Plan, or with --write install, pinned Turborepo for a workspace project so package checks are selected and cached across worktrees.'),
  'turbo audit': entry('turbo', 0, ['task', 'filter'], 'turbo audit [--task <name>] [--filter <package>]', 'Run a Turborepo task under observation and report files it reads that its cache key does not cover.'),
  'test explain': entry('assurance-workflow', 1, [], 'test explain <plan>', 'Inspect a saved test plan.', 1),
  'method test': entry('assurance-workflow', 1, [], 'method test <id>', 'Run a declared adapter against independent reference expectations.', 1),
  'method compare': entry('assurance-workflow', 1, ['results'], 'method compare <id> --results <file>', 'Compare supplied case results without claiming execution.', 1),
  'evidence show': entry('assurance-workflow', 1, [], 'evidence show <id|file>', 'Inspect one exact execution record.', 1),
  'evidence export': entry('assurance-workflow', 1, ['output'], 'evidence export <id|file> --output <bundle.json>', 'Export a content-bound evidence bundle.', 1),
  'evidence import': entry('assurance-workflow', 1, [], 'evidence import <bundle.json>', 'Validate content and store an import without upgrading origin trust.', 1),
  'evidence verify': entry('assurance-workflow', 1, [], 'evidence verify <bundle.json>', 'Check bundle contents and disclose origin limits.', 1),
  'evidence replay': entry('assurance-workflow', 1, ['execute', 'timeout-ms'], 'evidence replay <id|file> [--execute]', 'Inspect repeat-execution prerequisites; run only on explicit request.', 1),
  'spec diff': entry('project-workflow', 1, ['from', 'to'], 'spec diff [feature] --from <ref> [--to <ref|WORKTREE>]', 'Compare requirements by stable ID and show changed text.'),
  'spec move': entry('project-workflow', 1, ['to', 'write'], 'spec move <feature> --to <path.md> [--write]', 'Preview or apply a reference-preserving specification move.', 1),
  'spec capture': entry('project-workflow', 1, ['file', 'max-bytes', 'output', 'write'], 'spec capture [feature] [--file <scope>] [--output <file> --write]', 'Inventory a bounded scope for agent-assisted reconstruction.'),
  'spec inventory': entry('project-workflow', 0, ['file', 'output', 'write'], 'spec inventory [--file <scope>] [--output <file.json> --write]', 'Discover source areas, legacy documentation and unassigned feature scope without inventing intent.'),
  'spec standardize': entry('project-workflow', 1, ['source', 'draft', 'expect-hash', 'output', 'write'], 'spec standardize <feature> [--source <doc.md>] [--draft <file.md> --expect-hash <hash> --write]', 'Preview and guard an agent-authored, content-preserving documentation migration.', 1),
  'spec report': entry('project-workflow', 0, ['feature', 'evidence', 'write'], 'spec report [--feature <id>] [--evidence <file>] [--write]', 'Report feature discovery, standardized intent and separate local/CI assurance; save safe local artifacts.'),
  impact: entry('project-workflow', 0, ['feature', 'file', 'changed-from', 'target', 'evidence'], 'impact [--feature <id>|--file <path>|--changed-from <ref>] [--target <target>]', 'Explain affected features, checks and declared target consequences.'),
  explain: entry('project-workflow', 1, ['target', 'evidence'], 'explain <requirement-id> [--target <target>]', 'Trace one readable requirement through its implementation and proof.', 1),
  coverage: entry('project-workflow', 0, ['feature', 'evidence'], 'coverage [--feature <id>]', 'Distinguish linked checks from executed, current confirmation.'),
  'change status': entry('project-workflow', 1, ['task', 'max-bytes', 'brief', 'services'], 'change status [ticket-or-feature] [--task <id>] [--brief] [--services]', 'Summarize canonical work or the selected task environment.'),
  'change resume': entry('project-workflow', 1, ['task', 'max-bytes', 'brief'], 'change resume [ticket-or-feature] [--task <id>] [--brief]', 'Load canonical context, decisions and current task environment.'),
  'ticket from-check': entry('project-workflow', 1, ['id', 'title', 'write'], 'ticket from-check <check-id> [--id <ticket-id>] [--write]', 'Prepare a readable local ticket for a selected check.', 1),
  view: entry('project-workflow', 0, ['feature', 'target', 'evidence', 'output', 'write'], 'view [--feature <id>] [--target <target>] [--output <report.html> --write]', 'Derive a safe local HTML view from canonical project sources.'),
  'ci plan': entry('delivery', 0, ['target', 'output', 'write'], 'ci plan --target <target> [--output <plan.json>]', 'Prepare an additive npm/GitHub integration for review.'),
  'ci install': entry('delivery', 1, ['plan-file'], 'ci install --plan-file <plan.json>', 'Install a missing workflow from an unchanged plan.'),
  'ci check': entry('delivery', 0, ['target'], 'ci check --target <target>', 'Inspect workflow wiring without claiming provider enforcement.'),
  'ci run': entry('delivery', 0, ['target', 'timeout-ms', 'retries', 'jobs'], 'ci run --target <target> [--timeout-ms <n>]', 'Collect results and use the target gate as the process exit decision.'),
  'release inspect': entry('delivery', 0, ['target', 'tag', 'artifact', 'remote'], 'release inspect --target <target> [--tag <tag>] [--artifact <file>] [--remote]', 'Compare the revision, tag, evidence and optional GitHub delivery facts.'),
  'release prepare': entry('delivery', 0, ['target', 'tag', 'artifact', 'remote', 'output'], 'release prepare --target <target> [--output <manifest.json>]', 'Prepare an inspectable release report without publishing.'),
  'runner status': entry('proof-host', 0, ['repo', 'label'], 'runner status [--repo <owner/name>] [--label <label>]', 'Show the proof hosts GitHub registered for the repository and whether this machine has one.'),
  'runner install': entry('proof-host', 0, ['repo', 'label', 'name', 'replace', 'write'], 'runner install [--repo <owner/name>] [--label <label>] [--name <machine>] [--replace] [--write]', 'Make this machine the private repository\'s single proof host: verified official runner, background service; --replace takes over from another host.'),
  'runner remove': entry('proof-host', 0, ['repo', 'write'], 'runner remove [--repo <owner/name>] [--write]', 'Stop, deregister and delete this machine\'s proof-host runner.'),
  'homebrew init': entry('homebrew', 0, ['write'], 'homebrew init [--write]', 'Propose groundworks/homebrew.json and the release workflow for a CLI or Mac app; --write creates only missing files.'),
  'homebrew check': entry('homebrew', 0, [], 'homebrew check', 'Validate the Homebrew configuration and render a sample formula or cask.'),
  'homebrew render': entry('homebrew', 0, ['release', 'sha256', 'output'], 'homebrew render --release <version> --sha256 <hex> [--output <file>]', 'Render the formula or cask for one release.'),
  'homebrew export': entry('homebrew', 0, ['ref', 'out', 'archive'], 'homebrew export --ref <tag> --out <new dir> [--archive <file>]', 'Export the declared public tree of a revision and run the guard.'),
  'homebrew guard': entry('homebrew', 0, ['dir', 'archive'], 'homebrew guard --dir <dir> [--archive <file>]', 'Refuse private terms, local paths, addresses, credentials, broken links and archive drift.'),
  'homebrew publish': entry('homebrew', 0, ['release', 'archive', 'sha256', 'tag', 'write'], 'homebrew publish --release <version> --archive <file> [--sha256 <hex>] [--tag <tag>] [--write]', 'Check, then with --write publish one release: mirror commit, release assets with readback, tap formula or cask.'),
  'gate explain': entry('delivery', 1, ['evidence'], 'gate explain <target>', 'Explain required conditions and target-specific consequences.', 1),
  'gate compare': entry('delivery', 1, ['to', 'evidence'], 'gate compare <target> --to <other-target>', 'Compare two target decisions against the same evidence.', 1),
  'decision prepare': entry('delivery', 1, ['id', 'kind', 'output'], 'decision prepare <target> --id <id> [--kind approval|exception|manual]', 'Prepare a pending, exact-subject decision for its named authority.', 1),
  'decision record': entry('delivery', 1, ['id', 'kind', 'decision', 'reason', 'evidence', 'consequence', 'review-trigger'], 'decision record <target> --id <id> --decision approved|rejected --reason <text>', 'Record an explicitly authorized local declaration; identity is not authenticated.', 1),
};

const LEGACY = {
  init: ['init [dir] [--name <project>] [--runtimes <list>]', 'Initialize missing project instructions, guides and selected agent adapters.'],
  adopt: ['adopt [dir] [--write] [--json]', 'Inspect an existing project; explicit writes fill missing files only.'],
  'check-run': ['check-run [--observe] [--shared [--resource <key> ...]] [--join-pending] [--then-shared <npm-script> [--then-exclusive <npm-script>]] [--slots <n>] [--wait-ms <ms> | --keep-waiting] [--label <name>] [--requires <path> ...] -- <command> [args ...] | check-run --status | check-run --coverage [--within-ms <ms>] | check-run --report <evidence.json>', 'Coordinate POSIX local checks. Release the first allocation before a declared independent npm check on the same clean revision. Use --observe to count requests before waiting and --coverage for seven UTC days of local JSON results. Compare a wait target with --within-ms. Summarize an explicit evidence file with --report.'],
  check: ['check [dir] [--refs] [--json]', 'Validate framework structure and references without executing project tests.'],
  status: ['status [dir] [--run] [--feature <id>] [--selection <id>] [--brief] [--no-update-check] [--json]', 'Read recorded proof or explicitly execute registered checks.'],
  update: ['update [dir] [--channel stable|beta|--to <version>] [--package <archive>] [--write|--preview] [--no-input] [--plan [--merge-from <previous archive>] --output <file>|--apply <plan>|--rollback <journal>] [--json]', 'Discover, accept, install and verify an exact local update; preserve local reconciliation commands.'],
  'spec list': ['spec list [dir] [--json]', 'List mapped specifications.'],
  'spec validate': ['spec validate [dir] [--json]', 'Validate specification structure and declared references.'],
  'spec show': ['spec show <id> [dir] [--json]', 'Read a mapped specification.'],
  'spec new': ['spec new <id> [dir] [--title <text>] [--file <path>] [--depends-on <id>] [--contract <id>] [--check <id>] [--method <id>] [--write] [--json]', 'Prepare or save a missing specification and mapping.'],
  context: ['context [dir] [--feature <id>] [--changed-from <ref>] [--file <path>] [--later <path>] [--effect <trial|reversible|business|critical|unknown>] [--resume <ticket>] [--max-bytes <n>] [--write] [--json]', 'Explain the selection and omissions. Compare optional refinements while keeping both scopes in the selection.'],
  gate: ['gate <target> [dir] [--evidence <file>] [--write] [--json]', 'Evaluate current declared target conditions without releasing.'],
  'method list': ['method list [dir] [--json]', 'List method bindings without execution.'],
  'method validate': ['method validate [dir] [--json]', 'Validate method declarations and bound artifacts.'],
  'method show': ['method show <id> [dir] [--json]', 'Inspect a method definition and its sources.'],
  'ticket new': ['ticket new <id> [dir] --title <text> [--feature <id>] [--type change|bug|investigation] [--language en|de] [--write] [--json]', 'Prepare a readable local ticket draft.'],
  ...Object.fromEntries(['show', 'check', 'publish', 'update', 'readback', 'finish'].map(sub => [`ticket ${sub}`, [`ticket ${sub} <id> [dir] [--repo <owner/name>] [--completion <file>] [--json]`, 'Inspect local work or explicitly transport it to the matching GitHub tracker.']])),
  ...Object.fromEntries(['generate', 'check', 'list', 'migrate'].map(sub => [`skills ${sub}`, [`skills ${sub} [dir] [--json]${sub === 'migrate' ? ' [--include-new] [--write]' : ''}`, 'Manage the project-selected generated skill adapters.']])),
  'sandbox new': ['sandbox new [dir] --name <slug> --title <title> --question <question> [--from <variants.json>]', 'Create a preserved sandbox session.'],
  'sandbox round': ['sandbox round [dir] --name <slug> --question <question> [--from <variants.json>] [--nudge <id>] [--preview]', 'Add or preview another preserved experiment round.'],
  'sandbox ready': ['sandbox ready [dir] --name <slug> [--round <number>]', 'Declare a captured sandbox round ready.'],
  'sandbox building': ['sandbox building [dir] --name <slug> [--round <number>]', 'Mark a sandbox round as being rebuilt.'],
  'sandbox serve': ['sandbox serve [dir] [--port <port>]', 'Serve the local sandbox launchscreen.'],
  'sandbox mcp': ['sandbox mcp', 'Serve a sandbox round as a card for chats with MCP Apps, over standard input and output.'],
  'sandbox connect': ['sandbox connect [--remove] [--json]', 'Register the chat card with Claude Code and Codex on this machine, or remove it.'],
  'budget freeze': ['budget freeze [dir] [--reason <text>]', 'Record a new entry-size baseline without changing the hard limit.'],
  verify: ['verify <sha> [dir] [--remove] [--force]', 'Prepare or remove an isolated review worktree.'],
  receipt: ['receipt [dir] --sha <sha> --verdict pass|fail|inconclusive --independence <rank> --accepted-on-proof yes|no [--project <dir>] [--context fresh|inherited]', 'Record a review with its exact subject and declared independence.'],
};
const legacyEntries = () => Object.entries(LEGACY).map(([name, [usage, purpose]]) => ({ name, usage, purpose, existing_interface: true }));
export function catalog() { return { schema_version: 1, format: 'groundworks-command-catalog', exit_codes: { success: 0, failure_or_findings: 1, usage: 2 }, commands: [...legacyEntries(), ...Object.entries(COMMANDS).map(([name, item]) => ({ name, ...item, module: undefined }))] }; }
export const expandedUsage = () => '\nAdditional project workflows (all accept --project <dir>, --json and --no-input):\n\n' + Object.values(COMMANDS).map(item => `  ${item.usage}\n      ${item.purpose}`).join('\n') + '\n  schema | completion bash|zsh|fish\n';
export function commandHelp(name) { const entries = catalog().commands.filter(item => item.name === name || item.name.startsWith(`${name} `)); return entries.length ? entries.map(item => `groundworks ${item.usage}\n${item.purpose}${item.flags ? `\nOptions: ${item.flags.map(flag => `--${flag}`).join(', ')}` : ''}`).join('\n\n') : null; }

export function completion(shell) {
  const words = [...new Set(['help', 'schema', 'completion', ...catalog().commands.flatMap(item => item.name.split(' ')), ...Object.values(COMMANDS).flatMap(item => item.flags.map(flag => `--${flag}`))])].sort();
  if (shell === 'bash') return `_groundworks_complete() { COMPREPLY=( $(compgen -W '${words.join(' ')}' -- "\${COMP_WORDS[COMP_CWORD]}") ); }\ncomplete -F _groundworks_complete groundworks\n`;
  if (shell === 'zsh') return `#compdef groundworks\n_arguments '*:command or option:(${words.join(' ')})'\n`;
  if (shell === 'fish') return `complete -c groundworks -f -a '${words.join(' ')}'\n`;
  throw new Error('Completion supports bash, zsh or fish');
}

export async function dispatchExpanded(command, rest, flags) {
  // The short form stays callable; help, discovery and results use the spelled-out name.
  if (command === 'change' && rest[0] === 'pr') rest = ['pull-request', ...rest.slice(1)];
  const key = COMMANDS[command] ? command : `${command} ${rest[0]}`;
  const metadata = COMMANDS[key];
  if (!metadata) return null;
  const single = key === command;
  const args = single ? rest : rest.slice(1);
  const fail = (code, message) => {
    const data = { schema_version: 1, command: key, error: { code: code === 2 ? 'usage.invalid' : 'operation.failed', message } };
    if (flags.json) console.log(JSON.stringify(data)); else console.error(`groundworks ${key}: ${message}`);
    return code;
  };
  if (args.length < metadata.min || args.length > metadata.max) return fail(2, `Use groundworks ${metadata.usage}`);
  const unsupported = Object.keys(flags).find(flag => !metadata.flags.includes(flag));
  // Agents reach for the task flag on directory commands; name the task-level command instead of only refusing.
  if (unsupported === 'task' && command === 'preview') return fail(2, 'preview commands address a directory with --project <dir>. For a task use groundworks change status --task <id> or groundworks change preview --task <id>.');
  if (unsupported) return fail(2, `Unsupported option --${unsupported}; use groundworks ${command} --help`);
  try {
    const root = command === 'preview' ? resolve(flags.project ?? process.cwd()) : command === 'doctor' && flags.repair === 'portless' && flags.project ? resolve(flags.project) : resolveRoot(flags.project);
    const api = await import(`./${metadata.module}.mjs`);
    const handler = api.commandTask ?? api.commandPreview ?? api.commandOperations ?? api.commandAssurance ?? api.commandProject ?? api.commandDelivery ?? api.commandRunner ?? api.commandTurbo ?? api.commandCandidates ?? api.commandHomebrew;
    const { json, project, 'no-input': noInput, ...options } = flags;
    const result = await handler(root, command, single ? args[0] : rest[0], args[0], command === 'preview' || metadata.module === 'task-workflow' ? { ...options, json } : options);
    const data = { schema_version: 1, command: key, ...result.data };
    // Task context already includes its source excerpts; the text rendering
    // would repeat them inside JSON and defeat the bounded continuation packet.
    const structured = data.task && data.context ? Object.fromEntries(Object.entries(data).filter(([key]) => key !== 'text')) : data;
    console.log(json ? JSON.stringify(structured, null, 2) : renderExpanded(data));
    return result.code ?? 0;
  } catch (error) { return fail(error.usage ? 2 : 1, error.message); }
}

// Preserve complete information in text too; readable prose fields lead.
function renderExpanded(data) {
  if (typeof data.content === 'string') return data.content;
  if (typeof data.text === 'string') return data.text;
  return Object.entries(data).filter(([key]) => key !== 'schema_version').map(([key, value]) => `${key.replaceAll('_', ' ')}: ${typeof value === 'string' ? value : JSON.stringify(value, null, 2)}`).join('\n');
}
