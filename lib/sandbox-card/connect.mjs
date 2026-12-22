// Registers `groundworks sandbox mcp` once with the coding agents on this machine, through their own commands.
// Homebrew may not write to a home directory during an upgrade, so the first command of the installed CLI does it.
// The entry names Homebrew's stable link: later upgrades need no change to it.
import { spawnSync } from 'node:child_process';
import { accessSync, constants, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, delimiter, dirname, join, resolve } from 'node:path';
import { PACKAGE_DIR } from '../paths.mjs';

const NAME = 'groundworks', ARGS = ['sandbox', 'mcp'];
const PREFIXES = ['/opt/homebrew', '/usr/local', '/home/linuxbrew/.linuxbrew'];
const RETRY = 24 * 60 * 60 * 1000;
const AGENTS = {
  // `place` tells two agent homes apart.
  claude: {
    title: 'Claude Code', place: (env, home) => join(real(env.CLAUDE_CONFIG_DIR ? resolve(home, env.CLAUDE_CONFIG_DIR) : home), '.claude.json'),
    // `claude mcp get` would start the server and look at project entries too; the user entry is in this file.
    look: ({ place, env, home }) => {
      // Claude Code still prefers this older file where it exists.
      const older = join(env.CLAUDE_CONFIG_DIR ? resolve(home, env.CLAUDE_CONFIG_DIR) : join(home, '.claude'), '.config.json');
      let raw;
      try { raw = readFileSync(existsSync(older) ? older : place, 'utf8').replace(/^\uFEFF/, ''); } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
      return raw.trim() ? JSON.parse(raw).mcpServers?.[NAME] ?? null : null;
    },
    add: (command) => ['mcp', 'add', '--scope', 'user', NAME, '--', command, ...ARGS], remove: ['mcp', 'remove', '--scope', 'user', NAME],
  },
  codex: {
    title: 'Codex', place: (env, home) => real(env.CODEX_HOME ? resolve(home, env.CODEX_HOME) : join(home, '.codex')),
    look: ({ run }) => {
      const out = run(['mcp', 'get', NAME, '--json']);
      if (out.status === 0) return JSON.parse(out.stdout).transport ?? {};
      if (/no mcp server/i.test(`${out.stdout}${out.stderr}`)) return null;
      throw new Error(out.stderr || out.stdout || 'no answer');
    },
    add: (command) => ['mcp', 'add', NAME, '--', command, ...ARGS], remove: ['mcp', 'remove', NAME],
  },
};

/** The same place always gets the same name, also through a link or before it exists. */
function real(path) {
  try { return realpathSync(path); } catch { const up = dirname(path); return up === path ? path : join(real(up), basename(path)); }
}
const executable = (file) => { try { accessSync(file, constants.X_OK); return true; } catch { return false; } };
const onPath = (name, env) => (env.PATH ?? '').split(delimiter).filter(Boolean).map((dir) => join(dir, name)).find(executable);

/**
 * `auto` adds only what was never decided here; an entry the person removed or replaced stays as it is.
 * Returns the result per agent, and `unsaved` when the decision could not be remembered.
 */
export function connectCard({ auto = false, remove = false, env = process.env, home = homedir(), prefixes = PREFIXES, now = Date.now() } = {}) {
  const file = join(home, '.local/share/groundworks/chat-card.json'), at = new Date(now).toISOString();
  // `off` is the person's decision for this machine, also for an agent installed later.
  let known = {}, off = false;
  try { ({ agents: known = {}, off = false } = JSON.parse(readFileSync(file, 'utf8'))); } catch { /* first time */ }
  if (auto && off) return { agents: [] };
  const save = () => {
    const temp = `${file}.${process.pid}`;
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(temp, `${JSON.stringify({ schema_version: 1, off, agents: known }, null, 2)}\n`);
    renameSync(temp, file);
  };
  const run = (command, args) => spawnSync(command, args, { env, cwd: home, encoding: 'utf8', timeout: 15_000, input: '' });
  const agents = [], todo = [];
  for (const [id, agent] of Object.entries(AGENTS)) {
    const cli = onPath(id, env), place = agent.place(env, home), key = `${id}:${place}`, before = known[key];
    if (!cli) { if (!auto) agents.push({ agent: agent.title, state: 'not-installed' }); continue; }
    // `pending` is a run that another command has just begun, or one that broke off before it changed anything.
    if (auto && before && !(['failed', 'pending'].includes(before.state) && now - Date.parse(before.at) > RETRY)) continue;
    todo.push({ agent, key, place, run: (args) => run(cli, args) });
  }
  if (!todo.length && !remove) return { agents };

  let command = null;
  if (!remove) {
    command = prefixes.map((prefix) => join(prefix, 'bin', NAME)).find(executable) ?? null;
    // An older installation refuses the command; naming it would leave a broken entry.
    if (command && run(command, ARGS).status !== 0) command = null;
    if (!command) return { agents: auto ? [] : [...agents, ...todo.map(({ agent }) => ({ agent: agent.title, state: 'needs-homebrew' }))] };
  }
  // What cannot be remembered would be done again with every command, against the person's decision.
  let unsaved;
  const remember = () => { try { save(); return true; } catch (error) { unsaved = `${file}: ${error.code ?? error.message}`; return false; } };
  off = remove;
  if (auto) for (const { key } of todo) known[key] = { state: 'pending', at };
  if (!remember() && auto) return { agents: [] };

  // Only an entry that runs Homebrew's Groundworks is the card's own.
  const own = (entry) => prefixes.some((prefix) => entry.command === join(prefix, 'bin', NAME)) && JSON.stringify(entry.args) === JSON.stringify(ARGS);
  for (const { agent, key, place, run: ask } of todo) {
    // What is remembered may differ from what is said: a failed removal must never count as a failed registration.
    const settle = (state, detail, remembered = state) => {
      known[key] = { state: remembered, at };
      remember();
      agents.push({ agent: agent.title, state, ...(detail ? { detail: detail.trim().split('\n')[0] } : {}) });
    };
    let entry;
    try { entry = agent.look({ place, env, home, run: ask }); } catch (error) { settle('failed', error.message, remove ? 'remove-failed' : 'failed'); continue; }
    if (remove && !entry) { settle('absent', '', 'removed'); continue; }
    if (remove && !own(entry)) { settle('foreign', '', 'removed'); continue; }
    if (entry && !remove) { settle('present'); continue; }
    // From here on the entry may exist even if this run breaks off, and the person may already have removed it again.
    if (auto) { known[key] = { state: 'adding', at }; if (!remember()) continue; }
    const out = ask(remove ? agent.remove : agent.add(command)), words = `${out.stdout ?? ''}${out.stderr ?? ''}`;
    if (out.status === 0) settle(remove ? 'removed' : 'added');
    else if (!remove && /already exists/i.test(words)) settle('present');
    else settle('failed', words || 'no answer', remove ? 'remove-failed' : out.status === null ? 'adding' : 'failed');
  }
  return { agents, ...(unsaved ? { unsaved } : {}) };
}

const WORDS = {
  added: 'added; new sessions can show sandbox rounds as a card', present: 'already has an entry named groundworks; left as it is', removed: 'removed; it is not added again on its own',
  absent: 'no entry here; none is added on its own', foreign: 'the entry named groundworks is not the card\'s; left as it is, and none is added on its own',
  failed: 'could not be changed', 'not-installed': 'not installed', 'needs-homebrew': 'needs the current Homebrew installation: brew upgrade groundworks',
};
export const connectText = ({ agents, unsaved }) => [
  ...agents.map((r) => `${r.agent}: ${WORDS[r.state]}${r.detail ? ` (${r.detail})` : ''}`),
  ...(unsaved ? [`This could not be remembered (${unsaved}). Set GROUNDWORKS_NO_CHAT_CARD=1 to keep the card from being added on its own.`] : []),
].join('\n');
export const connected = ({ agents, unsaved }) => !unsaved && agents.some((r) => ['added', 'present', 'removed', 'absent', 'foreign'].includes(r.state)) && !agents.some((r) => r.state === 'failed');

/** Whether this process is the Homebrew installation. A checkout or a project's own copy never changes agent settings. */
const inCellar = () => { try { return /\/Cellar\/groundworks\//.test(realpathSync(PACKAGE_DIR)); } catch { return false; } };

export function connectAfterUpgrade({ env = process.env, installed = inCellar(), ...options } = {}) {
  if (!installed || env.CI || env.GROUNDWORKS_NO_CHAT_CARD) return;
  try {
    const result = connectCard({ auto: true, env, ...options });
    const undo = result.agents.some((r) => r.state === 'added') ? ' (undo with groundworks sandbox connect --remove)' : '';
    // Standard output belongs to the command itself, often as JSON.
    if (result.agents.length) console.error(`Groundworks chat card${undo}\n${connectText(result)}`);
  } catch { /* the person's command matters more */ }
}
