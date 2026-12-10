// Read-only signals, not an adoption verdict. Never execute project code or
// inspect credentials. The installing agent reconciles these facts with intent.
import { existsSync, lstatSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { PACKAGE_DIR, PACKAGE_NAMES } from './paths.mjs';
import { inspectPortless } from './preview-tools.mjs';

export function onboarding(root) {
  const problems = [];
  const present = (file) => existsSync(join(root, file));
  function json(file) {
    if (!present(file)) return null;
    try {
      const value = JSON.parse(readFileSync(join(root, file), 'utf8'));
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error();
      return value;
    } catch {
      problems.push(`${file}: unreadable or invalid JSON object`);
      return null;
    }
  }
  const project = json('package.json');
  // Either identity may be on disk: the scoped registry package or an
  // unscoped tarball installed before publication.
  const installed = PACKAGE_NAMES.map((name) => json(`node_modules/${name}/package.json`)).find(Boolean) ?? null;
  const manifest = json('groundworks/skills.json');
  if (manifest && (!Array.isArray(manifest.skills) || !Array.isArray(manifest.runtimes))) {
    problems.push('groundworks/skills.json: skills and runtimes must be arrays');
  }
  const legacy = [
    'docs/engineering/framework-adoption.md',
    'scripts/groundworks-controls-adapter.mjs',
    'scripts/groundworks-control-system-adapter.mjs',
  ].filter(present);
  const kit = ['groundworks/skills.json', 'groundworks/contracts.mjs'].filter(present);
  const spec = PACKAGE_NAMES.map((name) => project?.devDependencies?.[name] ?? project?.dependencies?.[name])
    .find((value) => typeof value === 'string') ?? null;
  const known = PACKAGE_NAMES.includes(installed?.name);
  const installedVersion = known ? installed.version ?? null : null;
  if (installed && (!installedVersion || !known)) {
    problems.push('installed groundworks package identity is incomplete or unexpected');
  }
  // A symlinked setup surface needs a person/agent to resolve its ownership.
  // Do not follow it into another project and then recommend writes there.
  for (const file of ['package.json', 'AGENTS.md', 'CLAUDE.md', 'groundworks', 'groundworks/skills.json', '.groundworks', '.agents', '.claude', 'docs']) {
    try {
      if (lstatSync(join(root, file)).isSymbolicLink()) problems.push(`${file}: symlink; resolve ownership before writing`);
    } catch (error) {
      if (error.code !== 'ENOENT') problems.push(`${file}: cannot inspect ownership`);
    }
  }
  const lockfiles = ['package-lock.json', 'npm-shrinkwrap.json', 'pnpm-lock.yaml', 'yarn.lock', 'bun.lock', 'bun.lockb'].filter(present);
  const managers = new Set(lockfiles.map((file) => file.startsWith('pnpm') ? 'pnpm' : file.startsWith('yarn') ? 'yarn' : file.startsWith('bun') ? 'bun' : 'npm'));
  if (managers.size > 1) problems.push('multiple package-manager lockfiles; identify the authoritative one');
  const declaredManager = project?.packageManager?.split?.('@')[0];
  if (declaredManager && managers.size && !managers.has(declaredManager)) {
    problems.push('packageManager disagrees with the lockfile; identify the authoritative manager');
  }
  if (spec && !installed) problems.push('Groundworks is declared but not installed; inspect its lockfile/source before choosing a version');
  const ignored = new Set(['.git', '.DS_Store', '.gitignore', '.gitkeep']);
  const entries = existsSync(root) ? readdirSync(root).filter((name) => !ignored.has(name)) : [];
  let state = entries.length ? 'existing' : 'empty';
  if (kit.length) state = 'kit';
  // Installed and not adopted is the normal next step, not a damaged project.
  // Problems still mean review: two lockfiles and a clean install are different.
  if ((spec || installed) && !kit.length) state = 'installed';
  if (legacy.length || /^0\./.test(installedVersion ?? '')) state = 'legacy';
  if (problems.length) state = 'review';
  const next = {
    empty: 'Initialize the kit after installing the reviewed package in this exact directory.',
    existing: 'Adopt without replacing project work; integrate existing instructions deliberately.',
    installed: 'Groundworks is installed and not yet adopted. Next: adopt it into this project; existing files are kept.',
    kit: 'Compare the installed version and package source, then follow INSTALL.md for update or repair; never infer a downgrade.',
    legacy: 'Follow INSTALL.md legacy migration: map current authority and preserve proof before retiring 0.x routes.',
    review: 'Resolve the listed signals before installation or kit writes; do not treat this as a fresh project.',
  }[state];
  return {
    state, root, requested_version: JSON.parse(readFileSync(join(PACKAGE_DIR, 'package.json'), 'utf8')).version,
    installed_version: installedVersion, package_spec: spec,
    package_manager: project?.packageManager ?? [...managers][0] ?? null,
    lockfiles, kit_signals: kit, legacy_signals: legacy, problems, next,
    preview_tool: inspectPortless(root, project ?? {}),
    limitation: 'Known file signals only; the agent must inspect instructions, version provenance and project scope. This does not prove adoption or readiness.',
  };
}
