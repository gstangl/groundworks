// Portless is a project development companion, not a CLI runtime dependency.
// Inspection never runs it. Installation does not start or configure a proxy.
import fs from 'node:fs';
import { dirname, join } from 'node:path';
import { confinedPath } from './references.mjs';

export const PORTLESS_VERSION = '0.15.7';
export const PORTLESS_NODE_MAJOR = 24;
const LOCKFILES = ['package-lock.json', 'npm-shrinkwrap.json', 'pnpm-lock.yaml', 'yarn.lock', 'bun.lock', 'bun.lockb'];
const proof = 'Local package and executable only; proxy configuration, served worktree, application behavior and backend isolation remain unobserved.';

export function inspectPortless(root, project = {}, { nodeVersion = process.versions.node } = {}) {
  const enabled = project.groundworks?.portless !== false;
  const problems = [];
  if (project.groundworks?.portless !== undefined && typeof project.groundworks.portless !== 'boolean') problems.push('groundworks.portless must be true or false; false records an explicit opt-out.');
  const declared = project.devDependencies?.portless ?? project.dependencies?.portless ?? project.optionalDependencies?.portless ?? null;
  let installed = null;
  let executable = null;
  const metadata = join(root, 'node_modules/portless/package.json');
  if (fs.existsSync(metadata)) {
    try {
      const value = JSON.parse(fs.readFileSync(metadata, 'utf8'));
      if (value.name !== 'portless' || !/^\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(value.version ?? '')) throw new Error('unexpected package identity');
      const bin = typeof value.bin === 'string' ? value.bin : value.bin?.portless;
      if (typeof bin !== 'string' || !/^(?:\.\/)?[\w./-]+$/.test(bin) || bin.split('/').includes('..')) throw new Error('unexpected executable path');
      executable = join(root, 'node_modules/portless', bin);
      if (!fs.existsSync(executable) || !fs.statSync(executable).isFile()) throw new Error('executable is missing');
      installed = value;
    } catch (error) { problems.push(`Local Portless: ${error.message}`); }
  }
  const nodeMajor = Number(nodeVersion.split('.')[0]);
  // Only the upstream minimum-major format is evaluated; unknown engine
  // expressions require deliberate review rather than guessed compatibility.
  const minimum = installed ? installed.engines?.node?.match(/^>=\s*(\d+)(?:\.0(?:\.0)?)?$/)?.[1] : PORTLESS_NODE_MAJOR;
  const compatible = minimum === undefined ? null : nodeMajor >= Number(minimum);
  return {
    enabled, recommended_version: PORTLESS_VERSION, default_node_minimum: PORTLESS_NODE_MAJOR,
    declared_spec: declared, installed_version: installed?.version ?? null,
    executable: installed ? executable : null, node_compatible: compatible,
    state: !enabled ? 'disabled' : problems.length ? 'review' : installed && !declared ? 'unmanaged' : installed ? compatible === false ? 'incompatible' : compatible === null ? 'review' : 'installed' : declared ? 'restore' : compatible ? 'missing' : 'incompatible',
    problems, proof_boundary: proof,
  };
}

export function planPortless(root, { nodeVersion = process.versions.node } = {}) {
  if (fs.lstatSync(root).isSymbolicLink()) throw new Error('Project root is a symlink; resolve ownership before companion installation.');
  root = fs.realpathSync(root);
  const projectFile = confinedPath(root, 'package.json', { mustExist: true });
  const project = JSON.parse(fs.readFileSync(projectFile, 'utf8'));
  if (!project || typeof project !== 'object' || Array.isArray(project)) throw new Error('package.json must contain a project object.');
  const tool = inspectPortless(root, project, { nodeVersion });
  const plan = { type: 'groundworks-preview-tool-setup', root, repair: 'portless', status: 'preview', action: 'none', tool, command: null, problems: [...tool.problems], proof_boundary: proof };
  if (!tool.enabled && !plan.problems.length) return { ...plan, status: 'skipped' };
  if (tool.state === 'installed') return { ...plan, status: 'unchanged' };
  if (tool.declared_spec) plan.problems.push('Preserve the existing Portless selection. Restore dependencies with the project package manager, then verify its executable and Node compatibility.');
  if (tool.state === 'unmanaged') plan.problems.push('Portless is installed without a direct declaration; reconcile its project ownership before changing dependencies.');
  if (tool.node_compatible !== true) plan.problems.push(`The default Portless ${PORTLESS_VERSION} needs Node ${PORTLESS_NODE_MAJOR}+. Use a compatible runtime or record groundworks.portless: false; Groundworks still supports Node 20+.`);
  for (const file of ['node_modules', '.npmrc', ...LOCKFILES]) confinedPath(root, file, { allowDirectory: file === 'node_modules' });
  const locks = LOCKFILES.filter(file => fs.existsSync(join(root, file)));
  const manager = project.packageManager?.split('@')[0];
  if ((manager && manager !== 'npm') || locks.some(file => !['package-lock.json', 'npm-shrinkwrap.json'].includes(file))) plan.problems.push('The automatic Portless repair supports npm-owned projects only. Keep the established package manager and lockfile; install an exact local dev dependency through that manager.');
  // npm workspace members use a parent lockfile. Refuse to mutate it from a
  // target that has not been established as the installation root.
  for (let parent = dirname(root); parent !== dirname(parent); parent = dirname(parent)) {
    if (fs.existsSync(join(parent, 'package.json'))) {
      try {
        if (JSON.parse(fs.readFileSync(join(parent, 'package.json'), 'utf8')).workspaces) plan.problems.push('This target is below a workspace root; install the companion deliberately at the established workspace root.');
      } catch { plan.problems.push('Cannot inspect ancestor package ownership.'); }
      break;
    }
  }
  if (plan.problems.length) return { ...plan, status: 'blocked' };
  return { ...plan, action: 'install', command: { executable: process.platform === 'win32' ? 'npm.cmd' : 'npm', args: ['install', '--prefix', root, '--global=false', '--save-dev', '--save-exact', '--ignore-scripts', '--no-audit', '--no-fund', `portless@${PORTLESS_VERSION}`] } };
}

export async function setupPortless(root, { write = false, nodeVersion = process.versions.node, run } = {}) {
  const plan = planPortless(root, { nodeVersion });
  if (!write || plan.action !== 'install') return plan;
  run ??= (await import('./operations-upgrade.mjs')).runOperation;
  const installation = await run(plan.command.executable, plan.command.args, { cwd: plan.root, timeout: 120000 });
  if (installation.code !== 0 || installation.timed_out) return { ...plan, status: 'failed', installation, problems: ['Portless package installation failed. Inspect the project diff and package-manager output before retrying; partial package and lockfile changes may remain.'] };
  const project = JSON.parse(fs.readFileSync(confinedPath(plan.root, 'package.json', { mustExist: true }), 'utf8'));
  const tool = inspectPortless(plan.root, project, { nodeVersion });
  if (!tool.enabled || tool.state !== 'installed' || tool.installed_version !== PORTLESS_VERSION || project.devDependencies?.portless !== PORTLESS_VERSION) return { ...plan, status: 'failed', tool, installation, problems: ['The package manager returned success but the expected exact Portless dev dependency and executable were not installed. Inspect package.json, the lockfile and node_modules before retrying.'] };
  const verification = await run(process.execPath, [tool.executable, '--version'], { cwd: plan.root, timeout: 10000 });
  if (verification.code !== 0 || verification.timed_out || verification.stdout.trim() !== PORTLESS_VERSION) return { ...plan, status: 'failed', tool, installation, verification, problems: ['The installed Portless executable did not report the expected version. Proxy and preview readiness remain unverified.'] };
  return { ...plan, status: 'installed', tool, installation, verification };
}
