// Homebrew delivery: one formula or cask per project, a publisher tap, and an
// optional filtered public mirror for privately developed projects. Guide:
// kit/docs/groundworks/homebrew.md. Built-in guard rules are generic; project
// terms that must never become public live in the project's own
// groundworks/homebrew.json deny rules.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { createHash } from 'node:crypto';
import { PACKAGE_DIR } from './paths.mjs';

export const CONFIG_FILE = 'groundworks/homebrew.json';
const TEMPLATE_DIR = path.join(PACKAGE_DIR, 'kit/groundworks/homebrew');
const VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const REPOSITORY = /^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/;
const TOKEN = /^[a-z0-9][a-z0-9-]*$/;
const DEFAULT_AUTHOR = 'github-actions[bot] <41898282+github-actions[bot]@users.noreply.github.com>';
export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const usage = message => Object.assign(new Error(message), { usage: true });

// Generic rules for every project. Credential matches are redacted in reports.
export const BUILTIN_RULES = [
  { id: 'home-path', re: /\/Users\/[A-Za-z0-9._-]+\// },
  { id: 'email', re: /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[a-z]{2,}\b/,
    test: m => !/@(?:example\.(?:com|org|net|test|invalid)|[a-z0-9.-]+\.(?:test|invalid|example)|users\.noreply\.github\.com)$/i.test(m) },
  { id: 'secret', secret: true, re: /-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{60,}|npm_[A-Za-z0-9]{36}|sk-ant-[A-Za-z0-9_-]{20,}|xox[abprs]-[A-Za-z0-9-]{10,}|(?:AKIA|ASIA)[A-Z0-9]{16}|AIza[0-9A-Za-z_-]{35}|[sr]k_live_[A-Za-z0-9]{20,})/ },
];

export function readConfig(root) {
  const file = path.join(root, CONFIG_FILE);
  if (!fs.existsSync(file)) throw usage(`${CONFIG_FILE} is missing; run groundworks homebrew init`);
  return validateConfig(JSON.parse(fs.readFileSync(file, 'utf8')));
}

export function validateConfig(c) {
  const fail = message => { throw usage(`${CONFIG_FILE}: ${message}`); };
  if (c?.schema_version !== 1) fail('schema_version must be 1');
  if (!['formula', 'cask'].includes(c.kind)) fail('kind must be formula or cask');
  if (!TOKEN.test(c.name ?? '')) fail('name must be a lowercase Homebrew token');
  for (const key of ['description', 'homepage', 'license']) if (typeof c[key] !== 'string' || !c[key]) fail(`${key} is required`);
  if (/^(?:an?|the)\s/i.test(c.description) || c.description.length > 80) fail('description must be at most 80 characters and not start with an article');
  if (!/^[A-Za-z0-9-]+\/homebrew-[A-Za-z0-9._-]+$/.test(c.tap ?? '')) fail('tap must be owner/homebrew-<name>');
  if (!REPOSITORY.test(c.release_repository ?? '')) fail('release_repository must be owner/name');
  if (typeof c.asset !== 'string' || !c.asset.includes('{version}') || c.asset.includes('/')) fail('asset must be a file name containing {version}');
  if (c.kind === 'formula') {
    const f = c.formula ?? fail('formula settings are required');
    if (f.runtime !== 'node') fail('formula.runtime supports node');
    if (!['files', 'npm'].includes(f.install)) fail('formula.install must be files or npm');
    if (!f.executables || !Object.keys(f.executables).length) fail('formula.executables needs at least one entry');
    for (const [name, entry] of Object.entries(f.executables)) if (!TOKEN.test(name) || typeof entry !== 'string' || entry.startsWith('/') || entry.includes('..')) fail(`formula.executables.${name} is invalid`);
  } else {
    const k = c.cask ?? fail('cask settings are required');
    if (!/\.app$/.test(k.app ?? '')) fail('cask.app must name an .app bundle');
  }
  if (c.mirror) {
    const m = c.mirror;
    if (!Array.isArray(m.include) || !m.include.length) fail('mirror.include lists the exported paths');
    if (m.map && typeof m.map !== 'object') fail('mirror.map must map source paths to public paths');
    for (const e of m.exceptions ?? []) if (!e.file || !e.rule || !e.text?.trim()) fail('every mirror exception names a file, a rule and the exact text');
    for (const d of m.deny ?? []) { if (!d.id || !d.pattern) fail('every deny rule has an id and a pattern'); new RegExp(d.pattern, d.flags ?? ''); }
  }
  return c;
}

export const assetName = (config, version) => config.asset.replaceAll('{version}', version);
export const displayName = config => config.display_name ?? config.name.replace(/(^|-)([a-z])/g, (_, s, ch) => `${s ? ' ' : ''}${ch.toUpperCase()}`);
export const className = name => name.split('-').map(p => p[0].toUpperCase() + p.slice(1)).join('');

function rulesFor(config) {
  const deny = (config.mirror?.deny ?? []).map(d => ({ id: d.id, re: new RegExp(d.pattern, d.flags ?? '') }));
  return [...deny, ...BUILTIN_RULES];
}

// ---------------------------------------------------------------- export

const git = (cwd, args, opts = {}) => {
  const r = spawnSync('git', ['-C', cwd, ...args], { maxBuffer: 2 ** 30, ...opts });
  if (r.status !== 0) throw new Error(`git ${args[0]} failed: ${String(r.stderr ?? '').trim().split('\n')[0]}`);
  return r.stdout;
};

// Files of `ref` under the declared paths, read from Git objects, never from
// the working tree, so ignored or untracked files cannot be exported.
export function exportTree({ root, ref, mirror, out }) {
  if (fs.existsSync(out)) throw usage(`${out} must not exist yet`);
  const map = mirror.map ?? {};
  const sources = [...mirror.include, ...Object.keys(map)];
  const listing = git(root, ['ls-tree', '-r', '-z', '--full-tree', ref, '--', ...sources]).toString().split('\0').filter(Boolean);
  const target = file => {
    for (const [from, to] of Object.entries(map)) {
      if (file === from) return to;
      if (file.startsWith(`${from}/`)) return `${to}/${file.slice(from.length + 1)}`;
    }
    return mirror.include.some(p => file === p || file.startsWith(`${p}/`)) ? file : null;
  };
  const files = [];
  for (const row of listing) {
    const [meta, file] = row.split('\t');
    const [mode, type, sha] = meta.split(' ');
    if (type !== 'blob' || !['100644', '100755'].includes(mode)) throw new Error(`${file}: only regular files can be exported (mode ${mode})`);
    const to = target(file);
    if (to) files.push({ file, to, mode, sha });
  }
  for (const declared of sources) if (!files.some(f => f.file === declared || f.file.startsWith(`${declared}/`))) throw new Error(`Declared public path ${declared} does not exist at ${ref}`);
  const seen = new Set();
  for (const f of files) {
    if (seen.has(f.to)) throw new Error(`Two sources export to ${f.to}`);
    seen.add(f.to);
    const dest = path.join(out, f.to);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, git(root, ['cat-file', 'blob', f.sha]), { mode: f.mode === '100755' ? 0o755 : 0o644 });
  }
  return files.map(f => f.to).sort();
}

// Minimal reader for gzip'd ustar/pax archives such as npm's: data only.
export function readTarball(file) {
  const buf = zlib.gunzipSync(fs.readFileSync(file));
  const entries = new Map();
  let off = 0, paxPath = null;
  while (off + 512 <= buf.length) {
    const header = buf.subarray(off, off + 512);
    if (header.every(b => b === 0)) break;
    const field = (a, b) => header.subarray(a, b).toString('utf8').replace(/\0.*$/s, '');
    const size = parseInt(field(124, 136).trim() || '0', 8);
    const type = field(156, 157) || '0';
    const prefix = field(345, 500);
    let name = prefix ? `${prefix}/${field(0, 100)}` : field(0, 100);
    const body = buf.subarray(off + 512, off + 512 + size);
    off += 512 + Math.ceil(size / 512) * 512;
    if (type === 'x') { paxPath = /(?:^|\n)\d+ path=([^\n]*)\n/.exec(body.toString('utf8'))?.[1] ?? null; continue; }
    if (paxPath) { name = paxPath; paxPath = null; }
    if (type === '0' || type === '') entries.set(name.replace(/^package\//, ''), Buffer.from(body));
    else if (type !== '5') throw new Error(`${file}: unexpected entry type ${type} for ${name}`);
  }
  return entries;
}

// WOFF2 keeps all font tables in one Brotli stream; name-table strings
// (UTF-16BE) only become visible after decompression.
export function woff2Tables(bytes) {
  if (bytes.subarray(0, 4).toString('latin1') !== 'wOF2') throw new Error('not a WOFF2 file');
  if (bytes.subarray(4, 8).toString('latin1') === 'ttcf') throw new Error('WOFF2 collections are not supported');
  const numTables = bytes.readUInt16BE(12);
  const compressed = bytes.readUInt32BE(20);
  let off = 48;
  const base128 = () => {
    let value = 0;
    for (let i = 0; i < 5; i++) { const b = bytes[off++]; value = value * 128 + (b & 0x7f); if (!(b & 0x80)) return value; }
    throw new Error('invalid WOFF2 UIntBase128');
  };
  for (let i = 0; i < numTables; i++) {
    const flags = bytes[off++];
    const tag = flags & 0x3f;
    if (tag === 63) off += 4;
    base128();
    const transform = flags >> 6;
    const glyfOrLoca = tag === 10 || tag === 11;
    if ((glyfOrLoca && transform !== 3) || (!glyfOrLoca && transform !== 0)) base128();
  }
  return zlib.brotliDecompressSync(bytes.subarray(off, off + compressed));
}

function readable(file, bytes) {
  if (!bytes.includes(0)) return bytes.toString('utf8');
  return (file.endsWith('.woff2') ? woff2Tables(bytes) : bytes).toString('latin1').replace(/\0/g, '');
}

export function scanText(file, text, rules, exceptions = []) {
  const findings = [];
  text.split('\n').forEach((line, i) => {
    for (const rule of rules) {
      const re = new RegExp(rule.re.source, rule.re.flags.includes('g') ? rule.re.flags : `${rule.re.flags}g`);
      for (const m of line.matchAll(re)) {
        if (rule.test && !rule.test(m[0])) continue;
        if (exceptions.some(e => e.file === file && e.rule === rule.id && line.includes(e.text))) continue;
        findings.push({ file, line: i + 1, rule: rule.id, match: rule.secret ? `${m[0].slice(0, 4)}…(${m[0].length})` : m[0] });
      }
    }
  });
  return findings;
}

// Relative Markdown links must resolve inside the exported tree. link_roots
// resolves a directory's links against another root (skills address a kit).
export function brokenLinks(dir, files, linkRoots = {}) {
  const set = new Set(files);
  const dirs = new Set(files.flatMap(f => f.split('/').slice(0, -1).map((_, i, a) => a.slice(0, i + 1).join('/'))));
  const broken = [];
  for (const file of files.filter(f => f.endsWith('.md'))) {
    const text = fs.readFileSync(path.join(dir, file), 'utf8').replace(/```[\s\S]*?```/g, m => m.replace(/[^\n]/g, ' '));
    const root = Object.entries(linkRoots).find(([from]) => file.startsWith(`${from}/`));
    const base = root ? root[1] : path.posix.dirname(file);
    for (const m of [...text.matchAll(/\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g), ...text.matchAll(/^\s*\[[^\]]+\]:\s*(\S+)/gm)]) {
      const target = m[1].replace(/^<|>$/g, '');
      if (/^(?:[a-z][a-z0-9+.-]*:|#|\/)/i.test(target)) continue;
      const clean = decodeURIComponent(target.split('#')[0].split('?')[0]);
      if (!clean) continue;
      const resolved = path.posix.normalize(path.posix.join(base, clean)).replace(/\/$/, '');
      if (!set.has(resolved) && !dirs.has(resolved)) broken.push({ file, line: text.slice(0, m.index).split('\n').length, rule: 'broken-link', match: target });
    }
  }
  return broken;
}

function walk(dir, prefix = '') {
  return fs.readdirSync(path.join(dir, prefix), { withFileTypes: true }).flatMap(d => {
    const rel = prefix ? `${prefix}/${d.name}` : d.name;
    if (d.name === '.git' && !prefix) return [];
    if (d.isSymbolicLink()) throw new Error(`${rel}: symbolic links are not exported`);
    return d.isDirectory() ? walk(dir, rel) : [rel];
  }).sort();
}

export function guard({ dir, archive, config }) {
  const rules = rulesFor(config);
  const exceptions = config.mirror?.exceptions ?? [];
  const files = walk(dir);
  const findings = [];
  for (const file of files) findings.push(...scanText(file, readable(file, fs.readFileSync(path.join(dir, file))), rules, exceptions));
  findings.push(...brokenLinks(dir, files, config.mirror?.link_roots));
  if (archive) {
    const entries = readTarball(archive);
    for (const [file, bytes] of entries) {
      findings.push(...scanText(file, readable(file, bytes), rules, exceptions).map(f => ({ ...f, file: `archive:${f.file}` })));
      const own = path.join(dir, file);
      if (!fs.existsSync(own)) findings.push({ file: path.basename(archive), line: 0, rule: 'archive-identity', match: `archive file ${file} is not in the public tree` });
      else if (!fs.readFileSync(own).equals(bytes)) findings.push({ file: path.basename(archive), line: 0, rule: 'archive-identity', match: `archive file ${file} differs from the public source` });
    }
  }
  return { files: files.length, findings };
}

// One commit per release in a clone of the public repository. Reruns with an
// identical tree are accepted; a different tree for an existing tag is refused.
export function commitRelease({ exportDir, publicDir, version, title, author = DEFAULT_AUTHOR }) {
  const tag = `v${version}`;
  const [, name, email] = /^(.*?)\s*<([^>]+)>$/.exec(author) ?? [];
  if (!name || !email) throw usage('the release author must look like "Name <email>"');
  const env = { ...process.env, GIT_AUTHOR_NAME: name, GIT_AUTHOR_EMAIL: email, GIT_COMMITTER_NAME: name, GIT_COMMITTER_EMAIL: email };
  for (const entry of fs.readdirSync(publicDir)) if (entry !== '.git') fs.rmSync(path.join(publicDir, entry), { recursive: true, force: true });
  fs.cpSync(exportDir, publicDir, { recursive: true });
  git(publicDir, ['add', '--all']);
  const tree = git(publicDir, ['write-tree']).toString().trim();
  const peek = args => { const r = spawnSync('git', ['-C', publicDir, ...args], { encoding: 'utf8' }); return r.status === 0 ? r.stdout.trim() : null; };
  const existing = peek(['rev-parse', `${tag}^{tree}`]);
  if (existing) {
    if (existing !== tree) throw new Error(`${tag} already exists publicly with a different tree; refusing to replace a published release`);
    return { tag, created: false, tree };
  }
  if (peek(['rev-parse', 'HEAD^{tree}']) === tree) throw new Error(`The public tree is unchanged since the last release; ${tag} would be empty`);
  git(publicDir, ['commit', '--quiet', '--no-verify', '-m', `${title} ${version}`], { env });
  git(publicDir, ['tag', '-a', tag, '-m', `${title} ${version}`], { env });
  return { tag, created: true, tree, commit: git(publicDir, ['rev-parse', 'HEAD']).toString().trim() };
}

export function releaseNotes(changelog, version) {
  const lines = changelog.split('\n');
  const start = lines.findIndex(l => new RegExp(`^##\\s+\\[?v?${version.replace(/[.+-]/g, '\\$&')}\\]?(?:\\s|$)`).test(l));
  if (start < 0) throw new Error(`CHANGELOG.md has no section for ${version}`);
  const end = lines.findIndex((l, i) => i > start && /^##\s/.test(l));
  const body = lines.slice(start + 1, end < 0 ? undefined : end).join('\n').trim();
  if (!body) throw new Error(`CHANGELOG.md section for ${version} is empty`);
  return `${body}\n`;
}

// ---------------------------------------------------------------- render

const ruby = value => `"${String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/#\{/g, '\\#{')}"`;

function checkRelease(version, digest) {
  if (!VERSION.test(version ?? '')) throw usage(`invalid version ${version}`);
  if (!/^[a-f0-9]{64}$/.test(digest ?? '')) throw usage('sha256 must be 64 lowercase hex characters');
}

// Homebrew reads a formula's version from its URL. It understands plain and
// alpha/beta/rc prereleases; anything else needs an explicit version line,
// which brew audit otherwise calls redundant.
export const explicitVersion = version => !/^\d+\.\d+\.\d+(?:-(?:alpha|beta|rc|pre)\.?\d+)?$/.test(version);

export function renderFormula(config, version, digest) {
  checkRelease(version, digest);
  const f = config.formula;
  const url = `https://github.com/${config.release_repository}/releases/download/v${version}/${assetName(config, version)}`;
  const deps = ['node', ...(f.depends_on ?? [])].map(d => `  depends_on ${ruby(d)}`).join('\n');
  const exes = Object.entries(f.executables);
  let install;
  if (f.install === 'npm') {
    install = ['    system "npm", "install", *std_npm_args', '    bin.install_symlink libexec.glob("bin/*")'];
  } else {
    const env = [['PATH:', '"#{formula_opt_bin("node")}:$PATH"'], ...(f.install_source_env ? [[`${f.install_source_env}:`, '"homebrew"']] : [])];
    const width = Math.max(...env.map(([k]) => k.length)) + 1;
    const envLines = env.length === 1
      ? ` ${env[0][0]} ${env[0][1]}`
      : `\n${env.map(([k, v]) => `      ${k.padEnd(width)}${v}`).join(',\n')}`;
    install = [
      '    # The package has no runtime dependencies: install its files as released.',
      '    libexec.install Dir["*"]',
      '    # npm archives do not mark bin entries executable; npm does that on install.',
      ...exes.map(([, entry]) => `    chmod 0755, libexec/${ruby(entry)}`),
      ...exes.map(([exe, entry]) => `    (bin/${ruby(exe)}).write_env_script libexec/${ruby(entry)},${envLines}`),
    ];
  }
  const first = exes[0][0];
  const test = [`    assert_equal version.to_s, shell_output("#{bin}/${first} --version").strip`, ...(f.test_ruby ?? []).map(line => `    ${line}`)];
  return `# Generated by groundworks homebrew render; do not edit by hand.
class ${className(config.name)} < Formula
  desc ${ruby(config.description)}
  homepage ${ruby(config.homepage)}
  url ${ruby(url)}${explicitVersion(version) ? `\n  version ${ruby(version)}` : ''}
  sha256 ${ruby(digest)}
  license ${ruby(config.license)}

  livecheck do
    url :homepage
    strategy :github_releases
  end

${deps}

  def install
${install.join('\n')}
  end

  test do
${test.join('\n')}
  end
end
`;
}

export function renderCask(config, version, digest) {
  checkRelease(version, digest);
  const k = config.cask;
  const asset = config.asset.replaceAll('{version}', '#{version}');
  const lines = [
    `cask ${ruby(config.name)} do`,
    `  version ${ruby(version)}`,
    `  sha256 ${ruby(digest)}`,
    '',
    `  url "https://github.com/${config.release_repository}/releases/download/v#{version}/${asset}"`,
    `  name ${ruby(k.display_name ?? displayName(config))}`,
    `  desc ${ruby(config.description)}`,
    `  homepage ${ruby(config.homepage)}`,
    '',
    '  livecheck do',
    '    url :url',
    '    strategy :github_latest',
    '  end',
    '',
    ...(k.minimum_macos ? [`  depends_on macos: :${k.minimum_macos}`, ''] : []),
    `  app ${ruby(k.app)}`,
    ...(k.zap?.length === 1 ? ['', `  zap trash: ${ruby(k.zap[0])}`] : k.zap?.length ? ['', `  zap trash: [\n${[...k.zap].sort().map(p => `    ${ruby(p)},`).join('\n')}\n  ]`] : []),
    'end',
  ];
  return `# Generated by groundworks homebrew render; do not edit by hand.\n${lines.join('\n')}\n`;
}

export const render = (config, version, digest) => (config.kind === 'cask' ? renderCask : renderFormula)(config, version, digest);
export const tapFile = config => config.kind === 'cask' ? `Casks/${config.name}.rb` : `Formula/${config.name}.rb`;

// The version a tap file currently names: a formula's URL, a cask's version line.
export function tapVersion(config, text) {
  if (!text) return null;
  const m = config.kind === 'cask' ? /^\s*version "([^"]+)"/m.exec(text) : /\/releases\/download\/v([^/"]+)\//.exec(text);
  return m?.[1] ?? null;
}

// Before the first stable release the tap follows prereleases; then stable only.
export const followsRelease = (current, version) => !(version.includes('-') && current && !current.includes('-'));

export function tapReadme(config) {
  const [owner, repo] = config.tap.split('/');
  const short = `${owner}/${repo.replace(/^homebrew-/, '')}`;
  return `# Homebrew tap

\`\`\`sh
brew install ${config.kind === 'cask' ? '--cask ' : ''}${short}/${config.name}
\`\`\`

| ${config.kind === 'cask' ? 'Cask' : 'Formula'} | Description |
|---|---|
| \`${config.name}\` | ${config.description}. See [${config.release_repository}](${config.homepage}). |

Entries are updated automatically when a release is published; \`brew upgrade\` installs the newest one.
`;
}

// ---------------------------------------------------------------- publish

function runner(command, args, { cwd, allowFailure = false } = {}) {
  const r = spawnSync(command, args, { cwd, encoding: 'utf8', maxBuffer: 2 ** 28 });
  if (r.status !== 0 && !allowFailure) throw new Error(`${command} ${args.slice(0, 2).join(' ')} failed: ${(r.stderr || r.stdout || '').trim().split('\n').slice(-1)[0]}`);
  return r;
}
// Git authenticates through gh for one command, without global configuration.
const GIT_VIA_GH = ['-c', 'credential.helper=', '-c', 'credential.helper=!gh auth git-credential'];

export async function publish({ root, config, version, archive, digest, tag = `v${version}`, write = false, run = runner, log = () => {} }) {
  checkRelease(version, digest ?? sha256(fs.readFileSync(archive)));
  const actual = sha256(fs.readFileSync(archive));
  if (digest && actual !== digest) throw new Error('Archive SHA-256 differs from the delivered one');
  const filename = assetName(config, version);
  const title = displayName(config);
  const work = fs.mkdtempSync(path.join(tmpdir(), 'groundworks-homebrew-'));
  const steps = [];
  try {
    if (config.mirror) {
      const files = exportTree({ root, ref: tag, mirror: config.mirror, out: path.join(work, 'export') });
      const { findings } = guard({ dir: path.join(work, 'export'), archive, config });
      if (findings.length) {
        const error = new Error(`Guard refused ${findings.length} finding(s): ${findings.slice(0, 5).map(f => `${f.rule} ${f.file}:${f.line} ${f.match}`).join('; ')}`);
        error.findings = findings;
        throw error;
      }
      steps.push(`export ${tag}: ${files.length} files, 0 findings`);
    }
    const changelog = run('git', ['-C', root, 'show', `${tag}:CHANGELOG.md`], { allowFailure: true });
    const notes = changelog.status === 0 ? releaseNotes(changelog.stdout, version) : `${title} ${version}\n`;
    fs.mkdirSync(path.join(work, 'assets'));
    fs.copyFileSync(archive, path.join(work, 'assets', filename));
    fs.writeFileSync(path.join(work, 'assets', 'SHA256SUMS'), `${actual}  ${filename}\n`);
    fs.writeFileSync(path.join(work, 'notes.md'), notes);
    const rendered = render(config, version, actual);
    steps.push(`release ${config.release_repository} ${tag} with ${filename}`, `${tapFile(config)} in ${config.tap}`);
    if (!write) return { written: false, steps, formula: rendered };

    if (config.mirror) {
      const publicDir = path.join(work, 'public');
      run('git', [...GIT_VIA_GH, 'clone', '--quiet', `https://github.com/${config.release_repository}.git`, publicDir]);
      const commit = commitRelease({ exportDir: path.join(work, 'export'), publicDir, version, title, author: config.release_author });
      // Never force: an existing tag with a different tree was refused above.
      run('git', [...GIT_VIA_GH, '-C', publicDir, 'push', '--quiet', 'origin', 'HEAD:refs/heads/main', `refs/tags/${tag}`]);
      log(commit.created ? `committed and tagged ${tag}` : `${tag} already published with this tree`);
    }

    const view = run('gh', ['release', 'view', tag, '--repo', config.release_repository, '--json', 'assets'], { allowFailure: true });
    if (view.status !== 0) {
      run('gh', ['release', 'create', tag, path.join(work, 'assets', filename), path.join(work, 'assets', 'SHA256SUMS'),
        '--repo', config.release_repository, '--verify-tag', '--title', `${title} ${version}`, '--notes-file', path.join(work, 'notes.md'),
        ...(version.includes('-') ? ['--prerelease'] : [])]);
      log(`created release ${tag}`);
    } else {
      const names = JSON.parse(view.stdout).assets.map(a => a.name);
      const missing = [filename, 'SHA256SUMS'].filter(n => !names.includes(n));
      if (missing.length) run('gh', ['release', 'upload', tag, ...missing.map(n => path.join(work, 'assets', n)), '--repo', config.release_repository]);
      log(missing.length ? `uploaded ${missing.join(', ')} to ${tag}` : `release ${tag} already carries its assets`);
    }
    const readback = path.join(work, 'readback');
    run('gh', ['release', 'download', tag, '--repo', config.release_repository, '--pattern', filename, '--pattern', 'SHA256SUMS', '--dir', readback]);
    if (sha256(fs.readFileSync(path.join(readback, filename))) !== actual) throw new Error('The published archive differs from the delivered one');
    if (!fs.readFileSync(path.join(readback, 'SHA256SUMS'), 'utf8').split('\n').includes(`${actual}  ${filename}`)) throw new Error('The published SHA256SUMS does not name the delivered archive');
    log(`verified published archive ${actual}`);

    const tapDir = path.join(work, 'tap');
    run('git', [...GIT_VIA_GH, 'clone', '--quiet', `https://github.com/${config.tap}.git`, tapDir]);
    const file = path.join(tapDir, tapFile(config));
    const current = tapVersion(config, fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null);
    if (!followsRelease(current, version)) { log(`${tapFile(config)} stays on stable ${current}`); return { written: true, steps, formula: rendered, tap: 'kept-stable' }; }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, rendered);
    if (!fs.existsSync(path.join(tapDir, 'README.md'))) fs.writeFileSync(path.join(tapDir, 'README.md'), tapReadme(config));
    run('git', ['-C', tapDir, 'add', '--all']);
    if (run('git', ['-C', tapDir, 'diff', '--cached', '--quiet'], { allowFailure: true }).status === 0) { log(`${tapFile(config)} unchanged`); return { written: true, steps, formula: rendered, tap: 'unchanged' }; }
    const [, name, email] = /^(.*?)\s*<([^>]+)>$/.exec(config.release_author ?? DEFAULT_AUTHOR);
    run('git', ['-C', tapDir, '-c', `user.name=${name}`, '-c', `user.email=${email}`, 'commit', '--quiet', '-m', `${config.name} ${version}`]);
    run('git', [...GIT_VIA_GH, '-C', tapDir, 'push', '--quiet', 'origin', 'HEAD:refs/heads/main']);
    log(`updated ${tapFile(config)} to ${version}`);
    return { written: true, steps, formula: rendered, tap: 'updated' };
  } finally { fs.rmSync(work, { recursive: true, force: true }); }
}

// ---------------------------------------------------------------- init

export function proposeConfig(root) {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const bare = String(pkg.name ?? path.basename(root)).replace(/^@[^/]+\//, '').toLowerCase().replace(/[^a-z0-9-]/g, '-');
  const repository = /github\.com[/:]([^/]+\/[^/.]+)/.exec(typeof pkg.repository === 'string' ? pkg.repository : pkg.repository?.url ?? '')?.[1];
  const owner = repository?.split('/')[0] ?? 'OWNER';
  const bins = typeof pkg.bin === 'string' ? { [bare]: pkg.bin } : pkg.bin ?? {};
  const packed = String(pkg.name ?? bare).replace(/^@/, '').replace('/', '-');
  const config = {
    schema_version: 1,
    kind: Object.keys(bins).length ? 'formula' : 'cask',
    name: bare,
    description: (pkg.description ?? 'TODO: what it does, without an article').replace(/\.$/, '').slice(0, 80),
    homepage: repository ? `https://github.com/${repository}` : 'https://github.com/OWNER/REPOSITORY',
    license: pkg.license ?? 'TODO',
    tap: `${owner}/homebrew-tap`,
    release_repository: repository ?? 'OWNER/REPOSITORY',
    asset: `${packed}-{version}.tgz`,
  };
  if (config.kind === 'formula') {
    config.formula = { runtime: 'node', install: Object.keys(pkg.dependencies ?? {}).length ? 'npm' : 'files',
      executables: Object.fromEntries(Object.entries(bins).map(([exe, entry]) => [exe, entry.replace(/^\.\//, '')])), depends_on: [], test_ruby: [] };
  } else config.cask = { app: 'TODO.app', minimum_macos: 'ventura' };
  return config;
}

export function init(root, { write = false } = {}) {
  const plan = [
    { path: CONFIG_FILE, content: () => `${JSON.stringify(proposeConfig(root), null, 2)}\n` },
    { path: '.github/workflows/homebrew.yml', content: () => fs.readFileSync(path.join(TEMPLATE_DIR, 'homebrew.yml'), 'utf8') },
  ];
  const results = plan.map(item => {
    const target = path.join(root, item.path);
    if (fs.existsSync(target)) return { path: item.path, action: 'kept' };
    if (write) { fs.mkdirSync(path.dirname(target), { recursive: true }); fs.writeFileSync(target, item.content(), { flag: 'wx' }); }
    return { path: item.path, action: write ? 'created' : 'would-create' };
  });
  return results;
}

// ---------------------------------------------------------------- CLI

export async function commandHomebrew(root, command, sub, id, flags = {}) {
  const lines = [];
  switch (sub) {
    case 'init': {
      const results = init(root, { write: Boolean(flags.write) });
      lines.push(...results.map(r => `${r.action}: ${r.path}`));
      if (!flags.write) lines.push('Preview only; add --write to create the missing files. Review groundworks/homebrew.json before the first release.');
      return { data: { text: lines.join('\n'), files: results } };
    }
    case 'check': {
      const config = readConfig(root);
      const sample = render(config, '1.0.0', '0'.repeat(64));
      return { data: { text: `OK: ${CONFIG_FILE} describes ${config.kind} ${config.name} in ${config.tap}${config.mirror ? ', mirrored to ' + config.release_repository : ''}.`, config, sample } };
    }
    case 'render': {
      const config = readConfig(root);
      const text = render(config, flags.release, flags.sha256);
      if (flags.output) fs.writeFileSync(path.resolve(flags.output), text);
      return { data: { text: flags.output ? `wrote ${flags.output}` : text.trimEnd(), file: tapFile(config) } };
    }
    case 'export': {
      const config = readConfig(root);
      if (!config.mirror) throw usage('this project declares no mirror');
      if (!flags.ref || !flags.out) throw usage('homebrew export needs --ref and --out');
      const out = path.resolve(flags.out);
      const files = exportTree({ root, ref: flags.ref, mirror: config.mirror, out });
      const result = guard({ dir: out, archive: flags.archive && path.resolve(flags.archive), config });
      return guardResult({ ...result, files: files.length });
    }
    case 'guard': {
      const config = readConfig(root);
      if (!flags.dir) throw usage('homebrew guard needs --dir');
      return guardResult(guard({ dir: path.resolve(flags.dir), archive: flags.archive && path.resolve(flags.archive), config }));
    }
    case 'publish': {
      const config = readConfig(root);
      if (!flags.release || !flags.archive) throw usage('homebrew publish needs --release <version> and --archive');
      const result = await publish({ root, config, version: flags.release, archive: path.resolve(flags.archive), digest: flags.sha256, tag: flags.tag, write: Boolean(flags.write), log: message => lines.push(message) });
      if (!result.written) lines.unshift('Plan (nothing published; add --write):', ...result.steps.map(s => `  ${s}`));
      return { data: { text: lines.join('\n'), ...result } };
    }
    default: throw usage('use groundworks homebrew init|check|render|export|guard|publish');
  }
}

function guardResult(result) {
  const text = result.findings.length
    ? result.findings.map(f => `REFUSED ${f.rule} ${f.file}${f.line ? `:${f.line}` : ''} ${f.match}`).join('\n')
    : `OK: ${result.files} files, no findings`;
  return { data: { text, files: result.files, findings: result.findings }, code: result.findings.length ? 1 : 0 };
}
