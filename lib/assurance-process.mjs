// Bounded command execution with complete, separate attempt logs. These logs
// describe what ran; they do not authenticate a CI provider or a human.
import { spawn, spawnSync } from 'node:child_process';
import { closeSync, fstatSync, mkdirSync, openSync, readSync } from 'node:fs';
import { dirname } from 'node:path';
import { createHash } from 'node:crypto';
import { confinedPath } from './references.mjs';

export function boundedInteger(value, fallback, name, { min = 1, max = 86400000 } = {}) {
  const number = value === undefined ? fallback : Number(value);
  if (!Number.isInteger(number) || number < min || number > max) throw new Error(`${name} must be an integer from ${min} to ${max}`);
  return number;
}

function logInfo(path) {
  const fd = openSync(path, 'r');
  try {
    const size = fstatSync(fd).size;
    const buffer = Buffer.alloc(Math.min(size, 4096));
    readSync(fd, buffer, 0, buffer.length, Math.max(0, size - buffer.length));
    const tail = buffer.toString('utf8').trimEnd().split('\n').slice(-10).join('\n').slice(-1000);
    const chunk = Buffer.alloc(64 * 1024);
    const hash = createHash('sha256');
    let position = 0;
    while (position < size) { const bytes = readSync(fd, chunk, 0, Math.min(chunk.length, size - position), position); if (!bytes) break; hash.update(chunk.subarray(0, bytes)); position += bytes; }
    return { tail, bytes: size, sha256: hash.digest('hex') };
  } finally { closeSync(fd); }
}

export async function executeLogged(root, command, { logPrefix, timeoutMs = 300000, env = process.env } = {}) {
  timeoutMs = boundedInteger(timeoutMs, 300000, 'timeout-ms');
  const argv = Array.isArray(command);
  if (argv ? !command.length || command.some(value => typeof value !== 'string' || !value || value.includes('\0')) : typeof command !== 'string' || !command.trim()) throw new Error('command must be a nonempty shell command or argument array');
  const stdout_file = `${logPrefix}.stdout.log`;
  const stderr_file = `${logPrefix}.stderr.log`;
  const stdoutPath = confinedPath(root, stdout_file);
  const stderrPath = confinedPath(root, stderr_file);
  mkdirSync(dirname(stdoutPath), { recursive: true });
  const stdout = openSync(stdoutPath, 'wx');
  let stderr;
  try { stderr = openSync(stderrPath, 'wx'); } catch (error) { closeSync(stdout); throw error; }
  const started_at = new Date().toISOString();
  const started = Date.now();
  let outcome;
  try {
    outcome = await new Promise(resolve => {
      let child;
      let timed_out = false;
      let interrupted = null;
      let spawnError = null;
      let cleanupPromise = Promise.resolve();
      let stopped = false;
      const stop = () => {
        if (stopped || !child?.pid) return;
        stopped = true;
        if (process.platform === 'win32') {
          spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
        } else {
          const kill = signal => { try { process.kill(-child.pid, signal); } catch (error) { if (error.code !== 'ESRCH') spawnError ??= error; } };
          kill('SIGTERM');
          cleanupPromise = new Promise(done => setTimeout(() => { kill('SIGKILL'); done(); }, 150));
        }
      };
      const onInterrupt = () => { interrupted = 'SIGINT'; stop(); };
      const onTerminate = () => { interrupted = 'SIGTERM'; stop(); };
      try { child = spawn(argv ? command[0] : command, argv ? command.slice(1) : [], { shell: !argv, cwd: root, env, detached: process.platform !== 'win32', stdio: ['ignore', stdout, stderr], windowsHide: true }); }
      catch (error) { resolve({ exit_code: 1, signal: null, timed_out, interrupted, error: error.message }); return; }
      process.on('SIGINT', onInterrupt);
      process.on('SIGTERM', onTerminate);
      const timer = setTimeout(() => { timed_out = true; stop(); }, timeoutMs);
      child.once('error', error => { spawnError = error; });
      child.once('close', async (code, signal) => {
        clearTimeout(timer);
        process.off('SIGINT', onInterrupt);
        process.off('SIGTERM', onTerminate);
        await cleanupPromise;
        resolve({ exit_code: timed_out ? 124 : interrupted ? 130 : code ?? 1, signal, timed_out, interrupted,
          error: spawnError?.message ?? (timed_out ? `Command exceeded ${timeoutMs} ms` : interrupted ? `Command interrupted by ${interrupted}` : null) });
      });
    });
  } finally { closeSync(stdout); closeSync(stderr); }
  const stdoutInfo = logInfo(stdoutPath);
  const stderrInfo = logInfo(stderrPath);
  return { ...outcome, started_at, checked_at: new Date().toISOString(), duration_ms: Date.now() - started,
    stdout_file, stderr_file, stdout_tail: stdoutInfo.tail, stderr_tail: stderrInfo.tail,
    stdout_bytes: stdoutInfo.bytes, stderr_bytes: stderrInfo.bytes, stdout_sha256: stdoutInfo.sha256, stderr_sha256: stderrInfo.sha256 };
}
