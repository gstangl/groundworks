// init and adopt: the inventory of a project, the placeholder fill, and
// writing the kit while never overwriting what the project already has.
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import {
  kitFiles,
  SANDBOX_ASSETS,
  statusFile,
  statusFiles,
  STATUS_FILE,
  MANIFEST_FILE,
  BUDGET_FILE,
  RUNTIME_OUTPUT,
  kitPath,
  projectPath,
  hasGitMarker,
} from './paths.mjs';
import { generateSkills, planSkills } from './skills.mjs';
import { freezeBudget } from './budget.mjs';
import { finding } from './report.mjs';
import { onboarding } from './onboarding.mjs';

const AREA = 'kit';
const PLACEHOLDER = '{{project}}';
const DEFAULT_RUNTIMES = ['claude-code', 'codex'];
const INITIAL_FREEZE = 'initial freeze';

const ADVICE = {
  claude:
    'CLAUDE.md exists without `@AGENTS.md`: add that line at the top so Claude Code reads the rulebook',
  settings:
    "`.claude/settings.json` exists: merge the PreToolUse hook block from `groundworks/hooks/guard-bash.sh`'s header (see kit/.claude/settings.json)",
  install: 'Install the exact release as described in INSTALL.md: the release archive from github.com/gstangl/groundworks as a dev dependency, or Homebrew (gstangl/tap/groundworks) for the command; a namesake package on the public npm registry is not this one',
  agents:
    "AGENTS.md was kept: compare it with the kit's AGENTS.md, preserve project conventions and map the needed sections within the owner's authorization",
  orientation: 'Kit installation is not project readiness: identify the stack, preview command, shared UI home and proof commands, then agree on one small next task',
};

// Files other tools read as agent instructions, with what each one means
// for an adoption. Order is the report order.
const SURFACE_FILES = [
  ['AGENTS.md', 'the runtime-neutral rulebook; adopt keeps it and never overwrites it'],
  ['SOUL.md', 'project-owned character and language preferences; adopt keeps it and never overwrites it'],
  ['CLAUDE.md', 'Claude Code adapter; should hold the line @AGENTS.md so both runtimes read one rulebook'],
  ['CONTRIBUTING.md', 'contributor guide; rules agents must follow belong in AGENTS.md or a route from it'],
  ['ARCHITECTURE.md', 'architecture overview; a candidate row for the Route by task table in AGENTS.md'],
  ['docs/contracts.md', 'an existing contracts document; compare with docs/groundworks/contracts.md and the register'],
  ['GEMINI.md', 'Gemini adapter; not managed by groundworks, point it at AGENTS.md by hand'],
  ['.cursorrules', 'Cursor rules; not managed by groundworks, point them at AGENTS.md by hand'],
  ['.cursor/rules', 'Cursor rules directory; not managed by groundworks, point it at AGENTS.md by hand'],
  ['.windsurfrules', 'Windsurf rules; not managed by groundworks, point them at AGENTS.md by hand'],
  ['.github/copilot-instructions.md', 'Copilot instructions; not managed by groundworks, point them at AGENTS.md by hand'],
];

const SKILL_DIRS = [
  ['.claude/skills', 'Claude Code skills'],
  ['.agents/skills', 'Codex skills'],
];

const REGISTER_SKIP = new Set(['node_modules', '.git', 'legacy']);
const REGISTER_DEPTH = 3;

export function inventory(root) {
  const kit = [...kitFiles(root), BUDGET_FILE].map((file) => ({
    file,
    present: existsSync(projectPath(root, file)),
  }));

  const surfaces = [];
  for (const [file, note] of SURFACE_FILES) {
    if (existsSync(projectPath(root, file))) surfaces.push({ file, note });
  }
  for (const [file, label] of SKILL_DIRS) {
    const dir = projectPath(root, file);
    if (!isDirectory(dir)) continue;
    const count = subdirectories(dir).length;
    surfaces.push({ file, note: `${label}: ${count} skill ${count === 1 ? 'directory' : 'directories'}` });
  }
  for (const file of findRegisters(root)) {
    surfaces.push({
      file,
      note: 'a 0.80.x contract register; its entries belong in groundworks/contracts.mjs',
    });
  }

  return {
    onboarding: onboarding(root),
    kit,
    surfaces,
    claude_md_imports_agents: claudeImportsAgents(root),
    settings_has_guard: settingsHasGuard(root),
  };
}

// Whether the project still has the files the kit is made of. A project
// without AGENTS.md gets one finding instead of a wall of them: it has not
// adopted the kit at all, and every other line would repeat that.
export function checkKit(root) {
  if (!existsSync(projectPath(root, 'AGENTS.md'))) {
    return [
      finding(
        'fail',
        AREA,
        'the project has no kit yet: AGENTS.md is missing; `groundworks init` starts one, `groundworks adopt --write` adds the kit to an existing project',
        { file: 'AGENTS.md' },
      ),
    ];
  }
  const findings = [];
  if (statusFiles(root).length > 1) {
    findings.push(finding('fail', AREA, 'both status.md and STATUS.md exist; reconcile them into one canonical status file', {
      file: STATUS_FILE,
      class: 'ambiguous-status-file',
    }));
  }
  for (const file of [...kitFiles(root), BUDGET_FILE]) {
    if (!existsSync(projectPath(root, file))) {
      findings.push(
        finding('fail', AREA, `${file} is missing; \`groundworks adopt --write\` creates it`, {
          file,
          class: 'missing-kit-file',
          summary: 'kit files are missing; `groundworks adopt --write` creates them',
        }),
      );
    }
  }
  findings.push(...checkShipped(root));
  findings.push(...checkOwnerInput(root));
  return findings;
}

// A textual migration hint, not a semantic verdict or proof of tool use.
// Follow one explicit local route, including this package's route into kit/.
function checkOwnerInput(root) {
  const section = (text) => text.split(/^## Owner input[ \t]*\r?$/m)[1]?.split(/^#{1,2} /m)[0]?.trim();
  const normalize = (text) => text?.replace(/\s+/g, ' ').trim();
  const agents = readFileSync(projectPath(root, 'AGENTS.md'), 'utf8');
  let body = section(agents);
  if (!body) {
    const route = agents.match(/\]\(([^\s)#]+)#owner-input\)/)?.[1];
    if (route) {
      try {
        const target = realpathSync(resolve(root, route));
        const within = relative(realpathSync(root), target);
        if (within !== '..' && !within.startsWith(`..${sep}`) && !isAbsolute(within)) {
          body = section(readFileSync(target, 'utf8'));
        }
      } catch { /* Missing or unreadable routes remain visible below. */ }
    }
  }
  const shipped = section(readFileSync(kitPath('AGENTS.md'), 'utf8'));
  if (body && normalize(body) === normalize(shipped)) return [];
  return [finding('info', AREA,
    `owner-input guidance ${body ? 'differs from the current kit' : 'is missing or its local route cannot be read'}; compare kit/AGENTS.md#owner-input in the installed package and reconcile every-question tool use, explained fallback and waiting with project conventions. Nothing is overwritten; matching text does not prove runtime behavior`,
    { file: 'AGENTS.md', class: 'owner-input-guidance' },
  )];
}

// Files the package keeps improving and a project is free to edit. Adoption
// never overwrites, so after an update the project's copy can be older than
// the shipped one. Say so once; do not touch the file. The project's own
// content (AGENTS.md, the status file, the register, the manifest, settings) is
// deliberately not compared: it is supposed to diverge.
const SHIPPED_FILES = [
  'groundworks/hooks/guard-bash.sh',
  'docs/groundworks/principles.md',
  'docs/groundworks/previews.md',
  'docs/groundworks/preview-services.md',
  'docs/groundworks/contracts.md',
  'docs/groundworks/assurance.md',
  'docs/groundworks/issues.md',
  'docs/groundworks/feedback.md',
  'docs/groundworks/integrity.md',
  'docs/groundworks/sandbox.md',
  'docs/groundworks/specifications.md',
  'docs/groundworks/verification.md',
  'docs/groundworks/updates.md',
  ...SANDBOX_ASSETS.map(file => `groundworks/sandbox/${file}`),
  'docs/lessons/README.md',
];

export function checkShipped(root) {
  const findings = [];
  for (const file of SHIPPED_FILES) {
    const mine = projectPath(root, file);
    if (!existsSync(mine)) continue;
    let shipped;
    try {
      shipped = readFileSync(kitPath(file));
    } catch {
      continue;
    }
    if (!readFileSync(mine).equals(shipped)) {
      findings.push(
        finding(
          'info',
          AREA,
          `${file} differs from the version this package ships; compare and take what you want, nothing is overwritten for you`,
          {
            file,
            class: 'shipped-file-differs',
            summary: 'files differ from the version this package ships; compare and take what you want, nothing is overwritten for you',
          },
        ),
      );
    }
  }
  return findings;
}

export function renderKitFile(relative, { name, status = STATUS_FILE }) {
  if (relative.endsWith('.woff2')) return readFileSync(kitPath(relative));
  return readFileSync(kitPath(relative), 'utf8')
    .replaceAll(PLACEHOLDER, name)
    .replaceAll('{{status-file}}', status);
}

export function writeKit(root, { name, runtimes = DEFAULT_RUNTIMES, onlyMissing = true } = {}) {
  const status = statusFile(root); // Refuse ambiguity before any write.
  // Existing registers may compute IDs or import project code. Do not execute
  // them during adoption, and do not seed a second copy of an older starter
  // contract in the new ordinary-check register. Classification is deliberate.
  const retainRegister = onlyMissing && existsSync(projectPath(root, 'groundworks/contracts.mjs'));
  for (const runtime of runtimes) {
    if (!Object.hasOwn(RUNTIME_OUTPUT, runtime)) {
      throw new Error(`unknown runtime: ${runtime} (known: ${Object.keys(RUNTIME_OUTPUT).join(', ')})`);
    }
  }

  const written = [];
  const skipped = [];
  for (const relative of kitFiles(root)) {
    const target = projectPath(root, relative);
    if (onlyMissing && existsSync(target)) {
      skipped.push(relative);
      continue;
    }
    let content = renderKitFile(relative, { name, status });
    if (relative === 'groundworks/checks.mjs' && retainRegister) {
      content = '// Existing contracts remain authoritative. Add ordinary checks here deliberately;\n// adoption does not duplicate or reclassify the existing register.\nexport default [];\n';
    }
    if (relative === MANIFEST_FILE) content = withRuntimes(content, runtimes);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content);
    if (relative.endsWith('.sh')) chmodSync(target, 0o755);
    written.push(relative);
  }
  return { written, skipped };
}

// A new project: refuses when a rulebook already exists, because adopt is the
// path that keeps what the project has.
export async function init(root, { name = basename(root), runtimes } = {}) {
  if (existsSync(projectPath(root, 'AGENTS.md'))) {
    throw new Error('AGENTS.md exists; use groundworks adopt');
  }
  preflightSkills(root, runtimes);
  mkdirSync(root, { recursive: true });
  const { written, skipped } = writeKit(root, { name, runtimes });
  const skills = generateSkills(root).written;
  const { budget } = await freezeBudget(root, { reason: INITIAL_FREEZE });
  (await import('./reconcile.mjs')).recordInstallation(root, { files: [...written, ...skills] });
  return { written, skipped, skills, budget };
}

// An existing project: a report, and with `write` only the files that are
// missing. Nothing the project already has is overwritten.
export async function adopt(root, { write = false, name = basename(root), runtimes } = {}) {
  const hadAgents = existsSync(projectPath(root, 'AGENTS.md'));
  let written = [];
  let skipped = [];
  let skippedSkills = [];
  let writtenSkills = [];

  if (write) {
    preflightSkills(root, runtimes);
    ({ written, skipped } = writeKit(root, { name, runtimes, onlyMissing: true }));
    if (existsSync(projectPath(root, MANIFEST_FILE))) {
      const generated = generateSkills(root, { onlyMissing: true });
      skippedSkills = generated.skipped;
      writtenSkills = generated.written;
    }
    if (!existsSync(projectPath(root, BUDGET_FILE))) {
      await freezeBudget(root, { reason: INITIAL_FREEZE });
    }
    (await import('./reconcile.mjs')).recordInstallation(root, { files: [...written, ...writtenSkills] });
  }

  const state = inventory(root);
  const advice = [];
  if (state.claude_md_imports_agents === false) advice.push(ADVICE.claude);
  if (state.settings_has_guard === false) advice.push(ADVICE.settings);
  advice.push(ADVICE.install);
  if (hadAgents) advice.push(ADVICE.agents);
  if (hadAgents) advice.push('Reconcile AGENTS.md#owner-input with the installed kit: every necessary question uses a permitted structured tool, with an explained text fallback and no assumed answers; check reports missing or differing guidance without overwriting project rules');
  if (hadAgents) advice.push('Read SOUL.md alongside AGENTS.md; add that route to the retained rulebook and preserve project language preferences and examples when reconciling the character');
  if (statusFiles(root).length > 1) advice.push('Both status.md and STATUS.md exist: reconcile them before adoption; no status file was chosen for you');
  advice.push(ADVICE.orientation);

  return { inventory: state, written, skipped, skipped_skills: skippedSkills, advice };
}

function preflightSkills(root, runtimes) {
  if (existsSync(projectPath(root, MANIFEST_FILE))) return planSkills(root, { ownership: true });
  const manifest = JSON.parse(readFileSync(kitPath(MANIFEST_FILE), 'utf8'));
  if (runtimes) manifest.runtimes = runtimes;
  return planSkills(root, { manifest, ownership: true });
}

export function renderInventory(result) {
  const inv = result.inventory ?? result;
  const lines = [];
  if (inv.onboarding) {
    lines.push(`Onboarding: ${inv.onboarding.state}`, `  ${inv.onboarding.next}`);
    for (const problem of inv.onboarding.problems) lines.push(`  REVIEW: ${problem}`);
    const tool = inv.onboarding.preview_tool;
    lines.push(`  Portless: ${tool.state}${tool.installed_version ? ` (${tool.installed_version})` : ''}; ${tool.enabled ? 'recommended by default; follow INSTALL.md companion setup' : 'explicitly excluded'}`);
    lines.push('  Groundworks Nudge: recommended for the sandbox choice; check `groundworks-nudge status --check` and reuse an existing installation (one bridge per machine)');
  }
  lines.push('Kit files');
  for (const item of inv.kit) {
    lines.push(`  ${item.file}: ${item.present ? 'present' : 'missing'}`);
  }

  lines.push('', 'Agent-instruction surfaces');
  if (inv.surfaces.length === 0) lines.push('  none');
  for (const item of inv.surfaces) lines.push(`  ${item.file}: ${item.note}`);

  const facts = [];
  if (inv.claude_md_imports_agents !== null) {
    facts.push(`  CLAUDE.md imports AGENTS.md: ${yesNo(inv.claude_md_imports_agents)}`);
  }
  if (inv.settings_has_guard !== null) {
    facts.push(`  .claude/settings.json wires guard-bash.sh: ${yesNo(inv.settings_has_guard)}`);
  }
  if (facts.length > 0) lines.push('', 'Facts', ...facts);

  const written = result.written ?? [];
  const skipped = result.skipped ?? [];
  const skippedSkills = result.skipped_skills ?? [];
  if (written.length > 0) lines.push('', 'Written', ...written.map((file) => `  ${file}`));
  if (skipped.length > 0) lines.push('', 'Kept (already present)', ...skipped.map((file) => `  ${file}`));
  if (skippedSkills.length > 0) {
    lines.push('', 'Kept (skill adapters already present)', ...skippedSkills.map((file) => `  ${file}`));
  }

  const advice = result.advice ?? [];
  if (advice.length > 0) lines.push('', 'Advice', ...advice.map((line) => `  - ${line}`));

  return lines.join('\n');
}

function withRuntimes(content, runtimes) {
  const list = `[${runtimes.map((runtime) => JSON.stringify(runtime)).join(', ')}]`;
  const pattern = /"runtimes":\s*\[[^\]]*\]/;
  if (pattern.test(content)) return content.replace(pattern, `"runtimes": ${list}`);
  const manifest = JSON.parse(content);
  manifest.runtimes = [...runtimes];
  return `${JSON.stringify(manifest, null, 2)}\n`;
}

function claudeImportsAgents(root) {
  const file = projectPath(root, 'CLAUDE.md');
  if (!existsSync(file)) return null;
  return readFileSync(file, 'utf8')
    .split(/\r?\n/)
    .some((line) => line === '@AGENTS.md');
}

function settingsHasGuard(root) {
  const file = projectPath(root, '.claude/settings.json');
  if (!existsSync(file)) return null;
  return readFileSync(file, 'utf8').includes('guard-bash.sh');
}

// Every contracts.register.* within REGISTER_DEPTH directory levels, as
// project-relative posix paths, skipping the trees nobody adopts from.
function findRegisters(root) {
  const found = [];
  const walk = (dir, relative, depth) => {
    if (relative && hasGitMarker(dir)) return;
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      const path = relative ? `${relative}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (depth < REGISTER_DEPTH && !REGISTER_SKIP.has(entry.name)) {
          walk(join(dir, entry.name), path, depth + 1);
        }
      } else if (entry.name.startsWith('contracts.register.')) {
        found.push(path);
      }
    }
  };
  walk(root, '', 0);
  return found;
}

function isDirectory(path) {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

function subdirectories(dir) {
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
}

function yesNo(value) {
  return value ? 'yes' : 'no';
}
