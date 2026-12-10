// Project operations return data. They never infer runtime invocation from files.
import fs from 'node:fs';
import { dirname, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { onboarding } from './onboarding.mjs';
import { PACKAGE_DIR, MANIFEST_FILE, RUNTIME_OUTPUT } from './paths.mjs';
import { confinedPath } from './references.mjs';
import { loadManifest, planSkills, listSkills, generateSkills } from './skills.mjs';
import { recordInstallation, planUpdate, applyUpdate, INSTALLATION_FILE } from './reconcile.mjs';
import { loadRegister, contractsStatus } from './contracts.mjs';
import { prepareContext } from './context.mjs';
import { planUpgrade, applyUpgrade, recoverUpgrade, exactPackageVersion } from './operations-upgrade.mjs';
import { setupPortless } from './preview-tools.mjs';

const digest = value => createHash('sha256').update(value).digest('hex');
const result = (data, code = 0) => ({ data: { schema_version: 1, ...data }, code });
function save(root, file, value) {
  const target = confinedPath(root, file);
  fs.mkdirSync(dirname(target), { recursive: true });
  fs.writeFileSync(target, `${JSON.stringify(value, null, 2)}\n`, { flag: 'wx', mode: 0o600 });
}

export function inspectAgent(root, runtime) {
  if (runtime && !Object.hasOwn(RUNTIME_OUTPUT, runtime)) throw new Error('runtime must be codex or claude-code');
  confinedPath(root, MANIFEST_FILE);
  const { manifest, error } = loadManifest(root);
  if (error) return { runtime: runtime ?? null, configured: false, adapters: [], findings: [error], discovery: 'unobserved', invocation: 'unobserved', human_acceptance: 'unobserved' };
  // Validate ownership before the renderer reads a source or generated output.
  for (const output of planSkills(root).outputs) confinedPath(root, output.file);
  const rows = listSkills(root).flatMap(skill => skill.runtimes.filter(row => !runtime || row.runtime === runtime).map(row => ({ name: skill.name, source: skill.source, ...row, error: skill.error })));
  const findings = rows.filter(row => row.state !== 'current' || row.error).map(row => `${row.file}: ${row.error ?? row.state}`);
  if (runtime && !manifest.runtimes.includes(runtime)) findings.push(`${runtime} is not configured in ${MANIFEST_FILE}`);
  if (!rows.length) findings.push('No selected skill adapters are configured.');
  return { runtime: runtime ?? null, configured: runtime ? manifest.runtimes.includes(runtime) : manifest.runtimes.length > 0, adapters: rows, findings, discovery: 'unobserved', invocation: 'unobserved', human_acceptance: 'unobserved', limitation: 'Current adapter bytes establish installation only. Start the named host, explicitly invoke a skill and inspect its actual behavior to establish discovery and invocation.' };
}

export function diagnose(root) {
  const inventory = onboarding(root);
  const findings = inventory.problems.map((message, index) => ({ id: `installation-${index + 1}`, severity: 'error', message, repair: null }));
  const version = JSON.parse(fs.readFileSync(resolve(PACKAGE_DIR, 'package.json'), 'utf8')).version;
  if (Number(process.versions.node.split('.')[0]) < 20) findings.push({ id: 'node-version', severity: 'error', message: 'Groundworks needs Node 20 or newer.', repair: null });
  if (inventory.installed_version && inventory.installed_version !== version) findings.push({ id: 'active-version', severity: 'warning', message: `The running CLI is ${version}; the project package is ${inventory.installed_version}. Invoke the project-local binary before updating.`, repair: null });
  const previewTool = inventory.preview_tool;
  if (previewTool.enabled && previewTool.state !== 'installed') findings.push({ id: 'portless-setup', severity: 'warning', message: `Recommended Portless companion: ${previewTool.state}. Follow docs/groundworks/previews.md; installation does not establish a running preview.`, repair: 'portless', details: previewTool });
  for (const message of previewTool.problems) findings.push({ id: 'portless-configuration', severity: 'warning', message, repair: null });
  let agent;
  try {
    agent = inspectAgent(root);
    for (const row of agent.adapters.filter(row => row.state !== 'current')) findings.push({ id: `${row.state}-adapter:${row.runtime}:${row.name}`, severity: row.state === 'missing' ? 'error' : 'warning', message: `${row.file}: ${row.state === 'drift' ? 'differs from its source; preserve customization and reconcile deliberately' : row.state}`, repair: row.state === 'missing' ? 'missing-adapters' : null });
    if (!agent.configured) findings.push({ id: 'agent-unconfigured', severity: 'warning', message: `No agent runtime is configured. Use init/adopt or deliberately edit ${MANIFEST_FILE}.`, repair: null });
  } catch (error) { findings.push({ id: 'agent-ownership', severity: 'error', message: error.message, repair: null }); }
  try {
    const plan = planUpdate(root);
    const files = plan.files.filter(row => ['create', 'update'].includes(row.action));
    const conflicts = plan.files.filter(row => row.action === 'conflict');
    if (files.length || conflicts.length) findings.push({ id: 'managed-files', severity: 'warning', message: `${files.length} managed files can change; ${conflicts.length} conflicts require reconciliation.`, repair: conflicts.length ? null : 'managed-files', files: files.map(row => ({ file: row.file, action: row.action })), conflicts });
  } catch (error) { findings.push({ id: 'update-unavailable', severity: 'warning', message: error.message, repair: null }); }
  const journalDir = confinedPath(root, '.groundworks/updates/upgrades', { allowDirectory: true });
  if (fs.existsSync(journalDir)) for (const file of fs.readdirSync(journalDir).filter(name => /^[a-f0-9]{64}\.json$/.test(name))) {
    try {
      const journal = JSON.parse(fs.readFileSync(confinedPath(root, `.groundworks/updates/upgrades/${file}`), 'utf8'));
      if (!['complete', 'recovered'].includes(journal.state)) findings.push({ id: `upgrade:${file.slice(0, -5)}`, severity: 'error', message: `Package upgrade stopped at ${journal.state}. Inspect upgrade recover ${file.slice(0, -5)} before further installation.`, repair: null });
    } catch (error) { findings.push({ id: `upgrade:${file}`, severity: 'error', message: error.message, repair: null }); }
  }
  return { type: 'groundworks-diagnosis', root: resolve(root), inventory, active_package: { version, path: PACKAGE_DIR, node: process.version }, agent, findings, healthy: !findings.some(row => row.severity === 'error'), network_access: false };
}

export function repair(root, id, { write = false } = {}) {
  if (id === 'portless') return setupPortless(root, { write });
  if (id === 'missing-adapters') {
    const plan = planSkills(root, { onlyMissing: true });
    const baseline = confinedPath(root, INSTALLATION_FILE);
    if (fs.existsSync(baseline)) {
      const value = JSON.parse(fs.readFileSync(baseline, 'utf8'));
      if (value?.schema_version !== 1 || !value.files || typeof value.files !== 'object' || Array.isArray(value.files) || Object.values(value.files).some(row => !/^[a-f0-9]{64}$/.test(row?.hash) || !['kit', 'skill'].includes(row.kind))) throw new Error('Installation baseline is invalid; inspect it before adapter repair.');
      for (const file of Object.keys(value.files)) confinedPath(root, file);
    }
    for (const item of plan.outputs) confinedPath(root, item.file);
    const data = { type: 'groundworks-repair', repair: id, written: [], files: plan.outputs.map(({ file, content }) => ({ file, action: 'create', hash: digest(content) })), preserves_existing: true };
    if (write) {
      const generated = generateSkills(root, { onlyMissing: true });
      recordInstallation(root, { files: generated.written });
      data.written = generated.written;
    }
    return { ...data, status: write ? 'applied' : 'preview' };
  }
  if (id === 'managed-files') {
    const plan = planUpdate(root);
    return write ? { type: 'groundworks-repair', ...applyUpdate(root, plan) } : { type: 'groundworks-repair', status: 'preview', repair: id, plan };
  }
  throw new Error('repair must be missing-adapters, managed-files or portless; ownership and custom content need deliberate reconciliation');
}

export async function commandOperations(root, command, sub, id, flags = {}) {
  const allowed = command === 'doctor' ? ['json', 'repair', 'write'] : command === 'upgrade' ? sub === 'plan' ? ['json', 'to', 'package', 'output'] : sub === 'recover' ? ['json', 'write'] : ['json'] : sub === 'check' ? ['json'] : ['json', 'task', 'feature', 'file', 'resume', 'max-bytes', 'output'];
  if (Object.keys(flags).some(key => !allowed.includes(key))) return result({ error: 'Unsupported option for this operation.', error_code: 'usage' }, 2);
  try {
    if (command === 'doctor') {
      if (flags.repair && !['missing-adapters', 'managed-files', 'portless'].includes(flags.repair)) return result({ error: '--repair accepts missing-adapters, managed-files or portless.', error_code: 'usage' }, 2);
      if (flags.write && !flags.repair) return result({ error: '--write needs --repair.', error_code: 'usage' }, 2);
      const data = flags.repair ? await repair(root, flags.repair, { write: flags.write }) : diagnose(root);
      return result(data, data.healthy === false || ['blocked', 'failed'].includes(data.status) || data.plan?.files.some(row => row.action === 'conflict') ? 1 : 0);
    }
    if (command === 'upgrade') {
      if (sub === 'plan') {
        if (!exactPackageVersion(flags.to)) return result({ error: 'upgrade plan needs --to <exact-version> (no tags or ranges).', error_code: 'usage' }, 2);
        const data = planUpgrade(root, { version: flags.to, tarball: flags.package });
        if (flags.output) save(root, flags.output, data);
        return result(data);
      }
      if (sub === 'apply' && id) return result(await applyUpgrade(root, JSON.parse(fs.readFileSync(confinedPath(root, id, { mustExist: true }), 'utf8'))));
      if (sub === 'recover' && id) return result(await recoverUpgrade(root, id, { write: flags.write }));
      return result({ error: 'Use upgrade plan --to <version>, apply <plan.json>, or recover <journal-id> [--write].', error_code: 'usage' }, 2);
    }
    if (command === 'agent' && ['check', 'prepare'].includes(sub)) {
      if (id && !Object.hasOwn(RUNTIME_OUTPUT, id)) return result({ error: 'Runtime must be codex or claude-code.', error_code: 'usage' }, 2);
      if (sub === 'prepare' && !id) return result({ error: 'agent prepare needs codex or claude-code.', error_code: 'usage' }, 2);
      let task;
      if (flags.task) {
        task = (await import('./task-environment.mjs')).loadTask(root, flags.task);
        (await import('./task-environment.mjs')).assertTaskWorktree(task);
        root = task.worktree;
        flags = { ...flags, ...(flags.feature ? {} : task.intent.features.length ? { feature: task.intent.features } : {}), ...(flags.resume ? {} : task.intent.resume ? { resume: task.intent.resume } : {}) };
      }
      const integration = inspectAgent(root, id);
      if (sub === 'check') return result({ type: 'groundworks-agent-check', ...integration }, integration.findings.length ? 1 : 0);
      const loaded = await loadRegister(root);
      if (loaded.error) throw new Error(loaded.error);
      const context = prepareContext(root, { contracts: loaded.contracts, ...(task && !flags.feature && !flags.file && !flags.resume ? { changedFrom: task.base_revision } : {}), ...(flags.feature ? { feature: flags.feature } : {}), ...(flags.file ? { files: Array.isArray(flags.file) ? flags.file : [flags.file] } : {}), ...(flags.resume ? { resume: flags.resume } : {}), ...(flags['max-bytes'] !== undefined ? { maxBytes: Number(flags['max-bytes']) } : {}) });
      const status = await contractsStatus(root);
      const selected = new Set([...context.contract_ids, ...context.check_ids]);
      const data = { type: 'groundworks-agent-context', ...(task ? { task } : {}), integration, context, evidence: status.contracts.filter(row => selected.has(row.id)), instructions: 'Read the selected canonical specifications and all named omissions. Preserve unresolved decisions. Use declared checks and target gates, then report the exact evidence and its limits. Adapter files do not prove host discovery or skill invocation.' };
      if (flags.output) save(root, flags.output, { schema_version: 1, ...data });
      return result(data, integration.findings.length || !context.complete ? 1 : 0);
    }
    return result({ error: 'Unknown operation.', error_code: 'usage' }, 2);
  } catch (error) { return result({ error: error.message, error_code: 'operation_failed', ...(error.journal ? { journal: error.journal } : {}) }, 1); }
}
