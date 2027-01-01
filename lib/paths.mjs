// Paths and constants shared by every command. Nothing here reads a project
// beyond reading directory entries and checking whether a file exists.
import { existsSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

export const PACKAGE_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
// Package identity. GitHub Packages requires an owner scope, so the published
// name is scoped; the unscoped name is the identity of every tarball install
// made before publication and must keep resolving.
export const PACKAGE_NAME = '@gstangl/groundworks';
export const PACKAGE_NAMES = [PACKAGE_NAME, 'groundworks'];

export const STATUS_FILE = 'status.md';
export const LEGACY_STATUS_FILE = 'STATUS.md';

export const SANDBOX_ASSETS = ['index.html', 'launcher.css', 'launcher.mjs', 'variant-picker.mjs', 'element-mark.mjs', 'session.mjs', 'icons.mjs', 'capture.mjs', 'print-desk.mjs', 'fonts.css', 'fonts/rn-sans.woff2', 'fonts/rn-mono.woff2', 'fonts/OFL-IBMPlexSans.txt', 'fonts/README.md'];

// Files the kit writes into a project, in write order. Relative to the root.
export const KIT_FILES = [
  'AGENTS.md',
  'SOUL.md',
  'CLAUDE.md',
  STATUS_FILE,
  'docs/groundworks/principles.md',
  'docs/groundworks/previews.md',
  'docs/groundworks/preview-services.md',
  'docs/groundworks/technical-errors.md',
  'docs/groundworks/tasks.md',
  'docs/groundworks/optimization.md',
  'docs/groundworks/coaching.md',
  'docs/groundworks/engineering-methods.md',
  'docs/groundworks/pull-requests.md',
  'docs/groundworks/pr-batches.md',
  'docs/groundworks/pr-ci-setup.md',
  'docs/groundworks/contracts.md',
  'docs/groundworks/assurance.md',
  'docs/groundworks/issues.md',
  'docs/groundworks/feedback.md',
  'docs/groundworks/integrity.md',
  'docs/groundworks/sandbox.md',
  'docs/groundworks/specifications.md',
  'docs/groundworks/spec-driven-development.md',
  'docs/groundworks/verification.md',
  'docs/groundworks/methods.md',
  'docs/groundworks/updates.md',
  'docs/groundworks/operations.md',
  'docs/groundworks/testing.md',
  'docs/groundworks/workspaces.md',
  'docs/groundworks/candidates.md',
  'docs/groundworks/project-workflows.md',
  'docs/groundworks/delivery.md',
  'docs/groundworks/homebrew.md',
  'docs/lessons/README.md',
  'groundworks/contracts.mjs',
  'groundworks/checks.mjs',
  'groundworks/skills.json',
  'groundworks/specs.json',
  'groundworks/gates.json',
  'groundworks/methods.json',
  'groundworks/hooks/guard-bash.sh',
  'groundworks/hooks/guard-preview-handoff.mjs',
  ...SANDBOX_ASSETS.map(file => `groundworks/sandbox/${file}`),
  '.claude/settings.json',
  '.groundworks/.gitignore',
];

export const REGISTER_FILE = 'groundworks/contracts.mjs';
export const MANIFEST_FILE = 'groundworks/skills.json';
export const BUDGET_FILE = 'groundworks/context-budget.json';
export const EVIDENCE_FILE = '.groundworks/evidence/contracts.json';
export const RECEIPTS_FILE = '.groundworks/evidence/receipts.jsonl';
export const LEGACY_RECEIPTS_FILE = '.groundworks/receipts.jsonl';

// The files every agent session loads before its first action.
export const ENTRY_FILES = ['AGENTS.md', 'SOUL.md', 'CLAUDE.md', STATUS_FILE];

// Read actual names: existsSync alone cannot distinguish these on a
// case-insensitive filesystem. A project keeps its existing spelling.
export function statusFiles(root) {
  if (!existsSync(root)) return [];
  const names = new Set(readdirSync(root));
  return [STATUS_FILE, LEGACY_STATUS_FILE].filter((file) => names.has(file));
}

export function statusFile(root) {
  const files = statusFiles(root);
  if (files.length > 1) {
    throw new Error('both status.md and STATUS.md exist; reconcile them and keep one canonical status file before writing the kit');
  }
  return files[0] ?? STATUS_FILE;
}

function withProjectStatus(files, root) {
  const existing = statusFiles(root);
  return files.flatMap((file) => file === STATUS_FILE ? (existing.length ? existing : [STATUS_FILE]) : [file]);
}

export const kitFiles = (root) => withProjectStatus(KIT_FILES, root);
export const entryFiles = (root) => withProjectStatus(ENTRY_FILES, root);

// Where each runtime discovers a skill. <name> is replaced by the skill name.
export const RUNTIME_OUTPUT = {
  'claude-code': '.claude/skills/<name>/SKILL.md',
  codex: '.agents/skills/<name>/SKILL.md',
};

export const LADDER = [
  'declared',
  'traceable',
  'checked_locally',
  'reproduced_in_ci',
  'independently_reviewed',
  'human_approved',
];

export const INDEPENDENCE = [
  'producer',
  'automated',
  'same_session',
  'separate_session',
  'distinct_model',
  'distinct_vendor',
  'human',
];

// Git marks a checkout with a .git directory or a gitfile (linked worktrees and submodules).
export const hasGitMarker = (directory) => existsSync(join(directory, '.git'));

// The project root is the nearest ancestor of `dir` that holds .git or
// package.json; when none does, `dir` itself.
export function resolveRoot(dir = process.cwd()) {
  let current = resolve(dir);
  for (;;) {
    if (hasGitMarker(current) || existsSync(join(current, 'package.json'))) {
      return current;
    }
    const parent = dirname(current);
    if (parent === current) return resolve(dir);
    current = parent;
  }
}

// npm drops .gitignore files from a published package, so the kit stores
// that one under a plain name and maps it back to its target here.
const KIT_SOURCE_NAMES = {
  '.groundworks/.gitignore': '.groundworks/gitignore',
  [LEGACY_STATUS_FILE]: STATUS_FILE,
};

export function kitPath(relative) {
  return join(PACKAGE_DIR, 'kit', KIT_SOURCE_NAMES[relative] ?? relative);
}

export function projectPath(root, relative) {
  return join(root, relative);
}

export function skillOutputPath(root, runtime, name) {
  const pattern = RUNTIME_OUTPUT[runtime];
  if (!pattern) throw new Error(`unknown runtime: ${runtime}`);
  return join(root, pattern.replace('<name>', name));
}

export function skillPolicyPath(root, runtime, name) {
  return runtime === 'codex' ? join(dirname(skillOutputPath(root, runtime, name)), 'agents', 'openai.yaml') : null;
}

// The documents the docs check and the budget look at.
export function docFiles(root) {
  const files = entryFiles(root);
  const dir = join(root, 'docs', 'groundworks');
  if (existsSync(dir)) {
    for (const entry of readdirSync(dir).sort()) {
      if (entry.endsWith('.md')) files.push(join('docs', 'groundworks', entry));
    }
  }
  return files.filter((file) => existsSync(join(root, file)));
}

export function gitHead(root) {
  const result = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' });
  if (result.status !== 0) return null;
  return result.stdout.trim();
}
