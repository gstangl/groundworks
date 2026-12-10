// Preloaded into a check's Node processes (NODE_OPTIONS --require) to record
// which repository files the check can depend on: loaded modules, file reads,
// directory listings, existence probes and files handed to child processes.
// Anything it cannot observe is written as an "open" reason, and an open
// record never lets a check be skipped. It records; it changes no behavior.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const childProcess = require('node:child_process');
const { fileURLToPath } = require('node:url');
const { threadId } = require('node:worker_threads');

const root = process.env.GROUNDWORKS_TRACE_ROOT;
const directory = process.env.GROUNDWORKS_TRACE_DIR;
if (root && directory && !globalThis.__groundworksInputTracer) {
  globalThis.__groundworksInputTracer = true;
  const original = { openSync: fs.openSync, writeSync: fs.writeSync, statSync: fs.statSync };
  const seen = new Set();
  let descriptor;
  let tracing = true;
  const write = (kind, value) => {
    const key = kind + '\0' + value;
    if (seen.has(key)) return;
    seen.add(key);
    try {
      descriptor ??= original.openSync(path.join(directory, `${process.pid}-${threadId}.jsonl`), 'a', 0o600);
      original.writeSync(descriptor, JSON.stringify([kind, value]) + '\n');
    } catch { tracing = false; }
  };
  const inside = value => {
    let text = value;
    if (Buffer.isBuffer(text)) text = text.toString();
    else if (text instanceof URL) { try { text = fileURLToPath(text); } catch { return null; } }
    if (typeof text !== 'string' || !text || text.includes('\0')) return null;
    const absolute = path.resolve(text);
    if (absolute === root) return '.';
    if (!absolute.startsWith(root + path.sep)) return null;
    return absolute.slice(root.length + 1).split(path.sep).join('/');
  };
  // Dependencies resolve through the lockfile; evidence and logs are outputs.
  const ignored = relative => /(?:^|\/)node_modules(?:\/|$)/.test(relative) || relative === '.groundworks' || relative.startsWith('.groundworks/');
  const note = (kind, value) => {
    if (!tracing) return;
    const relative = inside(value);
    if (relative === null || ignored(relative)) return;
    if (relative === '.git' || relative.startsWith('.git/')) { write('open', 'reads Git metadata directly'); return; }
    write(kind, relative);
  };
  // r: content, d: exists as a directory, a: absent, l: directory entries, t: whole tree.
  const present = value => {
    const relative = inside(value);
    if (relative === null) return;
    let stats;
    try { stats = original.statSync(path.resolve(root, relative), { throwIfNoEntry: false }); } catch { stats = undefined; }
    note(stats === undefined ? 'a' : stats.isDirectory() ? 'd' : 'r', value);
  };
  // Only modes that can read existing bytes make the file an input.
  const reads = flags => flags === undefined || typeof flags === 'number' || /^(?:r|a[sx]?\+)/.test(String(flags));
  const listKind = options => options && typeof options === 'object' && options.recursive ? 't' : 'l';
  const before = {
    readFile: args => typeof args[0] !== 'number' && present(args[0]),
    open: args => (typeof args[1] === 'function' || reads(args[1])) && present(args[0]),
    createReadStream: args => present(args[0]),
    readdir: args => note(listKind(args[1]), args[0]),
    opendir: args => note(listKind(args[1]), args[0]),
    probe: args => present(args[0]),
    copy: args => { const relative = inside(args[0]); if (relative === null) return; let stats; try { stats = original.statSync(path.resolve(root, relative), { throwIfNoEntry: false }); } catch { stats = undefined; } note(stats?.isDirectory() ? 't' : stats ? 'r' : 'a', args[0]); },
    glob: args => note('t', (args[1] && typeof args[1] === 'object' && args[1].cwd) || process.cwd()),
  };
  const wrap = (owner, name, hook) => {
    const target = owner?.[name];
    if (typeof target !== 'function') return;
    const wrapped = function (...args) { try { hook(args); } catch { /* recording never alters the call */ } return Reflect.apply(target, this, args); };
    Object.defineProperties(wrapped, Object.getOwnPropertyDescriptors(target));
    try { owner[name] = wrapped; } catch { write('open', `cannot observe fs.${name}`); }
  };
  const plan = [
    [['readFileSync', 'readFile'], before.readFile], [['openSync', 'open'], before.open], [['createReadStream'], before.createReadStream],
    [['readdirSync', 'readdir'], before.readdir], [['opendirSync', 'opendir'], before.opendir],
    [['existsSync', 'exists', 'statSync', 'stat', 'lstatSync', 'lstat', 'accessSync', 'access', 'realpathSync', 'realpath', 'readlinkSync', 'readlink'], before.probe],
    [['cpSync', 'cp', 'copyFileSync', 'copyFile'], before.copy], [['globSync', 'glob'], before.glob],
  ];
  for (const [names, hook] of plan) for (const name of names) wrap(fs, name, hook);
  for (const [name, hook] of [['readFile', before.readFile], ['open', before.open], ['readdir', before.readdir], ['opendir', before.opendir],
    ['stat', before.probe], ['lstat', before.probe], ['access', before.probe], ['realpath', before.probe], ['readlink', before.probe],
    ['cp', before.copy], ['copyFile', before.copy], ['glob', before.glob]]) wrap(fs.promises, name, hook);

  if (typeof Module.registerHooks === 'function') {
    Module.registerHooks({ load(url, context, nextLoad) {
      if (typeof url === 'string' && url.startsWith('file:')) { try { note('r', fileURLToPath(url)); } catch { /* not a local file */ } }
      return nextLoad(url, context);
    } });
  } else write('open', `Node ${process.version} cannot observe module loading`);

  // Child processes: a Node child inherits this preload through NODE_OPTIONS.
  // Repository files named on a command line are inputs. A child that could
  // read the repository unobserved leaves the record open.
  const marker = __filename;
  // A program is observed when it is Node or a Node script (such as a
  // node_modules/.bin shim): it inherits the preload through NODE_OPTIONS.
  const nodeProgram = (command, cwd, env) => {
    if (command === process.execPath || /^node(?:\.exe)?$/.test(path.basename(command))) return true;
    const directories = command.includes('/') ? [cwd] : String(env.PATH ?? '').split(path.delimiter).filter(Boolean);
    for (const directory of directories) {
      const candidate = path.resolve(directory, command);
      let descriptor;
      try {
        descriptor = original.openSync(candidate, 'r');
        const head = Buffer.alloc(128);
        const bytes = fs.readSync(descriptor, head, 0, head.length, 0);
        const line = head.subarray(0, bytes).toString('latin1').split('\n')[0];
        return line.startsWith('#!') && /\bnode\b/.test(line);
      } catch { /* not here */ } finally { if (descriptor !== undefined) fs.closeSync(descriptor); }
    }
    return false;
  };
  const shells = new Set(['sh', 'bash', 'zsh', 'dash']);
  const builtins = new Set(['cd', 'echo', 'true', 'false', 'exit', 'export', 'set', 'unset', ':', 'printf']);
  // Programs a shell command line starts, or null when the line is not simple enough to know.
  const shellPrograms = script => {
    if (/[`<]|\$\(/.test(script)) return null;
    const programs = [];
    for (const segment of script.split(/&&|\|\||[;|\n]/)) {
      const words = segment.trim().split(/\s+/).filter(Boolean).map(word => word.replace(/^['"]|['"]$/g, ''));
      while (words.length && (/^[A-Za-z_][A-Za-z0-9_]*=/.test(words[0]) || words[0] === 'exec' || words[0] === 'env')) words.shift();
      if (words.length && !builtins.has(words[0])) programs.push(words[0]);
    }
    return programs;
  };
  const child = (file, args, options, shell) => {
    const settings = options && typeof options === 'object' ? options : {};
    const cwd = typeof settings.cwd === 'string' ? settings.cwd : settings.cwd instanceof URL ? fileURLToPath(settings.cwd) : process.cwd();
    const list = Array.isArray(args) ? args.map(String) : [];
    const words = shell ? String(file).split(/\s+/).filter(Boolean) : [String(file), ...list];
    const env = settings.env ?? process.env;
    const traced = String(env.NODE_OPTIONS ?? '').includes(marker) && env.GROUNDWORKS_TRACE_DIR === directory;
    // A shell line counts as observed only when every program it starts is Node.
    const script = shell ? String(file) : settings.shell ? words.join(' ') : shells.has(path.basename(String(file))) && list.includes('-c') ? list[list.indexOf('-c') + 1] ?? '' : null;
    const programs = script === null ? [String(file)] : shellPrograms(script);
    const node = programs !== null && programs.every(program => nodeProgram(program, cwd, env));
    for (const word of words) {
      const candidate = path.resolve(cwd, word);
      const relative = inside(candidate);
      if (relative === null || relative === '.' || ignored(relative)) continue;
      let stats;
      try { stats = original.statSync(candidate, { throwIfNoEntry: false }); } catch { stats = undefined; }
      if (stats?.isFile()) note('r', candidate);
      else if (stats?.isDirectory() && !node) note('t', candidate);
    }
    if (inside(cwd) === null || ignored(inside(cwd))) return;
    if (node) { if (programs.length && !traced) write('open', 'starts a Node process without input tracing'); return; }
    const unobserved = programs === null ? 'a shell line with substitution or redirection' : programs.filter(program => !nodeProgram(program, cwd, env)).map(program => path.basename(program)).join(', ');
    write('open', `runs ${unobserved || 'a command'} inside the repository unobserved`);
  };
  const wrapChild = (name, shell) => {
    const target = childProcess[name];
    const wrapped = function (...args) {
      try {
        const list = Array.isArray(args[1]) ? args[1] : [];
        const options = args.slice(1).find(value => value && typeof value === 'object' && !Array.isArray(value));
        if (name === 'fork') child(process.execPath, [args[0], ...list], options, false);
        else child(args[0], list, options, shell);
      } catch { write('open', `cannot observe child_process.${name}`); }
      return Reflect.apply(target, this, args);
    };
    Object.defineProperties(wrapped, Object.getOwnPropertyDescriptors(target));
    childProcess[name] = wrapped;
  };
  for (const [name, shell] of [['spawn', false], ['spawnSync', false], ['execFile', false], ['execFileSync', false], ['fork', false], ['exec', true], ['execSync', true]]) wrapChild(name, shell);
  Module.syncBuiltinESMExports();
  // The program, and its first argument as given (a subcommand is not a path).
  write('process', [inside(process.argv[1] ?? '') ?? path.basename(String(process.argv[1] ?? '')), ...process.argv.slice(2, 3).map(String)].join(' '));
  write('cwd', inside(process.cwd()) ?? '');
}
