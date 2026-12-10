// Obtain and inspect exact package bytes before touching the installed package.
// A release checksum detects drift; it is not independent publisher authentication.
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { PACKAGE_NAME } from './paths.mjs';
import { confinedPath } from './references.mjs';
import { exactPackageVersion, inspectTarball, runOperation } from './operations-upgrade.mjs';

const REPOSITORY = 'gstangl/groundworks';
const REGISTRY = 'https://npm.pkg.github.com';
const PACKAGE_LIMIT = 64 * 1024 * 1024;
const METADATA_LIMIT = 1024 * 1024;
const CHECKSUM_LIMIT = 128 * 1024;
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

async function availableRun(run, command, args, options) {
  try {
    const result = await run(command, args, options);
    return result.code === 0 && !result.timed_out ? result : null;
  } catch { return null; } // Transport and authentication details may contain secrets.
}
function regularBytes(directory, filename, limit) {
  const path = confinedPath(directory, filename, { mustExist: true });
  if (fs.statSync(path).size > limit) throw new Error(`Downloaded ${filename} exceeds its size limit.`);
  const bytes = fs.readFileSync(path);
  if (bytes.length > limit) throw new Error(`Downloaded ${filename} exceeds its size limit.`);
  return bytes;
}
function parseMetadata(output, label) {
  if (typeof output !== 'string' || Buffer.byteLength(output) > METADATA_LIMIT) throw new Error(`${label} metadata exceeds its size limit.`);
  try { return JSON.parse(output); }
  catch { throw new Error(`${label} returned invalid package metadata.`); }
}
function releaseAsset(metadata, name, limit) {
  const matches = metadata.assets.filter(asset => asset?.name === name);
  if (matches.length > 1) throw new Error(`Release has duplicate ${name} assets.`);
  if (!matches.length) return null;
  const asset = matches[0];
  if (!Number.isInteger(asset.size) || asset.size < 1 || asset.size > limit) throw new Error(`Release asset ${name} has an invalid size.`);
  return asset;
}
function releaseDigest(bytes, filename) {
  const matches = bytes.toString('utf8').split(/\r?\n/).map(line => line.match(/^([a-fA-F0-9]{64}) [ *](.+)$/)).filter(match => match?.[2] === filename);
  if (matches.length !== 1) throw new Error(`SHA256SUMS must contain exactly one checksum for ${filename}.`);
  return matches[0][1].toLowerCase();
}
async function githubPackage(version, temporary, run) {
  const tag = `v${version}`;
  const filename = `gstangl-groundworks-${version}.tgz`;
  const outcome = await availableRun(run, 'gh', ['api', '--hostname', 'github.com', `repos/${REPOSITORY}/releases/tags/${tag}`], { cwd: temporary, timeout: 30000 });
  if (!outcome) return null;
  const metadata = parseMetadata(outcome.stdout, 'GitHub release');
  if (metadata?.tag_name !== tag || metadata.draft !== false || !Array.isArray(metadata.assets)) throw new Error('Release metadata does not identify the requested published version.');
  const archive = releaseAsset(metadata, filename, PACKAGE_LIMIT);
  const sums = releaseAsset(metadata, 'SHA256SUMS', CHECKSUM_LIMIT);
  if (!archive || !sums) return null;
  const downloaded = await availableRun(run, 'gh', ['release', 'download', tag, '--repo', `github.com/${REPOSITORY}`, '--pattern', filename, '--pattern', 'SHA256SUMS', '--dir', temporary], { cwd: temporary, timeout: 120000 });
  if (!downloaded) return null;
  const bytes = regularBytes(temporary, filename, PACKAGE_LIMIT);
  const checksumBytes = regularBytes(temporary, 'SHA256SUMS', CHECKSUM_LIMIT);
  if (bytes.length !== archive.size || checksumBytes.length !== sums.size) throw new Error('Downloaded release asset size differs from its release metadata.');
  if (sha256(bytes) !== releaseDigest(checksumBytes, filename)) throw new Error('Downloaded package does not match its release SHA256SUMS checksum.');
  return { filename, bytes, source: { kind: 'github-release', repository: REPOSITORY, version, tag }, release_checksum_verified: true };
}
// The same public release without gh: release metadata from the API, assets
// from the fixed release download URL, both bounded and checked as above.
async function fetchBytes(fetcher, url, limit, accept) {
  try {
    const response = await fetcher(url, { headers: { Accept: accept, 'User-Agent': 'groundworks-update' }, signal: AbortSignal.timeout(120000) });
    if (!response.ok) return null;
    const declared = Number(response.headers.get('content-length'));
    if (Number.isFinite(declared) && declared > limit) throw new Error('size');
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length > limit) throw new Error('size');
    return bytes;
  } catch (error) {
    if (error.message === 'size') throw new Error(`Download from ${new URL(url).hostname} exceeds its size limit.`);
    return null; // Offline or refused: fall back to the next source.
  }
}
async function publicReleasePackage(version, temporary, fetcher) {
  if (typeof fetcher !== 'function') return null;
  const tag = `v${version}`;
  const filename = `gstangl-groundworks-${version}.tgz`;
  const raw = await fetchBytes(fetcher, `https://api.github.com/repos/${REPOSITORY}/releases/tags/${tag}`, METADATA_LIMIT, 'application/vnd.github+json');
  if (!raw) return null;
  const metadata = parseMetadata(raw.toString('utf8'), 'GitHub release');
  if (metadata?.tag_name !== tag || metadata.draft !== false || !Array.isArray(metadata.assets)) throw new Error('Release metadata does not identify the requested published version.');
  const archive = releaseAsset(metadata, filename, PACKAGE_LIMIT);
  const sums = releaseAsset(metadata, 'SHA256SUMS', CHECKSUM_LIMIT);
  if (!archive || !sums) return null;
  const base = `https://github.com/${REPOSITORY}/releases/download/${tag}`;
  const bytes = await fetchBytes(fetcher, `${base}/${filename}`, PACKAGE_LIMIT, 'application/octet-stream');
  const checksumBytes = await fetchBytes(fetcher, `${base}/SHA256SUMS`, CHECKSUM_LIMIT, 'application/octet-stream');
  if (!bytes || !checksumBytes) return null;
  if (bytes.length !== archive.size || checksumBytes.length !== sums.size) throw new Error('Downloaded release asset size differs from its release metadata.');
  if (sha256(bytes) !== releaseDigest(checksumBytes, filename)) throw new Error('Downloaded package does not match its release SHA256SUMS checksum.');
  fs.writeFileSync(join(temporary, filename), bytes, { flag: 'wx', mode: 0o600 });
  return { filename, bytes, source: { kind: 'github-release', repository: REPOSITORY, version, tag, transport: 'https' }, release_checksum_verified: true };
}
async function registryPackage(root, version, temporary, run) {
  // The isolated destination keeps downloads out of the project. Explicit
  // prefix preserves npm's project/user/environment credential precedence;
  // the exact remote argument and ignore-scripts prevent project code execution.
  // Never resolve this name on public npm.
  const destination = join(temporary, 'registry');
  fs.mkdirSync(destination, { mode: 0o700 });
  const result = await availableRun(run, process.platform === 'win32' ? 'npm.cmd' : 'npm', ['pack', `${PACKAGE_NAME}@${version}`, '--prefix', root, '--ignore-scripts', '--json', '--registry', REGISTRY, `--@gstangl:registry=${REGISTRY}`, '--pack-destination', destination], { cwd: destination, timeout: 120000 });
  if (!result) throw new Error('Package download failed through GitHub releases and GitHub Packages. Check access or supply a reviewed local archive with --package.');
  const metadata = parseMetadata(result.stdout, 'npm pack');
  const filename = `gstangl-groundworks-${version}.tgz`;
  if (!Array.isArray(metadata) || metadata.length !== 1 || metadata[0]?.filename !== filename || metadata[0]?.name !== PACKAGE_NAME || metadata[0]?.version !== version) throw new Error('npm pack did not return the requested exact package identity and filename.');
  return { filename: `registry/${filename}`, bytes: regularBytes(destination, filename, PACKAGE_LIMIT), source: { kind: 'npm-registry', registry: REGISTRY, package: PACKAGE_NAME, version }, release_checksum_verified: false };
}
function preservePackage(root, bytes, digest) {
  const relative = `.groundworks/updates/downloads/${digest}.tgz`;
  const directory = confinedPath(root, '.groundworks/updates/downloads', { allowDirectory: true });
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const path = confinedPath(root, relative);
  try { fs.writeFileSync(path, bytes, { flag: 'wx', mode: 0o400 }); }
  catch (error) {
    if (error.code !== 'EEXIST') throw error;
    if (sha256(regularBytes(root, relative, PACKAGE_LIMIT)) !== digest) throw new Error('Retained update package was modified; preserve and inspect it before continuing.');
  }
  return path;
}

export async function obtainUpdatePackage(root, version, { run = runOperation, fetcher = globalThis.fetch } = {}) {
  if (!exactPackageVersion(version)) throw new Error('Package download requires one exact version; ranges and tags are not accepted.');
  root = fs.realpathSync(root);
  // Reject a redirected cache before allowing transport to write anything.
  confinedPath(root, '.groundworks/updates/downloads', { allowDirectory: true });
  const temporary = fs.mkdtempSync(join(tmpdir(), 'groundworks-update-download-'));
  fs.chmodSync(temporary, 0o700);
  try {
    const obtained = await githubPackage(version, temporary, run)
      ?? await publicReleasePackage(version, temporary, fetcher)
      ?? await registryPackage(root, version, temporary, run);
    const inspected = inspectTarball(confinedPath(temporary, obtained.filename, { mustExist: true }), version);
    const digest = sha256(obtained.bytes);
    if (inspected.hash !== digest) throw new Error('Downloaded package changed during inspection.');
    const path = preservePackage(root, obtained.bytes, digest);
    return { path, source: obtained.source, integrity: { algorithm: 'sha256', digest, release_checksum_verified: obtained.release_checksum_verified, authenticity: 'not-independently-verified' } };
  } finally { fs.rmSync(temporary, { recursive: true, force: true }); }
}
