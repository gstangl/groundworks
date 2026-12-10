// One proof host per repository: a GitHub self-hosted runner that checks every
// merge in the background. GitHub's queue gives each
// job to one runner; this module keeps a second machine from accepting jobs.
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, hostname } from 'node:os';
import { join, resolve, sep } from 'node:path';

export const PROOF_LABEL = 'groundworks-proof';
const RELEASE = 'repos/actions/runner/releases/latest';

export function runnerPlatform(platform = process.platform, arch = process.arch) {
  const system = { darwin: 'osx', linux: 'linux' }[platform];
  const cpu = { arm64: 'arm64', x64: 'x64' }[arch];
  if (!system || !cpu) throw new Error(`No supported runner package for ${platform}/${arch}; a proof host runs macOS or Linux on x64 or arm64.`);
  return `${system}-${cpu}`;
}

/** The official package for this platform with the SHA-256 its release notes publish. */
export function releasePackage(release, platformId) {
  const version = String(release.tag_name ?? '').replace(/^v/, '');
  const name = `actions-runner-${platformId}-${version}.tar.gz`;
  const asset = (release.assets ?? []).find(item => item.name === name);
  if (!version || !asset) throw new Error(`The runner release ${release.tag_name ?? '(unknown)'} has no package ${name}; nothing was downloaded.`);
  const published = new RegExp(`<!-- BEGIN SHA ${platformId} -->([0-9a-f]{64})<!-- END SHA ${platformId} -->`).exec(release.body ?? '');
  if (!published) throw new Error(`The runner release ${release.tag_name} publishes no SHA-256 for ${platformId}; nothing was downloaded.`);
  const digest = /^sha256:([0-9a-f]{64})$/.exec(asset.digest ?? '')?.[1] ?? null;
  if (digest && digest !== published[1]) throw new Error(`The runner release ${release.tag_name} names two different SHA-256 values for ${name}; nothing was downloaded.`);
  return { version, name, url: asset.browser_download_url, sha256: published[1] };
}

/** Whether this machine may become the proof host, and which runners it would replace.
 * Only the runner this machine registered (its local agent id) counts as itself; a
 * runner that merely shares the name is another machine. */
export function installDecision({ runners, label = PROOF_LABEL, name, replace = false, ownId = null }) {
  const carrying = runners.filter(runner => (runner.labels ?? []).some(item => item.name === label));
  const others = carrying.filter(runner => ownId === null || runner.id !== ownId);
  if (others.length && !replace) {
    const named = others.map(runner => `${runner.name} (${runner.status})`).join(', ');
    return { allowed: false, others, reason: `${named} is already registered as proof host with label ${label}. Run groundworks runner install --replace --write to move the proof host to ${name}.` };
  }
  return { allowed: true, others, registered: carrying.find(runner => ownId !== null && runner.id === ownId) ?? null };
}

const slug = value => String(value).toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');
// GitHub owners: letters, digits and inner hyphens; repository names: letters, digits, . _ -
const OWNER = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const NAME = /^[A-Za-z0-9._-]{1,100}$/;
export function checkRepository(repo) {
  const [owner, name, extra] = String(repo).split('/');
  if (extra !== undefined || !OWNER.test(owner ?? '') || !NAME.test(name ?? '') || name === '.' || name === '..') throw new Error(`--repo needs a GitHub owner/name, not ${repo}`);
  return `${owner}/${name}`;
}
/** owner.name: owners never contain a dot, so two repositories never share a folder. */
export function runnerDir(home, repo) {
  const [owner, name] = checkRepository(repo).toLowerCase().split('/');
  const root = resolve(home, '.groundworks', 'runners');
  const dir = resolve(root, `${owner}.${name}`);
  if (!dir.startsWith(root + sep)) throw new Error(`Refusing runner folder outside ${root}: ${dir}`);
  return dir;
}
export const machineName = value => slug(String(value).replace(/\.local$/, '')) || 'proof-host';
const quote = value => `'${String(value).replaceAll("'", "'\\''")}'`;

function realDeps() {
  const run = (command, args, options = {}) => spawnSync(command, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, ...options });
  return {
    gh: (args, options = {}) => run('gh', args, options),
    run,
    download: async url => {
      const response = await fetch(url);
      if (!response.ok) throw new Error(`Download of ${url} failed with HTTP ${response.status}.`);
      return Buffer.from(await response.arrayBuffer());
    },
    sleep: ms => new Promise(done => setTimeout(done, ms)),
    home: homedir(), host: hostname(), platform: process.platform, arch: process.arch,
  };
}

function ghJson(deps, args, root) {
  const result = deps.gh(args, { cwd: root });
  if (result.status !== 0) throw new Error(`gh ${args.filter(arg => !arg.startsWith('-')).slice(0, 2).join(' ')} failed: ${(result.stderr || result.stdout || '').trim() || `exit ${result.status}`}`);
  return JSON.parse(result.stdout);
}

function repository(root, options, deps) {
  return checkRepository(options.repo ?? ghJson(deps, ['repo', 'view', '--json', 'nameWithOwner'], root).nameWithOwner);
}

function pages(deps, path, root) {
  const all = [];
  // a personal account has no organization runners: an empty list, not a hidden one
  for (let page = 1; ; page += 1) {
    const batch = ghJson(deps, ['api', `${path}?per_page=100&page=${page}`], root).runners ?? [];
    all.push(...batch);
    if (batch.length < 100) return all;
  }
}
/** Repository runners, plus organization runners when the session may read them. */
function listRunners(deps, repo, root) {
  const runners = pages(deps, `repos/${repo}/actions/runners`, root).map(runner => ({ ...runner, scope: 'repository' }));
  let organization = null;
  try { organization = pages(deps, `orgs/${repo.split('/')[0]}/actions/runners`, root).map(runner => ({ ...runner, scope: 'organization' })); } catch (error) { organization = /HTTP 404|Not Found/.test(error.message) ? [] : null; }
  // an organization runner may serve every repository, so its label counts as well
  return { runners: [...runners, ...(organization ?? []).filter(runner => !runners.some(item => item.id === runner.id))], organizationVisible: organization !== null };
}
const token = (deps, repo, kind, root) => ghJson(deps, ['api', '-X', 'POST', `repos/${repo}/actions/runners/${kind}`], root).token;
// the runner reads ACTIONS_RUNNER_INPUT_TOKEN, so the token never appears in the process list
const withToken = secret => ({ env: { ...process.env, ACTIONS_RUNNER_INPUT_TOKEN: secret } });
const redact = (text, secret) => (secret ? String(text ?? '').replaceAll(secret, '***') : String(text ?? '')).trim();
const ORG_HIDDEN = 'Organization runners could not be read (the gh session needs admin:org); a proof host registered there is not shown.';

function localInstall(dir) {
  if (!existsSync(join(dir, '.runner'))) return null;
  try { return JSON.parse(readFileSync(join(dir, '.runner'), 'utf8').replace(/^﻿/, '')); } catch { return {}; }
}

const carries = (runner, label) => (runner.labels ?? []).some(item => item.name === label);
function describe(runners, label) {
  if (!runners.length) return ['No runner is registered.'];
  return runners.map(runner => `${runner.name}: ${runner.status}${runner.busy ? ', busy' : ''} (${runner.os ?? 'unknown system'}, ${runner.scope}; labels ${(runner.labels ?? []).map(item => item.name).join(', ')})${carries(runner, label) ? ' — proof host' : ''}`);
}

async function status(root, options, deps) {
  const repo = repository(root, options, deps);
  const label = options.label ?? PROOF_LABEL;
  const { runners, organizationVisible } = listRunners(deps, repo, root);
  const local = localInstall(runnerDir(deps.home, repo));
  const carrying = runners.filter(runner => carries(runner, label));
  const text = [`Runners for ${repo} (proof label ${label}):`, ...describe(runners, label).map(line => `  ${line}`),
    local ? `This machine has a local runner installation: ${local.agentName ?? 'unnamed'}.` : 'This machine has no local runner installation.'];
  if (!organizationVisible) text.push(ORG_HIDDEN);
  if (carrying.length > 1) text.push(`Warning: ${carrying.length} runners carry ${label}; keep one with groundworks runner install --replace --write on the intended machine.`);
  return { code: 0, data: { repository: repo, label, runners: runners.map(({ id, name, status: state, busy, os, scope, labels }) => ({ id, name, status: state, busy, os, scope, labels: (labels ?? []).map(item => item.name), proof_host: carries({ labels }, label) })), organization_runners_visible: organizationVisible, local_installation: local?.agentName ?? null, text: text.join('\n') } };
}

async function takeOver(deps, repo, root, ownId, name, others) {
  // the new host must be online before the old one stops accepting jobs
  let fresh = [], online = false;
  for (let attempt = 0; attempt < 12 && !online; attempt += 1) {
    fresh = listRunners(deps, repo, root).runners;
    online = fresh.some(runner => runner.id === ownId && runner.status === 'online');
    if (!online) await deps.sleep(5000);
  }
  if (!online) return { online, removed: [], kept: others.map(runner => ({ name: runner.name, reason: `${name} is not online yet` })) };
  const removed = [], kept = [], adopted = [];
  for (const before of others) {
    // the runner's own --replace took over a same-named registration: that is now this machine
    if (before.id === ownId) { adopted.push(before.name); continue; }
    // busy state from now, not from before the download and the wait
    const runner = fresh.find(item => item.id === before.id);
    if (!runner) { removed.push(before.name); continue; }
    if (runner.busy) { kept.push({ name: runner.name, reason: 'busy with a job' }); continue; }
    if (runner.scope === 'organization') { kept.push({ name: runner.name, reason: 'organization runner; remove it in the organization settings' }); continue; }
    const result = deps.gh(['api', '-X', 'DELETE', `repos/${repo}/actions/runners/${runner.id}`], { cwd: root });
    if (result.status === 0) removed.push(runner.name); else kept.push({ name: runner.name, reason: (result.stderr || result.stdout || '').trim() || `exit ${result.status}` });
  }
  return { online, removed, kept, adopted };
}

async function install(root, options, deps) {
  const repo = repository(root, options, deps);
  const label = options.label ?? PROOF_LABEL;
  const name = machineName(options.name ?? deps.host);
  const dir = runnerDir(deps.home, repo);
  const platformId = runnerPlatform(deps.platform, deps.arch);
  const info = ghJson(deps, ['api', `repos/${repo}`], root);
  if (!info.private) throw new Error(`${repo} is public. A proof host serves only private repositories, because pull requests from forks could run code on this machine.`);
  const { runners, organizationVisible } = listRunners(deps, repo, root);
  const local = localInstall(dir);
  const decision = installDecision({ runners, label, name, replace: Boolean(options.replace), ownId: local?.agentId ?? null });
  if (!decision.allowed) return { code: 1, data: { repository: repo, label, name, installed: false, text: `Nothing was installed. ${decision.reason}` } };
  if (local && !options.replace) return { code: 1, data: { repository: repo, label, name, installed: false, text: `This machine already has a runner installation for ${repo} in ${dir}. Run groundworks runner remove --write first, or --replace to take over the proof host.` } };
  const release = ghJson(deps, ['api', RELEASE], root);
  const pkg = releasePackage(release, platformId);
  const plan = [`Repository: ${repo} (private)`, `Machine: ${name}`, `Label: ${label}`, `Runner: ${pkg.version} for ${platformId}`, `Folder: ${dir}`,
    decision.others.length ? `Replaces: ${decision.others.map(runner => runner.name).join(', ')}` : 'Replaces: nothing', ...(organizationVisible ? [] : [ORG_HIDDEN])];
  if (!options.write) return { code: 0, data: { repository: repo, label, name, version: pkg.version, folder: dir, replaces: decision.others.map(runner => runner.name), installed: false, text: [...plan, 'Preview only; add --write to install.'].join('\n') } };

  const notes = [];
  if (!local) {
    const bytes = await deps.download(pkg.url);
    const actual = createHash('sha256').update(bytes).digest('hex');
    if (actual !== pkg.sha256) throw new Error(`SHA-256 mismatch for ${pkg.name}: published ${pkg.sha256}, downloaded ${actual}. Nothing was extracted or registered.`);
    mkdirSync(dir, { recursive: true });
    const archive = join(dir, pkg.name);
    writeFileSync(archive, bytes);
    const extracted = deps.run('tar', ['-xzf', pkg.name], { cwd: dir });
    rmSync(archive, { force: true });
    if (extracted.status !== 0) throw new Error(`Extraction failed in ${dir}: ${(extracted.stderr || '').trim()}`);
    const secret = token(deps, repo, 'registration-token', root);
    // --replace only on the owner's explicit takeover: it would silently take over a same-named runner
    const configured = deps.run('./config.sh', ['--unattended', '--url', `https://github.com/${repo}`, '--name', name, '--labels', label, '--work', '_work', ...(options.replace ? ['--replace'] : [])], { cwd: dir, ...withToken(secret) });
    if (configured.status !== 0) throw new Error(`Runner registration failed: ${redact(configured.stderr || configured.stdout, secret) || `exit ${configured.status}`}. The files remain in ${dir}; groundworks runner remove --write cleans up.`);
    if (deps.platform === 'darwin') {
      for (const step of ['install', 'start']) {
        const service = deps.run('./svc.sh', [step], { cwd: dir });
        if (service.status !== 0) throw new Error(`The runner service did not ${step}: ${(service.stderr || service.stdout || '').trim()}`);
      }
      notes.push('The runner runs as a background service of this user.');
    } else notes.push(`Start the service with: cd ${quote(dir)} && sudo ./svc.sh install "$USER" && sudo ./svc.sh start`);
  } else notes.push(`The local installation in ${dir} is kept.`);

  const ownId = localInstall(dir)?.agentId ?? null;
  let takeover = null;
  if (decision.others.length && deps.platform !== 'darwin' && !local) {
    notes.push('After the service has started, run groundworks runner install --replace --write again; it then deregisters the former host.');
    takeover = { removed: [], kept: decision.others.map(runner => ({ name: runner.name, reason: 'the new service is not started yet' })) };
  } else if (decision.others.length) {
    try { takeover = await takeOver(deps, repo, root, ownId, name, decision.others); } catch (error) {
      takeover = { removed: [], kept: decision.others.map(runner => ({ name: runner.name, reason: `GitHub could not be read: ${error.message}` })) };
    }
    if (takeover.adopted?.length) notes.push(`This machine took over the registration named ${takeover.adopted.join(', ')}; the machine that used it no longer receives jobs and should run groundworks runner remove --write.`);
    if (takeover.removed.length) notes.push(`Deregistered at GitHub: ${takeover.removed.join(', ')}. On ${takeover.removed.length > 1 ? 'those machines' : 'that machine'} run groundworks runner remove --write to stop the local service.`);
    for (const item of takeover.kept) notes.push(`Still registered: ${item.name} (${item.reason}). Run groundworks runner install --replace --write again when it is free.`);
  }
  // two machines installing at the same moment both pass the first check; look again
  let after = [];
  try { after = listRunners(deps, repo, root).runners.filter(runner => carries(runner, label) && runner.id !== ownId && !decision.others.some(item => item.id === runner.id)); } catch (error) { notes.push(`The second check could not read GitHub (${error.message}); run groundworks runner status.`); }
  if (after.length) notes.push(`Warning: ${after.map(runner => runner.name).join(', ')} registered with ${label} meanwhile; two proof hosts are active. Keep one with groundworks runner install --replace --write.`);
  const code = takeover?.kept.length || after.length ? 1 : 0;
  return { code, data: { repository: repo, label, name, version: pkg.version, folder: dir, installed: true, replaced: takeover?.removed ?? [], still_registered: takeover?.kept ?? [], text: [...plan, ...notes].join('\n') } };
}

async function remove(root, options, deps) {
  const repo = repository(root, options, deps);
  const dir = runnerDir(deps.home, repo);
  const local = localInstall(dir);
  if (!local && !existsSync(dir)) return { code: 0, data: { repository: repo, removed: false, text: `This machine has no runner installation for ${repo}.` } };
  if (!options.write) return { code: 0, data: { repository: repo, folder: dir, removed: false, text: `Would stop the service, deregister ${local?.agentName ?? 'this runner'} at GitHub and delete ${dir}. Preview only; add --write to remove.` } };
  const notes = [];
  if (deps.platform === 'darwin' && existsSync(join(dir, 'svc.sh'))) {
    for (const step of ['stop', 'uninstall']) {
      const service = deps.run('./svc.sh', [step], { cwd: dir });
      if (service.status !== 0) notes.push(`Service ${step}: ${(service.stderr || service.stdout || '').trim() || `exit ${service.status}`}`);
    }
  } else if (deps.platform !== 'darwin') notes.push(`Stop the service first if it runs: cd ${quote(dir)} && sudo ./svc.sh stop && sudo ./svc.sh uninstall`);
  let stillRegistered = null;
  if (local) {
    const label = local.agentName ?? 'this runner';
    let secret = null;
    try { secret = token(deps, repo, 'remove-token', root); } catch (error) { notes.push(`No removal token: ${error.message}`); }
    const deregistered = secret ? deps.run('./config.sh', ['remove'], { cwd: dir, ...withToken(secret) }) : { status: 1 };
    if (deregistered.status === 0) notes.push(`Deregistered ${label} at GitHub.`);
    else {
      // say what GitHub actually knows, and deregister through the API when the runner script could not
      let known = null;
      if (local.agentId === undefined) { stillRegistered = { name: label, reason: 'the local runner file names no agent id' }; notes.push(`Could not tell whether ${label} is still registered; check groundworks runner status.`); }
      else try { known = listRunners(deps, repo, root).runners.find(runner => runner.id === local.agentId) ?? null; } catch (error) { notes.push(`Could not read GitHub's runners: ${error.message}`); stillRegistered = { name: label, reason: 'unknown' }; }
      if (known === null && !stillRegistered) notes.push(`GitHub had already deregistered ${label}.`);
      else if (known) {
        const deleted = deps.gh(['api', '-X', 'DELETE', `repos/${repo}/actions/runners/${known.id}`], { cwd: root });
        if (deleted.status === 0) notes.push(`Deregistered ${label} at GitHub through the API.`);
        else { stillRegistered = { name: label, reason: (deleted.stderr || deleted.stdout || '').trim() || `exit ${deleted.status}` }; notes.push(`${label} is still registered at GitHub (${stillRegistered.reason}); remove it in the repository's runner settings.`); }
      }
    }
  }
  rmSync(dir, { recursive: true, force: true });
  notes.push(`Deleted ${dir}.`);
  return { code: stillRegistered ? 1 : 0, data: { repository: repo, folder: dir, removed: true, still_registered: stillRegistered, text: notes.join('\n') } };
}

export async function runnerCommand(root, sub, options = {}, deps = realDeps()) {
  if (sub === 'status') return status(root, options, deps);
  if (sub === 'install') return install(root, options, deps);
  if (sub === 'remove') return remove(root, options, deps);
  throw new Error('Use groundworks runner status|install|remove');
}

export const commandRunner = (root, command, sub, id, options) => runnerCommand(root, sub, options);
