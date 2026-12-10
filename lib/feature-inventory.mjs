// Discovery leads, not inferred product intent. No model or Graphify runtime.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { loadSpecs, listRepositoryFiles, matchesPath, validMapping, contentHash } from './specs.mjs';
import { confinedPath } from './references.mjs';
import { treeState } from './contracts.mjs';

const ignored = /(?:^|\/)(?:\.git|node_modules|\.groundworks|graphify-out|dist|build|coverage|\.next|\.turbo|playwright-report|test-results)(?:\/|$)|(?:^|\/)\.env(?:\.|$)|\.(?:pem|key)$/;
const implementation = /\.(?:[cm]?[jt]sx?|vue|svelte|astro|html|css|scss|py|go|rs|swift|kt|java|rb|php|sh|sql)$/i;
const testFile = file => /(?:^|\/)(?:tests?|__tests__)(?:\/|$)|\.(?:test|spec)\.[cm]?[jt]sx?$/.test(file);
const workflowFile = file => /^\.github\/workflows\/.*\.ya?ml$/.test(file) || /(?:^|\/)(?:\.gitlab-ci\.yml|bitrise\.yml|codemagic\.yaml)$/.test(file) || /^(?:ci_scripts|fastlane)\//.test(file);
const unique = values => [...new Set(values)].sort();
const sourceKind = file => workflowFile(file) ? 'workflow' : testFile(file) && implementation.test(file) ? 'test' : /\.md$/i.test(file) ? 'documentation' : implementation.test(file) ? 'implementation' : /(?:^|\/)package\.json$/.test(file) ? 'package' : null;

// An ignored directory may contain a scoped source without naming its children.
// Match only its known prefix; never read ignored content to settle that question.
function scopedDirectory(pattern, directory) {
  const parts = pattern.split('/'), prefix = directory.split('/').filter(Boolean);
  const match = (patternIndex, directoryIndex) => {
    if (directoryIndex === prefix.length) return patternIndex < parts.length;
    if (patternIndex === parts.length) return false;
    if (parts[patternIndex] === '**') return match(patternIndex + 1, directoryIndex) || match(patternIndex, directoryIndex + 1);
    return matchesPath(parts[patternIndex], prefix[directoryIndex]) && match(patternIndex + 1, directoryIndex + 1);
  };
  return match(0, 0);
}

export function revision(root) {
  const result = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' });
  return result.status === 0 ? result.stdout.trim() : null;
}
function area(file) {
  const parts = file.split('/');
  return ['apps', 'packages', 'services', 'tools'].includes(parts[0]) && parts.length > 2 ? parts.slice(0, 2).join('/') : parts.length > 1 ? parts[0] : '(root)';
}
function graphStatus(root, head) {
  const file = 'graphify-out/graph.json';
  try {
    const path = confinedPath(root, file);
    if (!existsSync(path)) return { present: false, freshness: 'absent', meaning: 'Optional orientation only; discovery does not require Graphify.' };
    if (statSync(path).size > 64 * 1024 * 1024) return { present: true, freshness: 'unknown', omission: 'graph exceeds 64 MiB inspection limit' };
    const graph = JSON.parse(readFileSync(path, 'utf8'));
    const built = graph.built_at_commit ?? graph.metadata?.built_at_commit ?? graph.graph?.built_at_commit ?? null;
    return { present: true, file, revision: built, freshness: !built || !head ? 'unknown' : built !== head ? 'stale' : treeState(root) !== 'clean' ? 'worktree-changed' : 'same-revision',
      nodes: Array.isArray(graph.nodes) ? graph.nodes.length : null, edges: Array.isArray(graph.edges) ? graph.edges.length : Array.isArray(graph.links) ? graph.links.length : null,
      meaning: 'Graph relationships are discovery leads. Verify original files; graph freshness does not prove intent, completeness or assurance.' };
  } catch (error) { return { present: true, freshness: 'unknown', error: error.message }; }
}

export function featureInventory(root, { scope, index = loadSpecs(root) } = {}) {
  const declared = index.manifest?.inventory;
  const patterns = scope ?? declared?.scope ?? ['**'];
  if (!Array.isArray(patterns) || !patterns.length || !patterns.every(validMapping)) throw new Error('inventory scope needs safe file mappings');
  const exclusions = Array.isArray(declared?.excluded) ? declared.excluded : [];
  const result = spawnSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: root, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
  const gitListed = result.status === 0;
  const files = unique(gitListed ? result.stdout.split('\0').filter(Boolean) : listRepositoryFiles(root));
  const omissions = [], sources = [];
  let excluded = 0, outside = 0;
  if (gitListed) {
    // --ignored=matching names ignored directories without expanding them, and
    // still finds an ignored child beneath an entirely untracked parent.
    const ignoredResult = spawnSync('git', ['status', '--porcelain=v1', '-z', '--ignored=matching', '--untracked-files=normal'], { cwd: root, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
    if (ignoredResult.status !== 0) omissions.push({ file: '(Git ignored paths)', reason: 'Git ignored-path listing failed; discovery cannot establish what was omitted.' });
    else {
      const records = ignoredResult.stdout.split('\0').filter(Boolean), paths = [];
      for (let index = 0; index < records.length; index++) {
        const record = records[index];
        if (record.startsWith('!! ')) paths.push(record.slice(3));
        if (/^[RC]|^.[RC]/.test(record)) index++;
      }
      for (const file of unique(paths)) {
        const directory = file.endsWith('/');
        const explicitlyExcluded = exclusions.some(item => directory ? item.pattern.endsWith('**') && matchesPath(item.pattern, file) : matchesPath(item.pattern, file));
        if (ignored.test(file) || explicitlyExcluded) { excluded++; continue; }
        const inScope = patterns.some(pattern => directory ? scopedDirectory(pattern, file) : matchesPath(pattern, file));
        if (!inScope) { outside++; continue; }
        if (!directory && !sourceKind(file)) continue;
        omissions.push({ file, reason: directory ? 'Git-ignored directory may contain scoped sources; contents were not read. Review it or record a reasoned exclusion.' : 'Git-ignored source was not read. Review it or record a reasoned exclusion.' });
      }
    }
  }
  for (const file of files) {
    if (ignored.test(file) || exclusions.some(item => matchesPath(item.pattern, file))) { excluded++; continue; }
    if (!patterns.some(pattern => matchesPath(pattern, file))) { outside++; continue; }
    const kind = sourceKind(file);
    if (!kind) continue;
    try {
      const path = confinedPath(root, file, { mustExist: true });
      const bytes = statSync(path).size;
      if (bytes > 4 * 1024 * 1024) { omissions.push({ file, reason: 'source exceeds 4 MiB inspection limit' }); continue; }
      const content = readFileSync(path);
      const features = index.features.filter(feature => feature.spec === file || (feature.documentation ?? []).some(ref => ref.split('#')[0] === file) || feature.files.some(pattern => matchesPath(pattern, file))).map(feature => feature.id);
      const text = content.toString('utf8');
      const pending = kind === 'test' ? [...text.matchAll(/\b(?:it|test|describe)\.(todo|skip)\s*\(/g)].map(match => ({ kind: match[1], line: text.slice(0, match.index).split('\n').length })) : [];
      sources.push({ file, kind, area: area(file), bytes, hash: contentHash(content), features, ...(pending.length ? { pending } : {}) });
    } catch (error) { omissions.push({ file, reason: error.message }); }
  }
  const source_digest = contentHash(JSON.stringify(sources.map(({ file, kind, hash }) => ({ file, kind, hash }))));
  const areas = unique(sources.map(item => item.area)).map(name => {
    const members = sources.filter(item => item.area === name);
    return { area: name, counts: Object.fromEntries(['implementation', 'documentation', 'test', 'workflow', 'package'].map(kind => [kind, members.filter(item => item.kind === kind).length])),
      features: unique(members.flatMap(item => item.features)), unassigned_implementation: members.filter(item => item.kind === 'implementation' && !item.features.length).map(item => item.file) };
  });
  const head = revision(root);
  const unmapped = sources.filter(item => item.kind === 'implementation' && !item.features.length).map(item => item.file);
  const complete = declared?.status === 'complete' && declared.source_digest === source_digest && !omissions.length && !unmapped.length && !index.findings.some(item => item.level === 'fail');
  return { schema_version: 1, operation: 'feature-inventory', subject: { revision: head, tree_state: treeState(root), source_digest },
    scope: patterns, exclusions: [{ pattern: 'generated artifacts, dependency directories, environment files and private keys', reason: 'Built-in discovery exclusion; other relevant Git-ignored paths remain named omissions without reading their contents.' }, ...exclusions],
    listing: gitListed ? 'git tracked and eligible untracked files, with path-only ignored-source leads' : 'filesystem fallback', outside_scope: outside, excluded_files: excluded,
    complete, declared_status: declared?.status ?? 'unknown', notes: declared?.notes ?? 'Semantic feature discovery has not been recorded.',
    completeness_reason: complete ? 'Recorded review matches this scoped source census; semantic completeness remains a review declaration.' : declared?.status === 'complete' && declared.source_digest !== source_digest ? 'Recorded discovery is stale; review the changed sources.' : 'Discovery is partial or has unassigned sources/omissions.',
    reviewed_features: index.features.map(feature => ({ id: feature.id, title: feature.title, spec: feature.spec, status: feature.status, documentation: feature.documentation ?? [] })),
    total_scoped_features: complete ? unique(sources.flatMap(item => item.features)).length : null,
    total_product_features: complete && patterns.length === 1 && patterns[0] === '**' && !exclusions.length ? index.features.length : null,
    sources, areas, unassigned_implementation: unmapped, unassigned_documentation: sources.filter(item => item.kind === 'documentation' && !item.features.length).map(item => item.file), omissions,
    graphify: graphStatus(root, head), findings: index.findings,
    next_actions: ['Review observable outcomes in the listed areas; files, routes and graph nodes are leads, not feature counts.', 'Keep stable feature IDs in groundworks/specs.json, including undocumented features with schema_version: 2.', 'Standardize existing documents, preserve their approved intent and link independent checks incrementally.', 'Prioritize irreversible effects, decision-bearing results, shared dependencies and evidenced protection gaps; usage importance needs usage evidence.'],
    meaning: 'A bounded source census for agent-assisted discovery. Implementation files do not establish implemented behavior, approved intent, complete feature coverage or test quality.' };
}
