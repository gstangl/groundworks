// A small Markdown index, not a second programming language. Validation proves
// structure and identity; it cannot approve business intent or prove behavior.
import { existsSync, readFileSync, writeFileSync, readdirSync, mkdirSync, renameSync, unlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { finding } from './report.mjs';
import { hasGitMarker } from './paths.mjs';
import { confinedPath, headingSlug, markdownAnchors, checkReference } from './references.mjs';
import { loadMethods, checkMethods, METHOD_ID_PATTERN } from './methods.mjs';

export const SPECS_FILE = 'groundworks/specs.json';
export const ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const contentHash = (content) => createHash('sha256').update(content).digest('hex');
const normalize = (value) => String(value ?? '').replace(/\s+/g, ' ').trim();

export function parseFrontmatter(content) {
  const lines = content.split(/\r?\n/);
  if (lines[0] !== '---') return { metadata: {}, start: 0, errors: ['flat frontmatter is missing'] };
  const end = lines.indexOf('---', 1);
  if (end < 0) return { metadata: {}, start: 0, errors: ['frontmatter is not closed'] };
  const metadata = {};
  const errors = [];
  for (const line of lines.slice(1, end)) {
    if (!line.trim() || /^\s*#/.test(line)) continue;
    const match = line.match(/^([a-z][a-z0-9_]*):\s*(.*?)\s*$/);
    if (!match) { errors.push('frontmatter supports flat key: value lines only'); continue; }
    if (Object.hasOwn(metadata, match[1])) errors.push(`duplicate frontmatter key: ${match[1]}`);
    let value = match[2];
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
    metadata[match[1]] = value;
  }
  return { metadata, start: end + 1, errors };
}

export function listRepositoryFiles(root, { includeSymlinks = false } = {}) {
  const files = [];
  const visit = (dir, prefix = '') => {
    if (prefix && hasGitMarker(dir)) return;
    for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (['.git', 'node_modules', '.groundworks'].includes(entry.name)) continue;
      const path = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isSymbolicLink()) { if (includeSymlinks) files.push(path); continue; }
      if (entry.isDirectory()) visit(join(dir, entry.name), path);
      else if (entry.isFile()) files.push(path);
    }
  };
  visit(root);
  return files;
}

export function validMapping(pattern) {
  return typeof pattern === 'string' && pattern.length > 0 && !pattern.includes('\\') && !pattern.includes('\0') &&
    !pattern.startsWith('/') && !/^[a-z]+:/i.test(pattern) && !/[\[\]{}]/.test(pattern) &&
    pattern.split('/').every((part) => part && part !== '.' && part !== '..');
}

// Deliberately small and portable: *, ** and ? only. **/ also matches no folder.
function compileMapping(pattern) {
  let expression = '^';
  for (let index = 0; index < pattern.length; index += 1) {
    const char = pattern[index];
    if (char === '*' && pattern[index + 1] === '*') {
      if (pattern[index + 2] === '/') { expression += '(?:.*/)?'; index += 2; }
      else { expression += '.*'; index += 1; }
    } else if (char === '*') expression += '[^/]*';
    else if (char === '?') expression += '[^/]';
    else expression += char.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`${expression}$`);
}

// Cache the grammar only. Never retain a repository listing or a match result.
const mappings = new Map();
export function matchesPath(pattern, file) {
  let expression = mappings.get(pattern);
  if (!expression) {
    if (!validMapping(pattern)) return false;
    expression = compileMapping(pattern);
    if (pattern.length < 4096) {
      if (mappings.size >= 2048) mappings.delete(mappings.keys().next().value);
      mappings.set(pattern, expression);
    }
  }
  return expression.test(file);
}

export function parseSpec(content, feature, findings = []) {
  const fail = (message, line) => findings.push(finding('fail', 'specs', `feature "${feature.id}": ${message}`, { file: feature.spec, ...(line ? { line } : {}) }));
  const { metadata, start, errors } = parseFrontmatter(content);
  errors.forEach((error) => fail(error));
  if (metadata.id !== feature.id) fail('frontmatter id must match its feature id');
  if (!['draft', 'accepted'].includes(metadata.status)) fail('status must be draft or accepted');
  if (metadata.status === 'accepted' && !normalize(metadata.decision)) fail('accepted specifications need a decision source; observed code is not approval');
  const lines = content.split(/\r?\n/);
  let fence = null;
  let purpose = false;
  let purposeContent = false;
  let requirementsSection = false;
  const requirements = [];
  const anchors = markdownAnchors(content);
  let current = null;
  let scenario = false;
  let scenarioLines = [];
  const finishScenario = () => {
    if (scenario) {
      if (!scenarioLines.some((line) => line.trim())) fail(`requirement "${current?.title}": scenario needs concrete content`);
      scenarioLines = [];
    }
  };
  const finishRequirement = () => {
    if (!current) return;
    finishScenario();
    current.body = current.body.join('\n').trim();
    if (!ID_PATTERN.test(current.id ?? '')) fail(`requirement "${current.title}" needs a stable kebab-case ID`, current.line);
    if (!normalize(current.body)) fail(`requirement "${current.title}" needs a behavior statement`, current.line);
    if (!current.scenarios) fail(`requirement "${current.title}" needs at least one Scenario`, current.line);
    requirements.push(current);
    current = null;
    scenario = false;
  };
  for (let index = start; index < lines.length; index += 1) {
    const line = lines[index];
    const boundary = line.match(/^ {0,3}(`{3,}|~{3,})/);
    if (boundary) {
      if (!fence) fence = boundary[1];
      else if (boundary[1][0] === fence[0] && boundary[1].length >= fence.length) fence = null;
      if (current) (scenario ? scenarioLines : current.body).push(line);
      continue;
    }
    if (fence) { if (current) (scenario ? scenarioLines : current.body).push(line); continue; }
    const section = line.match(/^##\s+(.+?)\s*$/);
    if (section) {
      finishRequirement();
      purpose = section[1] === 'Purpose';
      requirementsSection = section[1] === 'Requirements';
      continue;
    }
    if (purpose && line.trim()) purposeContent = true;
    const requirement = line.match(/^### Requirement:\s*(.+?)\s*$/);
    if (requirement) {
      finishRequirement();
      if (!requirementsSection) fail('Requirement headings must be inside Requirements', index + 1);
      const slug = headingSlug(`Requirement: ${requirement[1]}`);
      const anchor = [...anchors].find(([id, line]) => line === index + 1 && (id === slug || id.startsWith(`${slug}-`)))?.[0];
      current = { id: null, title: requirement[1], body: [], scenarios: 0, spec: feature.spec, feature_id: feature.id, line: index + 1, anchor, status: metadata.status };
      continue;
    }
    if (!current) continue;
    const identity = line.match(/^ID:\s*(.*?)\s*$/);
    if (identity && !scenario) {
      if (current.id) fail(`requirement "${current.title}" has multiple IDs`, index + 1);
      current.id = identity[1];
      continue;
    }
    if (/^#### Scenario:\s*\S/.test(line)) {
      finishScenario();
      scenario = true;
      current.scenarios += 1;
      continue;
    }
    (scenario ? scenarioLines : current.body).push(line);
  }
  finishRequirement();
  if (!purposeContent) fail('Purpose must explain the human outcome');
  if (!requirements.length) fail('Requirements must contain at least one Requirement');
  return { ...metadata, requirements };
}

export function loadSpecs(root) {
  const findings = [];
  const output = { schema_version: 1, present: false, manifest: null, manifest_hash: null, features: [], requirements: [], findings };
  const fail = (message, file = SPECS_FILE) => findings.push(finding('fail', 'specs', message, { file }));
  let path;
  try { path = confinedPath(root, SPECS_FILE); }
  catch (error) { fail(error.message); return output; }
  if (!existsSync(path)) return output;
  output.present = true;
  let manifest;
  try {
    const content = readFileSync(path, 'utf8');
    output.manifest_hash = contentHash(content);
    manifest = JSON.parse(content);
  } catch (error) { fail(`cannot read specification index: ${error.message}`); return output; }
  output.manifest = manifest;
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest) || ![1, 2].includes(manifest.schema_version) || !Array.isArray(manifest.features)) {
    fail('specification index needs schema_version: 1 or 2 and a features array');
    return output;
  }
  output.schema_version = manifest.schema_version;
  if (manifest.inventory !== undefined) {
    const inventory = manifest.inventory;
    if (!inventory || !Array.isArray(inventory.scope) || !inventory.scope.length || !inventory.scope.every(validMapping) ||
        !Array.isArray(inventory.excluded) || !inventory.excluded.every(item => validMapping(item?.pattern) && typeof item.reason === 'string' && item.reason.trim()) ||
        !['partial', 'complete'].includes(inventory.status) || typeof inventory.notes !== 'string' || !inventory.notes.trim() ||
        (inventory.status === 'complete' && !/^[a-f0-9]{64}$/.test(inventory.source_digest ?? ''))) fail('inventory needs safe scope, reasoned exclusions, partial/complete status and notes; complete needs a source_digest');
  }
  const validIds = (value) => Array.isArray(value) && value.every((id) => typeof id === 'string' && ID_PATTERN.test(id)) && new Set(value).size === value.length;
  if (manifest.required_contracts !== undefined && !validIds(manifest.required_contracts)) fail('required_contracts must contain unique contract IDs');
  if (manifest.required_checks !== undefined && !validIds(manifest.required_checks)) fail('required_checks must contain unique check IDs');
  const seen = new Set();
  let repositoryFiles;
  for (const item of manifest.features) {
    if (!item || typeof item !== 'object' || Array.isArray(item) || !ID_PATTERN.test(item.id ?? '')) { fail('each feature needs a kebab-case id'); continue; }
    if (seen.has(item.id)) { fail(`duplicate feature id: ${item.id}`); continue; }
    seen.add(item.id);
    const feature = { files: [], depends_on: [], contracts: [], checks: [], methods: [], work: [], ...item, requirements: [] };
    if (item.title !== undefined && (typeof item.title !== 'string' || !item.title.trim() || /[\r\n]/.test(item.title))) fail(`feature "${item.id}": title must be one non-empty line`);
    if (item.observed !== undefined) {
      if (!item.observed || typeof item.observed.summary !== 'string' || !item.observed.summary.trim() || !Array.isArray(item.observed.sources) || !item.observed.sources.length || !item.observed.sources.every(ref => typeof ref === 'string')) fail(`feature "${item.id}": observed needs a summary and source references`);
      else for (const ref of item.observed.sources) findings.push(...checkReference(root, ref, { area: 'specs' }));
    }
    if (item.priority !== undefined && (!item.priority || !['high', 'medium', 'low', 'unknown'].includes(item.priority.level) || typeof item.priority.reason !== 'string' || !item.priority.reason.trim())) fail(`feature "${item.id}": priority needs a level and a concrete reason`);
    if (item.documentation !== undefined) {
      if (!Array.isArray(item.documentation) || !item.documentation.every(ref => typeof ref === 'string')) fail(`feature "${item.id}": documentation must contain source references`);
      else for (const ref of item.documentation) findings.push(...checkReference(root, ref, { area: 'specs' }));
    }
    for (const key of ['depends_on', 'contracts', 'checks']) if (!validIds(feature[key])) { fail(`feature "${item.id}": ${key} must contain unique IDs`); feature[key] = []; }
    if (!Array.isArray(feature.methods) || !feature.methods.every(id => typeof id === 'string' && METHOD_ID_PATTERN.test(id)) || new Set(feature.methods).size !== feature.methods.length) { fail(`feature "${item.id}": methods must contain unique method IDs`); feature.methods = []; }
    if (!Array.isArray(feature.files) || !feature.files.every(validMapping)) { fail(`feature "${item.id}": files must contain safe literal paths or *, **, ? globs`); feature.files = []; }
    if (!Array.isArray(feature.work) || !feature.work.every((entry) => typeof entry === 'string')) { fail(`feature "${item.id}": work must contain local artifact paths`); feature.work = []; }
    for (const file of feature.work) findings.push(...checkReference(root, file, { area: 'specs' }));
    for (const mapping of feature.files) {
      try {
        if (!/[?*]/.test(mapping)) confinedPath(root, mapping, { mustExist: true });
        else {
          repositoryFiles ??= listRepositoryFiles(root);
          if (!repositoryFiles.some((file) => matchesPath(mapping, file))) fail(`feature "${item.id}": file mapping matches no files: ${mapping}`);
        }
      } catch (error) { fail(`feature "${item.id}": ${error.message}`); }
    }
    if (manifest.schema_version === 2 && (feature.spec === undefined || feature.spec === null)) {
      Object.assign(feature, { spec: null, status: 'undocumented', decision: null, title: item.title ?? item.id });
      findings.push(finding('info', 'specs', `feature "${item.id}" has no standardized specification; intent and coverage remain unknown`, { file: SPECS_FILE }));
    } else try {
      if (typeof feature.spec !== 'string' || !feature.spec.endsWith('.md')) throw new Error('spec must name a Markdown file');
      const target = confinedPath(root, feature.spec, { mustExist: true });
      const content = readFileSync(target, 'utf8');
      const parsed = parseSpec(content, feature, findings);
      Object.assign(feature, { content, hash: contentHash(content), status: parsed.status, decision: parsed.decision ?? null, title: content.match(/^#\s+(.+)$/m)?.[1] ?? feature.id, requirements: parsed.requirements });
      if (feature.status === 'draft') findings.push(finding('info', 'specs', `feature "${item.id}" is draft; its rules are not binding`, { file: feature.spec }));
    } catch (error) { fail(`feature "${item.id}": ${error.message}`, feature.spec); }
    output.features.push(feature);
  }
  const ids = new Set();
  for (const feature of output.features) {
    for (const dependency of feature.depends_on) if (!seen.has(dependency)) fail(`feature "${feature.id}": unknown dependency ${dependency}`);
    for (const requirement of feature.requirements) {
      if (ids.has(requirement.id)) fail(`duplicate requirement ID: ${requirement.id}`, feature.spec);
      ids.add(requirement.id);
      output.requirements.push(requirement);
    }
  }
  // Cycles make a dependency declaration ambiguous even though traversal can
  // terminate safely. Report the cycle once through a stable DFS order.
  const completed = new Set();
  const visit = (id, stack = []) => {
    if (stack.includes(id)) { fail(`feature dependency cycle: ${[...stack, id].join(' -> ')}`); return; }
    if (completed.has(id)) return;
    for (const dependency of output.features.find((feature) => feature.id === id)?.depends_on ?? []) visit(dependency, [...stack, id]);
    completed.add(id);
  };
  for (const id of [...seen].sort()) visit(id);
  output.features.sort((a, b) => a.id.localeCompare(b.id));
  output.requirements.sort((a, b) => String(a.id).localeCompare(String(b.id)));
  return output;
}

export function checkSpecs(root, contracts) {
  const index = loadSpecs(root);
  const methods = loadMethods(root);
  const findings = [...index.findings, ...checkMethods(root, contracts)];
  for (const feature of index.features) for (const id of feature.methods) if (!methods.methods.some(method => method.id === id)) findings.push(finding('fail', 'specs', `feature "${feature.id}": unknown method ID: ${id}`, { file: SPECS_FILE }));
  if (contracts === undefined) return findings;
  for (const kind of ['contract', 'check']) {
    const ids = new Set(contracts.filter(entry => (entry.register_kind ?? 'contract') === kind).map(entry => entry.id));
    const key = `${kind}s`;
    const references = [...(Array.isArray(index.manifest?.[`required_${key}`]) ? index.manifest[`required_${key}`] : []), ...index.features.flatMap(feature => feature[key])];
    for (const id of new Set(references)) if (!ids.has(id)) findings.push(finding('fail', 'specs', `unknown ${kind} ID: ${id}`, { file: SPECS_FILE }));
  }
  for (const contract of contracts) {
    if (contract.requirement_id === undefined) continue;
    const requirement = index.requirements.find((item) => item.id === contract.requirement_id);
    const kind = contract.register_kind ?? 'contract';
    const fail = (message) => findings.push(finding('fail', 'specs', `${kind} "${contract.id}": ${message}`, { file: `groundworks/${kind}s.mjs` }));
    if (!requirement) { fail(`unknown requirement_id: ${contract.requirement_id}`); continue; }
    if (requirement.status !== 'accepted') fail('requirement_id must reference an accepted specification');
    if (normalize(requirement.body) !== normalize(contract.requirement)) fail('requirement must equal the canonical requirement body; change the specification first');
    if (contract.defined_in !== `${requirement.spec}#${requirement.anchor}`) fail(`defined_in must identify the canonical clause: ${requirement.spec}#${requirement.anchor}`);
  }
  return findings;
}

export function listSpecs(root) {
  const index = loadSpecs(root);
  return { schema_version: 1, features: index.features.map(({ content, requirements, ...feature }) => ({ ...feature, requirement_ids: requirements.map((requirement) => requirement.id) })), findings: index.findings };
}

export function showSpec(root, id) {
  const index = loadSpecs(root);
  const feature = index.features.find((item) => item.id === id);
  if (!feature) throw new Error(`unknown feature: ${id}`);
  return { schema_version: 1, feature, findings: index.findings.filter((item) => !item.file || [SPECS_FILE, feature.spec].includes(item.file)) };
}

export function createSpec(root, options = {}) {
  const index = loadSpecs(root);
  const existing = index.features.find(feature => feature.id === options.id);
  const { id, title = existing?.title ?? id, files = existing?.files ?? [], depends_on = existing?.depends_on ?? [], contracts = existing?.contracts ?? [], checks = existing?.checks ?? [], methods = existing?.methods ?? [], work = existing?.work ?? [] } = options;
  if (typeof id !== 'string' || !ID_PATTERN.test(id)) throw new Error('spec id must be kebab-case');
  if (typeof title !== 'string' || !title.trim() || /[\r\n]/.test(title)) throw new Error('spec title must be one non-empty line');
  if (options.status && options.status !== 'draft') throw new Error('new specifications begin as draft; acceptance requires an explicit decision in the document');
  if (![files, depends_on, contracts, checks, methods, work].every(Array.isArray)) throw new Error('files, depends_on, contracts, checks, methods and work must be arrays');
  if (!files.every(validMapping) || ![...depends_on, ...contracts, ...checks].every((value) => typeof value === 'string' && ID_PATTERN.test(value)) || !methods.every(value => typeof value === 'string' && METHOD_ID_PATTERN.test(value))) throw new Error('invalid file mapping or dependency/contract/check/method ID');
  if (index.findings.some((item) => item.level === 'fail')) throw new Error('repair the specification index before adding a feature');
  if (existing?.spec) throw new Error(`feature already exists: ${id}`);
  for (const dependency of depends_on) if (!index.features.some((feature) => feature.id === dependency)) throw new Error(`unknown dependency: ${dependency}`);
  for (const id of methods) if (!loadMethods(root).methods.some(method => method.id === id)) throw new Error(`unknown method: ${id}`);
  let repositoryFiles;
  for (const mapping of files) {
    if (!/[?*]/.test(mapping)) confinedPath(root, mapping, { mustExist: true });
    else {
      repositoryFiles ??= listRepositoryFiles(root);
      if (!repositoryFiles.some((file) => matchesPath(mapping, file))) throw new Error(`file mapping matches no files: ${mapping}`);
    }
  }
  for (const path of work) confinedPath(root, path, { mustExist: true });
  const spec = options.spec ?? `docs/specs/${id}.md`;
  if (!spec.endsWith('.md')) throw new Error('spec must name a Markdown file');
  const target = confinedPath(root, spec);
  const manifestPath = confinedPath(root, SPECS_FILE);
  if (existsSync(target)) throw new Error(`specification already exists: ${spec}`);
  const manifest = index.manifest ?? { schema_version: 1, required_contracts: [], features: [] };
  const feature = { ...(existing ? manifest.features.find(item => item.id === id) : {}), id, spec, files, depends_on, contracts, ...(checks.length ? { checks } : {}), ...(methods.length ? { methods } : {}), ...(work.length ? { work } : {}) };
  const next = { ...manifest, features: existing ? manifest.features.map(item => item.id === id ? feature : item) : [...manifest.features, feature] };
  const content = `---\nid: ${id}\nstatus: draft\ndecision: \n---\n\n# ${title}\n\n## Purpose\nDescribe the outcome for the person using this feature.\n\n## Requirements\n\n### Requirement: Describe the intended behavior\nID: ${id}-behavior\n\nDescribe one intended behavior in a short, concrete statement.\n\n#### Scenario: Give a concrete example\n- GIVEN a relevant starting state\n- WHEN a person takes an action\n- THEN describe the observable result.\n\n## Open decisions\nRecord missing intent here. Existing behavior is an observation, not approval.\n`;
  if (options.dryRun) return { schema_version: 1, created: false, spec, feature, content, manifest: next };
  mkdirSync(dirname(manifestPath), { recursive: true });
  mkdirSync(dirname(target), { recursive: true });
  const lock = confinedPath(root, 'groundworks/.specs.lock');
  const temporary = confinedPath(root, `groundworks/.specs-${randomUUID()}.tmp`);
  let locked = false;
  let created = false;
  try {
    writeFileSync(lock, '', { flag: 'wx' }); locked = true;
    const current = existsSync(manifestPath) ? contentHash(readFileSync(manifestPath)) : null;
    if (current !== index.manifest_hash) throw new Error('specification index changed during creation; retry');
    writeFileSync(temporary, `${JSON.stringify(next, null, 2)}\n`, { flag: 'wx' });
    writeFileSync(target, content, { flag: 'wx' }); created = true;
    if ((existsSync(manifestPath) ? contentHash(readFileSync(manifestPath)) : null) !== index.manifest_hash) throw new Error('specification index changed during creation; retry');
    renameSync(temporary, manifestPath);
  } catch (error) {
    if (created) unlinkSync(target);
    throw error;
  } finally {
    if (existsSync(temporary)) unlinkSync(temporary);
    if (locked) unlinkSync(lock);
  }
  return { schema_version: 1, created: true, spec, feature };
}
