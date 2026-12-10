// Whether a registry install can be repeated by CI. A local node_modules does
// not prove the credential. Findings are warnings: a project may install
// another way, and absence is not a failed product check.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { finding } from './report.mjs';

const TOKEN = /\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g;

export function checkInstallCi(root) {
  const npmrcPath = join(root, '.npmrc');
  if (!existsSync(npmrcPath)) return [];
  const npmrc = readFileSync(npmrcPath, 'utf8');
  const tokens = [...npmrc.matchAll(TOKEN)].map((match) => match[1]);
  if (!tokens.length || !/registry=/.test(npmrc)) return [];
  const findings = [];
  for (const token of tokens) {
    if (token.startsWith('GITHUB_')) {
      findings.push(finding(
        'warn',
        'install',
        `.npmrc reads ${token}. A GitHub Actions secret whose name starts with GITHUB_ is not passed to the job; rename it`,
        { file: '.npmrc' },
      ));
    }
  }
  const dir = join(root, '.github', 'workflows');
  if (!existsSync(dir)) return findings;
  for (const name of readdirSync(dir).sort()) {
    if (!name.endsWith('.yml') && !name.endsWith('.yaml')) continue;
    const file = `.github/workflows/${name}`;
    const text = readFileSync(join(dir, name), 'utf8');
    if (/\bnpm (ci|install)\b/.test(text)) {
      for (const token of tokens) {
        if (!text.includes(token)) {
          findings.push(finding(
            'warn',
            'install',
            `${file} runs npm ci or npm install without ${token} in scope`,
            { file },
          ));
        }
      }
    }
    const lines = text.split('\n');
    for (let i = 0; i < lines.length; i += 1) {
      if (!/^\s*uses:\s*/.test(lines[i])) continue;
      if (/uses:\s*(actions\/|docker:)/.test(lines[i])) continue;
      if (!/uses:\s*(\.\/|\.github\/)/.test(lines[i])) continue;
      const indent = lines[i].match(/^(\s*)/)[1].length;
      let sawSecrets = false;
      for (let j = i + 1; j < lines.length; j += 1) {
        if (lines[j].trim() === '' || lines[j].trim().startsWith('#')) continue;
        const nextIndent = lines[j].match(/^(\s*)/)[1].length;
        // `secrets:` is a sibling of `uses:` in a reusable-workflow job.
        if (nextIndent < indent) break;
        if (/^\s*secrets:\s*/.test(lines[j])) sawSecrets = true;
      }
      if (!sawSecrets) {
        findings.push(finding(
          'warn',
          'install',
          `${file} calls a workflow without secrets: inherit, so the called workflow does not receive the registry token`,
          { file },
        ));
      }
    }
  }
  return findings;
}
