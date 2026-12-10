// Guarded, agent-authored migration. The CLI cannot reconstruct business intent.
import { existsSync, readFileSync, writeFileSync, mkdirSync, renameSync, unlinkSync, statSync, chmodSync } from 'node:fs';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';
import { confinedPath, markdownAnchors } from './references.mjs';
import { loadSpecs, parseSpec, parseFrontmatter, contentHash, SPECS_FILE, ID_PATTERN } from './specs.mjs';

const normalized = value => String(value ?? '').replace(/\s+/g, ' ').trim();

export function standardizeSpec(root, id, { source, draft, expectHash, write = false } = {}) {
  if (!ID_PATTERN.test(id ?? '')) throw new Error('standardization needs a stable kebab-case feature id');
  const index = loadSpecs(root);
  if (index.findings.some(item => item.level === 'fail')) throw new Error('repair specification findings before standardization');
  const feature = index.features.find(item => item.id === id);
  source ??= feature?.spec ?? feature?.documentation?.[0]?.split('#')[0];
  if (!source?.endsWith('.md') || /^legacy\//i.test(source)) throw new Error('standardization needs --source <document.md> outside read-only legacy/');
  if (feature?.spec && feature.spec !== source) throw new Error('standardization stays at the canonical path; use spec move for a reference-preserving relocation');
  const path = confinedPath(root, source, { mustExist: true });
  const mode = statSync(path).mode & 0o777;
  const original = readFileSync(path, 'utf8');
  const hash = contentHash(original);
  const previousFindings = [];
  const previous = parseSpec(original, { id, spec: source }, previousFindings);
  const alreadyStandard = !previousFindings.some(item => item.level === 'fail');
  const title = original.match(/^#\s+(.+)$/m)?.[1] ?? feature?.title ?? id;
  const priorStatus = ['draft', 'accepted'].includes(previous.status) ? previous.status : 'draft';
  const template = alreadyStandard ? original : `---\nid: ${id}\nstatus: ${priorStatus}\ndecision: ${previous.decision ?? ''}\n---\n\n${original}\n\n## Purpose\n<Describe the observable outcome; verify existing intent sources.>\n\n## Requirements\n\n### Requirement: Describe the authorized behavior\nID: ${id}-behavior\n\n<Replace this scaffold with an authorized rule or keep the proposal draft.>\n\n#### Scenario: Independent example\n- GIVEN <a starting state>\n- WHEN <an action occurs>\n- THEN <an observable result>\n\n## Migration notes\nThe original document above is preserved verbatim. Observations do not authorize intent. Preserve approved decisions, known deviations, open decisions, existing IDs and reference headings. After acceptance, bind checks to the canonical clauses; formatting alone creates no assurance.\n`;
  let content = draft ? readFileSync(confinedPath(root, draft, { mustExist: true }), 'utf8') : template;
  const changes = [], conflicts = [];
  let candidate = null;
  if (draft) {
    const findings = [];
    candidate = parseSpec(content, { id, spec: source }, findings);
    for (const item of findings.filter(item => item.level === 'fail')) conflicts.push(item.message);
    const identities = new Set(index.requirements.filter(item => item.feature_id !== id).map(item => item.id));
    for (const requirement of candidate.requirements) {
      if (identities.has(requirement.id)) conflicts.push(`requirement ID already exists: ${requirement.id}`);
      identities.add(requirement.id);
    }
    if (/<(?:Describe|Replace|a starting state|an action occurs|an observable result)/.test(content)) conflicts.push('replace the migration scaffold before applying');
    const anchors = markdownAnchors(content);
    const originalOffset = content.indexOf(original);
    const precedingLines = originalOffset < 0 ? null : content.slice(0, originalOffset).split(/\r?\n/).length - 1;
    for (const [anchor, line] of markdownAnchors(original)) {
      if (!anchors.has(anchor) || (!alreadyStandard && precedingLines !== null && anchors.get(anchor) !== precedingLines + line)) conflicts.push(`original reference heading would be lost or shadowed: #${anchor}`);
    }
    if (['draft', 'accepted'].includes(previous.status) && (candidate.status !== previous.status || candidate.decision !== previous.decision)) conflicts.push('standardization cannot change the existing acceptance decision; edit intended behavior separately');
    for (const requirement of previous.requirements.filter(item => ID_PATTERN.test(item.id ?? '') && normalized(item.body))) {
        const next = candidate.requirements.find(item => item.id === requirement.id);
        if (!next || normalized(next.body) !== normalized(requirement.body)) conflicts.push(`existing canonical rule would change: ${requirement.id}; use an explicit specification change`);
    }
    if (alreadyStandard) {
      // Preserve all source text when normalizing an existing standard document,
      // apart from flat frontmatter formatting and whitespace-only differences.
      const body = value => value.split(/\r?\n/).slice(parseFrontmatter(value).start).join('\n');
      if (normalized(body(content)) !== normalized(body(original))) conflicts.push('standardization must preserve existing prose and examples; use a separate reviewed spec change');
    } else if (!content.includes(original)) conflicts.push('legacy migration must preserve the complete original document verbatim in Existing documentation');
    if (expectHash && expectHash !== hash) conflicts.push('source changed since the migration preview');
    if (write && expectHash !== hash) conflicts.push('--write needs --expect-hash from the source preview');
    changes.push({ file: source, before_hash: hash, after_hash: contentHash(content), content });
  }
  const manifest = index.manifest ?? { schema_version: 2, features: [] };
  const nextFeature = { ...(feature ? manifest.features.find(item => item.id === id) : { id, files: [], depends_on: [], contracts: [], checks: [] }), spec: source };
  const next = { ...manifest, features: feature ? manifest.features.map(item => item.id === id ? nextFeature : item) : [...manifest.features, nextFeature] };
  const result = { schema_version: 1, operation: 'spec-standardize', feature: id, source, before_hash: hash, already_standard: alreadyStandard,
    template, candidate: candidate ? { status: candidate.status, decision: candidate.decision, requirement_ids: candidate.requirements.map(item => item.id) } : null,
    changes, manifest: next, conflicts, written: false,
    instructions: 'Review original decisions, registered clauses and independent examples. Keep unknown intent draft. Preserve original prose, IDs, headings and open deviations; place the original document before added headings to preserve its anchors. Preview --draft <file>; apply with its source --expect-hash and --write. Standardization is not quality assurance.' };
  if (!draft || !write || conflicts.length) return result;
  const manifestPath = confinedPath(root, SPECS_FILE);
  const lock = confinedPath(root, 'groundworks/.specs.lock');
  const token = randomUUID();
  const temporarySpec = confinedPath(root, `${source}.${token}.tmp`);
  const temporaryIndex = confinedPath(root, `groundworks/.specs-${token}.tmp`);
  mkdirSync(dirname(manifestPath), { recursive: true });
  let locked = false, replaced = false;
  try {
    writeFileSync(lock, '', { flag: 'wx' }); locked = true;
    const guard = () => {
      if (contentHash(readFileSync(path)) !== hash || (existsSync(manifestPath) ? contentHash(readFileSync(manifestPath)) : null) !== index.manifest_hash) throw new Error('source or specification index changed during standardization; no changes applied');
    };
    guard();
    writeFileSync(temporarySpec, content, { flag: 'wx' });
    chmodSync(temporarySpec, mode);
    writeFileSync(temporaryIndex, `${JSON.stringify(next, null, 2)}\n`, { flag: 'wx' });
    guard();
    renameSync(temporarySpec, path); replaced = true;
    renameSync(temporaryIndex, manifestPath);
  } catch (error) {
    if (replaced) writeFileSync(path, original);
    throw error;
  } finally {
    for (const temporary of [temporarySpec, temporaryIndex]) if (existsSync(temporary)) unlinkSync(temporary);
    if (locked) unlinkSync(lock);
  }
  return { ...result, written: true };
}
