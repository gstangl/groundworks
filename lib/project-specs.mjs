// Stable-ID comparison and conservative, reviewable specification moves.
// Git objects are read directly; inspection never checks out another revision.
import { existsSync, readFileSync, writeFileSync, mkdirSync, statSync, chmodSync, renameSync, unlinkSync } from 'node:fs';
import { dirname, posix } from 'node:path';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { loadSpecs, parseSpec, listRepositoryFiles, matchesPath, contentHash, ID_PATTERN, SPECS_FILE } from './specs.mjs';
import { confinedPath, markdownAnchors } from './references.mjs';
import { loadRegister } from './contracts.mjs';
import { projectModel, coverageFromModel, list } from './project-trace.mjs';

function git(root, args) {
  const result = spawnSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
  if (result.status !== 0) throw new Error(`git ${args[0]} failed: ${(result.stderr || result.error?.message || 'unknown error').trim()}`);
  return result.stdout;
}
function safeName(file) {
  if (typeof file !== 'string' || !file || /[\\\0]/.test(file) || file.startsWith('/') || /^[a-z]+:/i.test(file) || file.split('/').some(part => !part || part === '.' || part === '..')) throw new Error(`unsafe repository path: ${file}`);
  return file;
}

// Preserve full requirement text, including its examples; fence contents cannot
// introduce clauses. Identity comes from ID, not heading text or file position.
function clauses(content, feature) {
  const lines = content.split(/\r?\n/);
  let fence = null, current = null;
  const requirements = [];
  const finish = () => {
    if (!current) return;
    if (!ID_PATTERN.test(current.id ?? '')) throw new Error(`${feature.spec}: requirement has no stable ID`);
    requirements.push({ ...current, text: current.text.join('\n').trim() }); current = null;
  };
  for (const [index, line] of lines.entries()) {
    const mark = line.match(/^ {0,3}(`{3,}|~{3,})/);
    if (mark) {
      if (!fence) fence = mark[1];
      else if (mark[1][0] === fence[0] && mark[1].length >= fence.length) fence = null;
      if (current) current.text.push(line);
      continue;
    }
    if (!fence && /^##\s/.test(line)) finish();
    const header = !fence && line.match(/^### Requirement:\s*(.+)/);
    if (header) { finish(); current = { id: null, title: header[1], feature_id: feature.id, spec: feature.spec, line: index + 1, text: [line] }; continue; }
    if (current) {
      if (!fence && /^ID:\s*/.test(line)) {
        if (current.id) throw new Error(`${feature.spec}: multiple IDs in one requirement`);
        current.id = line.replace(/^ID:\s*/, '').trim();
      }
      current.text.push(line);
    }
  }
  finish();
  return requirements;
}

function snapshot(root, ref) {
  const working = ref === 'WORKTREE';
  const revision = working ? 'WORKTREE' : git(root, ['rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`]).trim();
  const read = file => {
    safeName(file);
    if (working) return readFileSync(confinedPath(root, file, { mustExist: true }), 'utf8');
    const tree = git(root, ['ls-tree', revision, '--', file]);
    if (!tree || !/^100(?:644|755) blob /.test(tree)) throw new Error(`${file} is not a regular file at ${ref}`);
    return git(root, ['show', `${revision}:${file}`]);
  };
  const present = working ? existsSync(confinedPath(root, SPECS_FILE)) : Boolean(git(root, ['ls-tree', revision, '--', SPECS_FILE]));
  const manifest = present ? JSON.parse(read(SPECS_FILE)) : { schema_version: 1, features: [] };
  if (![1, 2].includes(manifest?.schema_version) || !Array.isArray(manifest.features)) throw new Error(`invalid specification index at ${ref}`);
  const features = manifest.features.map(feature => ({ ...feature, content: feature.spec ? read(feature.spec) : null }));
  const requirements = features.flatMap(feature => feature.content === null ? [] : clauses(feature.content, feature));
  if (new Set(requirements.map(item => item.id)).size !== requirements.length) throw new Error(`duplicate requirement ID at ${ref}`);
  return { revision, features, requirements };
}

export function diffSpecs(root, { feature, from = 'HEAD', to = 'WORKTREE' } = {}) {
  const before = snapshot(root, from), after = snapshot(root, to);
  if (feature && ![...before.features, ...after.features].some(item => item.id === feature)) throw new Error(`unknown feature in compared revisions: ${feature}`);
  const ids = [...new Set([...before.requirements, ...after.requirements].filter(item => !feature || item.feature_id === feature).map(item => item.id))].sort();
  const requirements = ids.map(id => {
    const left = before.requirements.find(item => item.id === id) ?? null;
    const right = after.requirements.find(item => item.id === id) ?? null;
    const text_changed = Boolean(left && right && left.text !== right.text);
    const moved = Boolean(left && right && (left.spec !== right.spec || left.feature_id !== right.feature_id));
    return { id, change: !left ? 'added' : !right ? 'removed' : text_changed ? 'changed' : moved ? 'moved' : 'unchanged', text_changed, moved, before: left, after: right };
  });
  const featureIds = [...new Set([...before.features, ...after.features].filter(item => !feature || item.id === feature).map(item => item.id))].sort();
  const features = featureIds.map(id => {
    const left = before.features.find(item => item.id === id), right = after.features.find(item => item.id === id);
    return { id, before: left ?? null, after: right ?? null, document_changed: left?.content !== right?.content,
      mapping_changed: JSON.stringify(left && { ...left, content: undefined }) !== JSON.stringify(right && { ...right, content: undefined }) };
  });
  return { schema_version: 1, from: before.revision, to: after.revision, features, requirements,
    meaning: 'Text and mapping changes matched by stable requirement ID. Business impact and acceptance require review of the actual prose.' };
}

const movedReference = (value, from, to) => value === from || value.startsWith(`${from}#`) ? to + value.slice(from.length) : value;

// A small literal-data parser. It accepts comments, trailing commas and quoted
// or identifier keys, but never evaluates expressions, calls, spreads or imports.
function literalTokens(source) {
  const tokens = [];
  const pattern = /\s+|\/\/[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?|[A-Za-z_$][\w$]*|[\s\S]/gy;
  let match;
  while ((match = pattern.exec(source))) {
    const raw = match[0];
    if (/^\s|^\/\//.test(raw) || raw.startsWith('/*')) continue;
    let value = raw;
    if (/^["']/.test(raw)) {
      if (raw[0] === '"') value = JSON.parse(raw);
      else value = raw.slice(1, -1).replace(/\\(u[\da-fA-F]{4}|x[\da-fA-F]{2}|[\\'"nrtbfv0])/g, (_, escape) =>
        escape[0] === 'u' || escape[0] === 'x' ? String.fromCharCode(parseInt(escape.slice(1), 16)) : ({ n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', v: '\v', 0: '\0' }[escape] ?? escape));
      if (raw[0] === "'" && /\\(?!u[\da-fA-F]{4}|x[\da-fA-F]{2}|[\\'"nrtbfv0])/.test(raw.slice(1, -1))) throw new Error('unsupported string escape in register');
    }
    tokens.push({ raw, value, start: match.index, end: pattern.lastIndex, string: /^["']/.test(raw) });
  }
  return tokens;
}
function staticRegister(source, rewrite) {
  const tokens = literalTokens(source);
  let position = 0;
  const take = expected => { if (tokens[position++]?.raw !== expected) throw new Error('register is computed; update its references explicitly before moving'); };
  const replacements = [];
  const value = () => {
    const token = tokens[position];
    if (!token) throw new Error('incomplete register literal');
    if (token.raw === '[') {
      position++;
      while (tokens[position]?.raw !== ']') { value(); if (tokens[position]?.raw !== ',') break; position++; }
      take(']'); return;
    }
    if (token.raw === '{') {
      position++;
      while (tokens[position]?.raw !== '}') {
        const key = tokens[position++];
        if (!key || (!key.string && !/^[A-Za-z_$][\w$]*$/.test(key.raw))) throw new Error('computed register key is not safe to edit');
        take(':'); value(); if (tokens[position]?.raw !== ',') break; position++;
      }
      take('}'); return;
    }
    if (!token.string && !/^(?:true|false|null|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)$/.test(token.raw)) throw new Error('register is computed; update its references explicitly before moving');
    position++;
    if (token.string && rewrite(token.value) !== token.value) replacements.push({ ...token, next: JSON.stringify(rewrite(token.value)) });
  };
  take('export'); take('default'); value();
  if (tokens[position]?.raw === ';') position++;
  if (position !== tokens.length) throw new Error('computed register module is not safe to edit');
  return replacements.reverse().reduce((text, token) => text.slice(0, token.start) + token.next + text.slice(token.end), source);
}

function markdownLinks(source, file, nextFile, from, to, validate) {
  const rewrite = raw => {
    if (/^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(raw)) return raw;
    const index = raw.indexOf('#');
    const path = index < 0 ? raw : raw.slice(0, index), fragment = index < 0 ? '' : raw.slice(index);
    let decoded;
    try { decoded = decodeURIComponent(path); } catch { return raw; }
    const resolved = posix.normalize(posix.join(posix.dirname(file), decoded));
    const target = resolved === from ? to : resolved;
    if (target === resolved && file === nextFile) return raw;
    safeName(target);
    validate(target + fragment);
    const relative = posix.relative(posix.dirname(nextFile), target) || posix.basename(target);
    return encodeURI(relative).replace(/#/g, '%23') + fragment;
  };
  // Handle inline links and reference definitions; no HTML is interpreted.
  return source.replace(/(\]\(<?)([^\s)>]+)(>?)(?=\s+["']|\))/g, (_, prefix, url, close) => prefix + rewrite(url) + close)
    .replace(/^(\s*\[[^\]]+\]:\s*<?)([^\s>]+)(>?)/gm, (_, prefix, url, close) => prefix + rewrite(url) + close);
}

function replaceJsonReferences(source, from, to, validate) {
  JSON.parse(source);
  return source.replace(/"(?:\\.|[^"\\])*"/g, raw => {
    const value = JSON.parse(raw), next = movedReference(value, from, to);
    if (next !== value) validate(next);
    return next === value ? raw : JSON.stringify(next);
  });
}

export async function moveSpec(root, id, to, { write = false } = {}) {
  safeName(to);
  if (!to.endsWith('.md') || to.startsWith('legacy/')) throw new Error('destination must be a Markdown path outside legacy/');
  const index = loadSpecs(root);
  if (index.findings.some(item => item.level === 'fail')) throw new Error('repair specification findings before moving a feature');
  const feature = index.features.find(item => item.id === id);
  if (!feature) throw new Error(`unknown feature: ${id}`);
  if (!feature.spec) throw new Error(`feature has no specification to move: ${id}`);
  const from = feature.spec;
  if (from.startsWith('legacy/')) throw new Error('legacy/ is read-only');
  if (from === to) throw new Error('source and destination are the same');
  const destination = confinedPath(root, to);
  if (existsSync(destination)) throw new Error(`move target already exists: ${to}; no files were changed`);
  const loaded = await loadRegister(root);
  if (loaded.error) throw new Error(loaded.error);
  const files = listRepositoryFiles(root).filter(file => !file.startsWith('legacy/'));
  const changes = [], conflicts = [];
  const originals = new Map();
  const proposed = new Map([[to, feature.content]]);
  const validate = reference => {
    const [file, ...fragmentParts] = reference.split('#');
    const fragment = fragmentParts.join('#');
    const actual = file === to ? from : file;
    const content = readFileSync(confinedPath(root, actual, { mustExist: true }), 'utf8');
    if (fragment && file.endsWith('.md') && !markdownAnchors(content).has(decodeURIComponent(fragment))) throw new Error(`missing heading in rewritten reference: ${reference}`);
  };
  for (const file of files) {
    if (!/\.(?:md|json)$/.test(file) && !['groundworks/contracts.mjs', 'groundworks/checks.mjs'].includes(file)) continue;
    const path = confinedPath(root, file, { mustExist: true });
    const content = readFileSync(path, 'utf8');
    let next = content;
    try {
      if (file.endsWith('.md')) {
        next = markdownLinks(content, file, file === from ? to : file, from, to, validate);
        // Repository-relative references in inline code and frontmatter are
        // also common in rules; update exact path/fragment tokens only.
        const escaped = from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        next = next.replace(new RegExp(`(^|[^\\w/.-])${escaped}(?=$|[#\\s\u0060"'<>),;:])`, 'gm'), (_, prefix) => prefix + to);
      } else if (file.endsWith('.json')) {
        // Decode JSON strings even when a producer escaped slashes or Unicode.
        // Unrelated malformed JSON is outside the move; a textual reference to
        // this source in malformed JSON still blocks a partial reference edit.
        try { JSON.parse(content); }
        catch (error) { if (content.includes(from)) throw error; continue; }
        next = replaceJsonReferences(content, from, to, validate);
      }
      else if (file.endsWith('.mjs')) {
        const kind = file.endsWith('/checks.mjs') ? 'check' : 'contract';
        const references = loaded.contracts.filter(entry => (entry.register_kind ?? 'contract') === kind).flatMap(entry => [entry.defined_in, ...(entry.sources ?? [])]);
        const affected = references.filter(reference => typeof reference === 'string' && movedReference(reference, from, to) !== reference);
        if (affected.length) {
          next = staticRegister(content, value => affected.includes(value) ? movedReference(value, from, to) : value);
          if (next === content) throw new Error('computed references have no editable literal declaration');
          for (const reference of affected) validate(movedReference(reference, from, to));
        }
      }
    } catch (error) { conflicts.push({ file, reason: error.message }); continue; }
    if (next !== content || file === from) {
      originals.set(file, { content, mode: statSync(path).mode & 0o777 });
      proposed.set(file === from ? to : file, next);
      changes.push({ file: file === from ? to : file, ...(file === from ? { from } : {}), action: file === from ? 'move' : 'update',
        before_hash: contentHash(content), after_hash: contentHash(next), content: next });
    }
  }
  if (!changes.some(change => change.file === SPECS_FILE)) conflicts.push({ file: SPECS_FILE, reason: 'no literal feature path was rewritten' });
  const nextIds = clauses(proposed.get(to), { id, spec: to }).map(item => item.id);
  if (JSON.stringify(nextIds) !== JSON.stringify(clauses(feature.content, feature).map(item => item.id))) conflicts.push({ file: to, reason: 'move would change requirement IDs' });
  // A path can be part of a binding behavior statement, not just a link.
  // Never leave that canonical text different from the register's copied rule.
  // Check every affected feature, including specifications linking to this one.
  const normalize = value => String(value ?? '').replace(/\s+/g, ' ').trim();
  for (const affected of index.features) {
    const nextFile = affected.spec === from ? to : affected.spec;
    if (!proposed.has(nextFile)) continue;
    const findings = [];
    const parsed = parseSpec(proposed.get(nextFile), { ...affected, spec: nextFile }, findings);
    conflicts.push(...findings.filter(item => item.level === 'fail').map(item => ({ file: nextFile, reason: item.message })));
    for (const requirement of parsed.requirements) {
      if (loaded.contracts.some(entry => entry.requirement_id === requirement.id && normalize(entry.requirement) !== normalize(requirement.body))) {
        conflicts.push({ file: nextFile, reason: `move would change the canonical statement for ${requirement.id}; reconcile its path wording and linked register explicitly before moving` });
      }
    }
  }
  const result = { schema_version: 1, feature: id, from, to, requirement_ids: nextIds, written: false, changes, conflicts,
    meaning: 'Preview includes exact rewritten content. Computed registers and conflicting targets require explicit reconciliation; no business rule is inferred.' };
  if (!write || conflicts.length) return result;
  applyMove(root, from, to, changes, originals);
  return { ...result, written: true };
}

function applyMove(root, from, to, changes, originals) {
  const lock = confinedPath(root, 'groundworks/.specs.lock');
  const written = [];
  let locked = false, removed = false;
  const replace = (file, content, mode) => {
    const path = confinedPath(root, file);
    const temporary = confinedPath(root, `${file}.groundworks-${randomUUID()}.tmp`);
    mkdirSync(dirname(path), { recursive: true });
    try { writeFileSync(temporary, content, { flag: 'wx', mode }); chmodSync(temporary, mode); renameSync(temporary, confinedPath(root, file)); }
    finally { if (existsSync(temporary)) unlinkSync(temporary); }
  };
  const unchanged = file => {
    const path = confinedPath(root, file, { mustExist: true });
    return contentHash(readFileSync(path)) === contentHash(originals.get(file).content) && (statSync(path).mode & 0o777) === originals.get(file).mode;
  };
  try {
    writeFileSync(lock, '', { flag: 'wx' }); locked = true;
    for (const file of originals.keys()) if (!unchanged(file)) throw new Error(`file changed before move: ${file}`);
    const moved = changes.find(change => change.from);
    mkdirSync(dirname(confinedPath(root, to)), { recursive: true });
    writeFileSync(confinedPath(root, to), moved.content, { flag: 'wx', mode: originals.get(from).mode }); written.push(to);
    chmodSync(confinedPath(root, to), originals.get(from).mode);
    for (const change of changes.filter(item => !item.from)) {
      if (!unchanged(change.file)) throw new Error(`file changed during move: ${change.file}`);
      replace(change.file, change.content, originals.get(change.file).mode); written.push(change.file);
    }
    if (!unchanged(from)) throw new Error(`source changed during move: ${from}`);
    unlinkSync(confinedPath(root, from)); removed = true;
  } catch (error) {
    const failures = [];
    if (removed) try { writeFileSync(confinedPath(root, from), originals.get(from).content, { flag: 'wx', mode: originals.get(from).mode }); } catch (failure) { failures.push(failure.message); }
    for (const file of written.reverse()) {
      try {
        const change = changes.find(item => item.file === file);
        if (contentHash(readFileSync(confinedPath(root, file))) !== change.after_hash) throw new Error(`later edits preserved at ${file}`);
        if (file === to) unlinkSync(confinedPath(root, file));
        else replace(file, originals.get(file).content, originals.get(file).mode);
      } catch (failure) { failures.push(failure.message); }
    }
    throw new Error(`${error.message}${failures.length ? `; recovery incomplete: ${failures.join('; ')}` : '; planned file writes restored'}`);
  } finally { if (locked) unlinkSync(lock); }
}

export async function captureSpec(root, { feature, files = [], maxBytes = 65536 } = {}) {
  if (!Number.isInteger(maxBytes) || maxBytes < 0) throw new Error('max-bytes must be a nonnegative integer');
  const model = await projectModel(root);
  const selected = model.specs.features.find(item => item.id === feature);
  if (!selected && !files.length) throw new Error('capture needs an existing feature or explicit --file scope');
  const repositoryFiles = listRepositoryFiles(root);
  const patterns = list(files).length ? list(files) : selected.files;
  const paths = [...new Set(patterns.flatMap(pattern => {
    if (!/[?*]/.test(pattern)) { confinedPath(root, pattern, { mustExist: true }); return [pattern]; }
    const matches = repositoryFiles.filter(file => matchesPath(pattern, file));
    if (!matches.length) throw new Error(`capture scope matches no files: ${pattern}`);
    return matches;
  }))].sort();
  let remaining = maxBytes;
  const observed = paths.map(file => {
    const bytes = readFileSync(confinedPath(root, file, { mustExist: true }));
    const binary = bytes.includes(0);
    const included = !binary && bytes.length <= remaining;
    if (included) remaining -= bytes.length;
    return { file, hash: contentHash(bytes), bytes: bytes.length, classification: 'observed source',
      ...(included ? { content: bytes.toString('utf8') } : { omission: binary ? 'binary source' : 'content budget exceeded' }) };
  });
  const linked = selected ? coverageFromModel(model, { feature }).requirements : [];
  return { schema_version: 1, feature: feature ?? null, observed,
    intended: selected?.spec ? { source: selected.spec, status: selected.status, decision: selected.decision, content: selected.content,
      authority: selected.status === 'accepted' ? 'declared accepted intent' : 'draft; not accepted intent' } : { status: 'unknown', source: null, decision: null },
    deviations: linked.filter(item => item.state === 'failed').map(item => ({ requirement_id: item.id, basis: 'current failing linked check', checks: item.checks.filter(check => check.state === 'failed') })),
    unresolved: ['Observed source can contain bugs; it is not a statement of intended behavior.', 'An agent and the product owner must establish intended outcomes, examples, and any semantic deviations.'],
    draft_instructions: 'Use this inventory to author a draft specification. Cite observed paths separately from intended rules. Preserve accepted intent; name unknown decisions. Do not treat existing code or a passing check as owner approval.',
    max_bytes: maxBytes, included_bytes: maxBytes - remaining, findings: model.findings };
}
