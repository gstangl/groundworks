// The docs check: every relative markdown link in the kit documents must
// resolve, and so must every `@path` import in CLAUDE.md. Code is not prose:
// a link inside a fenced block or a code span is an example, not a claim.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { homedir } from 'node:os';
import { finding } from './report.mjs';
import { docFiles, projectPath } from './paths.mjs';

const LINK_PATTERN = /\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
// Claude Code imports `@path` wherever it stands in a line, not only at the
// start. The target must look like a path so that an @mention or the tail of
// an email address is not mistaken for one.
const IMPORT_PATTERN = /(?:^|[\s(])@([^\s)`'"]*[./][^\s)`'"]*)/g;
const FENCE_PATTERN = /^ {0,3}(`{3,}|~{3,})/;
const CODE_SPAN_PATTERN = /(`+)(?:(?!\1)[\s\S])*?\1/g;
const EXTERNAL = ['http://', 'https://', 'mailto:'];

export function checkDocs(root) {
  const findings = [];
  for (const file of docFiles(root)) {
    const absolute = projectPath(root, file);
    const lines = readFileSync(absolute, 'utf8').split('\n');
    const isClaude = file === 'CLAUDE.md';
    let fence = null;

    lines.forEach((text, index) => {
      const line = index + 1;
      const marker = text.match(FENCE_PATTERN)?.[1] ?? null;
      if (fence) {
        if (marker && marker[0] === fence[0] && marker.length >= fence.length) fence = null;
        return;
      }
      if (marker) {
        fence = marker;
        return;
      }

      const prose = text.replace(CODE_SPAN_PATTERN, '');
      for (const match of prose.matchAll(LINK_PATTERN)) {
        const target = unwrap(match[1]);
        if (target.startsWith('#') || EXTERNAL.some((prefix) => target.startsWith(prefix))) continue;
        const path = target.split('#')[0];
        if (!path) continue;
        if (!existsSync(resolveTarget(absolute, path))) {
          findings.push(finding('fail', 'docs', `broken link: ${target}`, { file, line }));
        }
      }

      if (isClaude) {
        for (const match of prose.matchAll(IMPORT_PATTERN)) {
          if (!existsSync(resolveTarget(absolute, match[1]))) {
            findings.push(finding('fail', 'docs', `dead import: @${match[1]}`, { file, line }));
          }
        }
      }
    });
  }
  return findings;
}

function unwrap(target) {
  return target.startsWith('<') && target.endsWith('>') ? target.slice(1, -1) : target;
}

function resolveTarget(fromFile, path) {
  if (path.startsWith('~/')) return join(homedir(), path.slice(2));
  if (isAbsolute(path)) return path;
  return resolve(dirname(fromFile), decodeURIComponent(path));
}
