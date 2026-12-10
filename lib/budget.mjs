// The context budget: what every agent session loads before its first action,
// measured in UTF-8 bytes. A frozen snapshot makes growth visible; it is not a
// default hard limit. Crossing Codex's 32 KiB instruction-chain default fails,
// because that is where a session is truncated or paid for in full.
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { finding } from './report.mjs';
import { BUDGET_FILE, MANIFEST_FILE, entryFiles, PACKAGE_DIR, projectPath, hasGitMarker } from './paths.mjs';
import { parseFrontmatter } from './frontmatter.mjs';

// Codex's default limit for the whole AGENTS.md chain (configurable, not a
// cap), and the size past which the rulebook stops being lean.
export const AGENTS_CHAIN_DEFAULT = 32768;
export const AGENTS_SOFT_CAP = 12000;

// Instruction files a runtime picks up on its own: Codex concatenates every
// AGENTS.md from the repository root down to the directory it works in, and
// Claude Code follows @imports out of CLAUDE.md. Both cost real context that
// the root files alone do not show.
const NESTED_NAMES = ['AGENTS.override.md', 'AGENTS.md', 'CLAUDE.md'];
const SKIP_DIRS = new Set(['node_modules', '.git', '.claude', '.agents', 'legacy', 'dist', 'build', 'coverage']);
const IMPORT_PATTERN = /(^|\s)@([./][^\s)]*|[A-Za-z0-9_][^\s)]*\.md)/g;

// Everything an @import chain pulls in, transitively, that is not already one
// of the entry files. A cycle ends at the first repeat.
function measureImports(root, seedFiles) {
  const found = {};
  const seen = new Set(seedFiles);
  const queue = [...seedFiles];
  while (queue.length > 0) {
    const current = queue.shift();
    const absolute = projectPath(root, current);
    if (!existsSync(absolute)) continue;
    let text;
    try {
      text = readFileSync(absolute, 'utf8');
    } catch {
      continue;
    }
    for (const match of text.matchAll(IMPORT_PATTERN)) {
      const target = match[2];
      if (target.startsWith('~')) continue;
      const resolved = relative(root, join(dirname(absolute), target));
      if (resolved.startsWith('..') || seen.has(resolved)) continue;
      seen.add(resolved);
      if (!existsSync(projectPath(root, resolved))) continue;
      found[resolved] = Buffer.byteLength(readFileSync(projectPath(root, resolved), 'utf8'));
      queue.push(resolved);
    }
  }
  return found;
}

// The worst path through the repository: the root instruction files plus every
// nested instruction file a runtime would concatenate on the way to the
// deepest directory that has one.
function measureChain(root, rootBytes) {
  let worst = { path: '.', bytes: rootBytes, files: [] };
  const walk = (directory, carried, carriedFiles) => {
    let entries;
    try {
      entries = readdirSync(projectPath(root, directory) === root ? root : projectPath(root, directory), {
        withFileTypes: true,
      });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (!entry.isDirectory() || SKIP_DIRS.has(entry.name) || entry.name.startsWith('.')) continue;
      const child = directory === '.' ? entry.name : `${directory}${sep}${entry.name}`;
      if (hasGitMarker(projectPath(root, child))) continue;
      let bytes = carried;
      const files = [...carriedFiles];
      for (const name of NESTED_NAMES) {
        const file = `${child}${sep}${name}`;
        if (existsSync(projectPath(root, file))) {
          bytes += Buffer.byteLength(readFileSync(projectPath(root, file), 'utf8'));
          files.push(file);
        }
      }
      if (bytes > worst.bytes) worst = { path: child, bytes, files };
      walk(child, bytes, files);
    }
  };
  walk('.', rootBytes, []);
  return worst;
}

export function measure(root) {
  const files = {};
  for (const name of entryFiles(root)) {
    const file = projectPath(root, name);
    if (existsSync(file)) files[name] = Buffer.byteLength(readFileSync(file, 'utf8'));
  }
  const imports = measureImports(root, Object.keys(files));
  const rootBytes =
    Object.values(files).reduce((sum, bytes) => sum + bytes, 0) +
    Object.values(imports).reduce((sum, bytes) => sum + bytes, 0);
  const chain = measureChain(root, rootBytes);
  return {
    files,
    imports,
    skills_descriptions: measureSkillDescriptions(root),
    // nested_bytes is what the nested files add on top of the root ones, so a
    // root file growing is reported once, as that file, and not again as the
    // chain it is part of.
    chain: { ...chain, nested_bytes: chain.bytes - rootBytes },
  };
}

// A budget is missing, unreadable or usable, and the three mean different
// things: a file nobody froze is a task, a file nobody can read is a defect
// that hides every later growth.
export function budgetState(root) {
  const file = projectPath(root, BUDGET_FILE);
  if (!existsSync(file)) return { state: 'missing', budget: null, error: null };
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    return { state: 'malformed', budget: null, error: error.message };
  }
  const files = parsed?.files;
  if (!files || typeof files !== 'object' || Array.isArray(files)) {
    return { state: 'malformed', budget: null, error: 'it has no "files" object' };
  }
  return { state: 'ok', budget: parsed, error: null };
}

export function readBudget(root) {
  return budgetState(root).budget;
}

export function checkBudget(root) {
  const findings = [];
  const measured = measure(root);
  const { state, budget, error } = budgetState(root);

  if (state === 'missing') {
    findings.push(finding('warn', 'budget', 'no context budget frozen; run `groundworks budget freeze`'));
  } else if (state === 'malformed') {
    findings.push(
      finding(
        'fail',
        'budget',
        `${BUDGET_FILE} cannot be read as a frozen budget: ${error}; until it is repaired or re-frozen with \`groundworks budget freeze\`, growth of the entry files goes unnoticed`,
        { file: BUDGET_FILE },
      ),
    );
  } else {
    const frozenFiles = { ...budget.files, ...(budget.imports ?? {}) };
    for (const [name, bytes] of Object.entries({ ...measured.files, ...measured.imports })) {
      const frozen = frozenFiles[name];
      if (typeof frozen !== 'number') {
        findings.push(
          finding('warn', 'budget', `${name} is ${bytes} bytes but has no frozen entry; run \`groundworks budget freeze\``, { file: name }),
        );
      } else if (bytes > frozen) {
        findings.push(
          finding(
            'warn',
            'budget',
            `${name} is ${bytes} bytes, above its frozen ${frozen} bytes; advisory snapshot growth, not a runtime limit`,
            { file: name },
          ),
        );
      }
    }
    if (typeof budget.skills_descriptions === 'number' && measured.skills_descriptions > budget.skills_descriptions) {
      findings.push(
        finding(
          'warn',
          'budget',
          `skills_descriptions sum to ${measured.skills_descriptions} bytes, above the frozen ${budget.skills_descriptions} bytes; advisory snapshot growth, not a runtime limit`,
          { file: MANIFEST_FILE },
        ),
      );
    }
  }

  const chain = measured.chain;
  if (chain.bytes > AGENTS_CHAIN_DEFAULT) {
    const where =
      chain.path === '.'
        ? `in the root files alone (AGENTS.md is ${measured.files['AGENTS.md'] ?? 0} of them)`
        : `for work in ${chain.path}, through ${chain.files.join(', ')}`;
    findings.push(
      finding(
        'fail',
        'budget',
        `the instruction chain reaches ${chain.bytes} bytes ${where}; Codex concatenates that chain up to a configurable default of 32 KiB (${AGENTS_CHAIN_DEFAULT} bytes), so past this point a runtime truncates it or the session pays for every byte`,
        { file: chain.files[chain.files.length - 1] ?? 'AGENTS.md' },
      ),
    );
  }

  const agents = measured.files['AGENTS.md'];
  if (typeof agents === 'number' && agents > AGENTS_SOFT_CAP) {
    findings.push(
      finding('warn', 'budget', `AGENTS.md is ${agents} bytes, above the ${AGENTS_SOFT_CAP} byte guideline`, { file: 'AGENTS.md' }),
    );
  }

  return findings;
}

export function freezeBudget(root, { reason } = {}) {
  const measured = measure(root);
  const previous = readBudget(root);

  const grew = [];
  if (previous) {
    const frozenFiles = { ...(previous.files ?? {}), ...(previous.imports ?? {}) };
    for (const [name, bytes] of Object.entries({ ...measured.files, ...measured.imports })) {
      if (bytes > (frozenFiles[name] ?? 0)) grew.push(name);
    }
    if (measured.skills_descriptions > (previous.skills_descriptions ?? 0)) grew.push('skills_descriptions');
    if (measured.chain.nested_bytes > (previous.chain_nested_bytes ?? 0)) grew.push('nested instruction files');
  }
  if (grew.length > 0 && !reason) {
    throw new Error(`growth requires --reason: ${grew.join(', ')}`);
  }

  const date = today();
  const budget = {
    frozen_at: date,
    files: measured.files,
    imports: measured.imports,
    skills_descriptions: measured.skills_descriptions,
    chain_bytes: measured.chain.bytes,
    chain_nested_bytes: measured.chain.nested_bytes,
    history: [
      ...(Array.isArray(previous?.history) ? previous.history : []),
      { date, reason: reason ?? (previous ? 'refreeze after shrink' : 'initial freeze') },
    ],
  };

  const file = projectPath(root, BUDGET_FILE);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(budget, null, 2)}\n`);
  return { budget, grew };
}

function measureSkillDescriptions(root) {
  const manifestFile = projectPath(root, MANIFEST_FILE);
  if (!existsSync(manifestFile)) return 0;
  let manifest;
  try {
    manifest = JSON.parse(readFileSync(manifestFile, 'utf8'));
  } catch {
    return 0;
  }
  if (!Array.isArray(manifest?.skills)) return 0;

  let total = 0;
  for (const skill of manifest.skills) {
    if (!skill || typeof skill.name !== 'string') continue;
    const file =
      skill.source === 'package'
        ? join(PACKAGE_DIR, 'skills', `${skill.name}.md`)
        : projectPath(root, String(skill.source ?? ''));
    if (!existsSync(file)) continue;
    const { data } = parseFrontmatter(readFileSync(file, 'utf8'));
    total += Buffer.byteLength(data.description ?? '');
  }
  return total;
}

function today() {
  return new Date().toISOString().slice(0, 10);
}
