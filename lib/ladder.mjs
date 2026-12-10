// The release ladder check. groundworks-release reads the project's ladder
// from AGENTS.md: the stages, the route each moves on, who says yes for live,
// the blocking checks, how delivery is verified and the rollback rule. A
// project that selects the skill and declares no ladder leaves an agent to
// invent one at the moment it ships, which is the worst moment to improvise.
// Advisory, never a failure, and only asked where the project has a pipeline,
// the same line the cadence check draws: a freshly initialized project has
// nothing to ship yet, and telling it so is noise, not a finding.
import { existsSync, readFileSync } from 'node:fs';
import { finding } from './report.mjs';
import { projectPath } from './paths.mjs';
import { loadManifest } from './skills.mjs';
import { LANE_HOMES } from './contracts.mjs';

const AGENTS = 'AGENTS.md';
const COMMENT = /<!--[\s\S]*?-->/g;
const FENCE = /^ {0,3}(`{3,}|~{3,})[\s\S]*?^ {0,3}\1/gm;
const HEADING = /^ {0,3}#{1,6}\s.*\brelease ladder\b/im;

export function checkLadder(root) {
  const { manifest } = loadManifest(root);
  if (!manifest?.skills?.some((entry) => entry.name === 'groundworks-release')) return [];
  if (!LANE_HOMES.some((home) => existsSync(projectPath(root, home)))) return [];
  const file = projectPath(root, AGENTS);
  if (!existsSync(file)) return [];
  const prose = readFileSync(file, 'utf8').replace(COMMENT, '').replace(FENCE, '');
  if (HEADING.test(prose)) return [];
  return [
    finding(
      'warn',
      'release',
      'AGENTS.md declares no release ladder, and this project has a pipeline and groundworks-release reads one: add a "Release ladder" heading that names the stages, the route each moves on, who says yes for live, the blocking checks, how delivery is verified and the rollback rule; or deselect groundworks-release while the project does not ship',
      { file: AGENTS },
    ),
  ];
}
