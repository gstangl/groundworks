// Advisory release discovery. No project writes, package installation, remote
// instructions or project data in requests. Network/cache failures are not gates.
import { mkdirSync, readFileSync, realpathSync, writeFileSync, constants } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import { spawnSync } from 'node:child_process';

const REPOSITORY = 'gstangl/groundworks';
const WEB = `https://github.com/${REPOSITORY}`;
const DAY = 86400000;
const TIMEOUT = 3000;
const UNAVAILABLE = 'Release check unavailable (offline, timeout, access or API response). No update was installed; retry with groundworks update.';

// SemVer 2.0 precedence without a runtime dependency. Numeric identifiers use
// BigInt so unusually large versions cannot compare equal by rounding.
function parseVersion(value) {
  if (typeof value !== 'string' || value.length > 200) return null;
  const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/.exec(value);
  if (!match) return null;
  const pre = match[4]?.split('.') ?? [];
  if (pre.some((part) => /^\d+$/.test(part) && part.length > 1 && part.startsWith('0'))) return null;
  return { core: match.slice(1, 4).map(BigInt), pre };
}

const compare = (a, b) => a === b ? 0 : a > b ? 1 : -1;

export function compareVersions(a, b) {
  const left = parseVersion(a);
  const right = parseVersion(b);
  if (!left || !right) return null;
  for (let i = 0; i < 3; i++) {
    const order = compare(left.core[i], right.core[i]);
    if (order) return order;
  }
  if (!left.pre.length || !right.pre.length) return compare(Number(!left.pre.length), Number(!right.pre.length));
  for (let i = 0; i < Math.max(left.pre.length, right.pre.length); i++) {
    const x = left.pre[i]; const y = right.pre[i];
    if (x === y) continue;
    if (x === undefined || y === undefined) return x === undefined ? -1 : 1;
    const nx = /^\d+$/.test(x); const ny = /^\d+$/.test(y);
    if (nx !== ny) return nx ? -1 : 1;
    return nx ? compare(BigInt(x), BigInt(y)) : compare(x, y);
  }
  return 0;
}

function channelFor(version, channel) {
  const selected = channel ?? (parseVersion(version)?.pre.length ? 'beta' : 'stable');
  if (!['stable', 'beta'].includes(selected)) throw new Error('channel must be stable or beta');
  return selected;
}

// Cache only validated metadata, not release bodies, supplied URLs or errors.
function normalize(releases) {
  if (!Array.isArray(releases) || releases.some((item) => !item || typeof item !== 'object' || Array.isArray(item))) {
    throw new Error('invalid release response');
  }
  return releases.flatMap((item) => {
    const version = typeof item.tag_name === 'string' && item.tag_name.startsWith('v') ? item.tag_name.slice(1) : null;
    const parsed = parseVersion(version);
    if (!parsed || parsed.core[0] < 1n || item.draft !== false || typeof item.prerelease !== 'boolean') return [];
    return [{ tag_name: item.tag_name, draft: false, prerelease: item.prerelease || parsed.pre.length > 0 }];
  });
}

export function selectRelease(releases, channel) {
  channelFor(null, channel);
  const eligible = normalize(releases).filter((item) => channel === 'beta' || !item.prerelease);
  eligible.sort((a, b) => compareVersions(b.tag_name.slice(1), a.tag_name.slice(1)));
  if (!eligible.length) return null;
  const tag = eligible[0].tag_name;
  return {
    version: tag.slice(1), tag,
    release_url: `${WEB}/releases/tag/${encodeURIComponent(tag)}`,
    install_url: `${WEB}/blob/${encodeURIComponent(tag)}/INSTALL.md`,
  };
}

export async function fetchReleases({ exec = spawnSync, fetcher = globalThis.fetch, env = process.env } = {}) {
  const deadline = Date.now() + TIMEOUT;
  const remaining = () => {
    const ms = deadline - Date.now();
    if (ms <= 0) throw new Error('release check timeout');
    return ms;
  };
  const all = [];
  let publicOnly = false;
  // Exhaust the list, not just its date-ordered first page. A bounded truncated
  // scan is unavailable rather than a false claim that the project is current.
  for (let page = 1; page <= 5; page++) {
    const path = `repos/${REPOSITORY}/releases?per_page=100&page=${page}`;
    let rows;
    if (!publicOnly) {
      const result = exec('gh', ['api', '--hostname', 'github.com', '-H', 'Accept: application/vnd.github+json', path], {
        encoding: 'utf8', timeout: remaining(), maxBuffer: 4 * 1024 * 1024,
        windowsHide: true,
        env: { ...env, GH_DEBUG: '', GH_PROMPT_DISABLED: '1', GH_PAGER: '' },
      });
      if (result.status === 0) rows = JSON.parse(result.stdout);
      else publicOnly = true;
    }
    if (publicOnly) {
      const response = await fetcher(`https://api.github.com/${path}`, {
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'groundworks-release-check' },
        redirect: 'error', signal: AbortSignal.timeout(remaining()),
      });
      if (!response.ok) throw new Error('release API unavailable');
      rows = await response.json();
    }
    if (!Array.isArray(rows)) throw new Error('invalid release response');
    all.push(...rows);
    if (rows.length < 100) return all;
  }
  throw new Error('release pagination limit');
}

function cachePath(env) {
  const base = env.XDG_CACHE_HOME && isAbsolute(env.XDG_CACHE_HOME) ? env.XDG_CACHE_HOME : join(homedir(), '.cache');
  return join(base, 'groundworks', 'releases-v1.json');
}

function readCache(file, now) {
  try {
    const item = JSON.parse(readFileSync(file, 'utf8'));
    if (item.schema !== 1 || item.repository !== REPOSITORY || !Number.isFinite(item.checked_at) ||
        item.checked_at > now || now - item.checked_at >= DAY) return null;
    if (item.unavailable === true) return { checked_at: item.checked_at, unavailable: true };
    return { checked_at: item.checked_at, releases: normalize(item.releases) };
  } catch { return null; }
}

function writeCache(file, item) {
  try {
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    writeFileSync(file, JSON.stringify({ schema: 1, repository: REPOSITORY, ...item }), {
      mode: 0o600, flag: constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | (constants.O_NOFOLLOW ?? 0),
    });
  } catch { /* Cache permissions and read-only homes must not block work. */ }
}

export async function checkUpdates(version, {
  channel, refresh = false, disabled = false, env = process.env,
  now = Date.now(), cacheFile = cachePath(env), load = () => fetchReleases({ env }),
} = {}) {
  const selected = channelFor(version, channel);
  const result = { repository: REPOSITORY, current_version: version, channel: selected, state: 'skipped', cached: false };
  if (disabled || env.GROUNDWORKS_NO_UPDATE_CHECK === '1' ||
      (!refresh && [env.CI, env.GITHUB_ACTIONS, env.GITLAB_CI].some((value) => value && value !== 'false' && value !== '0'))) {
    return { ...result, message: 'Update check disabled; no network or cache access.' };
  }
  if (!parseVersion(version)) return { ...result, state: 'unknown-version', message: 'Installed Groundworks version is unknown. Inspect the project package and source before choosing an update; use the README installation prompt for older clients.' };
  let record = refresh ? null : readCache(cacheFile, now);
  result.cached = record !== null;
  if (!record) {
    try { record = { checked_at: now, releases: normalize(await load()) }; }
    catch { record = { checked_at: now, unavailable: true }; }
    writeCache(cacheFile, record);
  }
  result.checked_at = new Date(record.checked_at).toISOString();
  if (record.unavailable) return { ...result, state: 'unavailable', message: UNAVAILABLE };
  const target = selectRelease(record.releases, selected);
  if (!target) return { ...result, state: 'no-release', message: `No published 1.x-or-newer release found in the ${selected} channel. No version change proposed.` };
  const order = compareVersions(target.version, version);
  result.state = order > 0 ? 'available' : order < 0 ? 'ahead' : 'current';
  result.target = target;
  result.major_change = parseVersion(target.version).core[0] > parseVersion(version).core[0];
  result.message = order > 0
    ? `Groundworks ${target.version} available (installed ${version}). Ask your agent: "Update Groundworks". No update installed.`
    : order < 0 ? `Installed ${version} is newer than published ${target.version}; do not downgrade.`
      : `Groundworks ${version} is current in the ${selected} channel.`;
  return result;
}

export function updateText(result, { detailed = false } = {}) {
  const lines = [result.message + (result.cached ? ` (cached ${result.checked_at})` : '')];
  if (detailed && result.target) {
    lines.push(`Release: ${result.target.release_url}`);
    if (result.state === 'available') {
      lines.push(`Agent entry: ${result.target.install_url}`,
        'This preview only discovers an update. On an authorized update request, follow that exact release entry; preserve project work and the package manager, review migrations and run checks.');
      if (result.major_change) lines.push('Major-version change: resolve consequential migration decisions before installing.');
    }
  }
  return lines.join('\n');
}

// A Homebrew installation sets GROUNDWORKS_INSTALL_SOURCE in its wrapper; the
// Cellar path covers a wrapper started without it.
export function installedByHomebrew(env = process.env, packageDir = fileURLToPath(new URL('..', import.meta.url))) {
  if (env.GROUNDWORKS_INSTALL_SOURCE === 'homebrew') return true;
  try { return /\/Cellar\/groundworks\//.test(realpathSync(packageDir)); } catch { return false; }
}

export function cliUpdateText(result) {
  return `Groundworks ${result.target.version} available for this command (installed ${result.current_version}). Run: brew upgrade groundworks`;
}
