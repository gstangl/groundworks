// Groundworks pending-check protocol v1. A hard link publishes a fully written
// ticket. Each follower keeps the original inode open, even after admission.
// Nothing from a completed request can be opened by a later invocation.
import { createHash, randomUUID } from 'node:crypto';
import { closeSync, constants, fstatSync, linkSync, mkdirSync, openSync, readSync, unlinkSync, watch, writeSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

function ticket(directory, subject) {
  const identity = [subject, process.execPath, process.execArgv, process.version, process.platform,
    process.arch, Object.keys(process.env).sort().map(key => [key, process.env[key]])];
  const name = createHash('sha256').update(JSON.stringify(identity)).digest('hex');
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const path = join(directory, name);
  const id = randomUUID();
  const temp = join(directory, id);
  const fd = openSync(temp, 'wx+', 0o600);
  try {
    writeSync(fd, JSON.stringify({ pid: process.pid, id }) + '\n');
    linkSync(temp, path);
    return { fd, id, path };
  } catch (error) {
    closeSync(fd);
    if (error.code !== 'EEXIST') throw error;
    return { fd: openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK) };
  } finally {
    try { unlinkSync(temp); } catch { /* An unpublished name cannot supply a result. */ }
  }
}

function inspect(fd, retry = true) {
  const stat = fstatSync(fd);
  if (!stat.isFile() || stat.uid !== process.getuid() || (stat.mode & 0o077)) return null;
  const buffer = Buffer.alloc(256);
  const parts = buffer.toString('utf8', 0, readSync(fd, buffer, 0, buffer.length, 0)).split('\n');
  const { pid, id } = JSON.parse(parts[0]);
  if (!Number.isSafeInteger(pid) || pid <= 0 || typeof id !== 'string') return null;
  if (parts.length === 3 && parts[2] === '') {
    if (fstatSync(fd).nlink !== 0) return null;
    const { code, owner } = JSON.parse(parts[1]);
    return owner === id && Number.isInteger(code) && code >= 0 && code <= 255 ? { id, code } : null;
  }
  try { process.kill(pid, 0); }
  catch {
    // Completion may have raced the read. Only an unlinked, final entry counts.
    if (retry && fstatSync(fd).nlink === 0) return inspect(fd, false);
    return null;
  }
  return { id, waiting: stat.nlink !== 0 };
}

// Only for checks with identical inputs and observable results. Do not join
// effectful operations, fresh evidence, probes or commands consuming stdin.
export async function pendingCheck({ directory, subject, valid, waitMs, report, joined, stopped, requested = performance.now(), pollMs = 1000 }, run) {
  const alone = () => run(() => {});
  let entry;
  try { entry = ticket(directory, subject); } catch { return alone(); }
  const { fd, id, path } = entry;
  let published = Boolean(id), shareable = false;
  const retire = () => {
    if (!published) return;
    published = false;
    try { unlinkSync(path); } catch { /* An unavailable handoff must not change the check result. */ }
  };
  const admitted = (ran = true) => { shareable = ran; retire(); };
  try {
    if (id) {
      let code;
      try {
        code = await run(admitted, id);
        return code;
      } finally {
        retire();
        // Only a completed command can answer for a surviving caller.
        try {
          if (fstatSync(fd).nlink === 0) writeSync(fd, JSON.stringify({ owner: id, code: shareable && code !== 130 ? code : null }) + '\n');
        } catch { /* The other process can run independently. */ }
      }
    }
    const start = requested;
    let nextValidation = start;
    let following = false;
    for (;;) {
      let item;
      try { item = inspect(fd); } catch { /* Dead owner or unreadable ticket. */ }
      if (!item) return alone();
      if (!following) report('Waiting for the identical pending check ' + item.id);
      following = true;
      const elapsed = performance.now() - start;
      if (item.code !== undefined || performance.now() >= nextValidation) {
        if (!valid()) {
          stopped?.('checkout-changed', 2, Math.round(elapsed));
          return 2;
        }
        nextValidation = performance.now() + 10000;
      }
      if (item.code !== undefined) {
        joined?.(item.id, item.code, Math.round(elapsed));
        return item.code;
      }
      // --wait-ms limits admission. An admitted owner may run for longer.
      if (item.waiting && elapsed >= waitMs) {
        stopped?.('busy', 75, Math.round(elapsed));
        return 75;
      }
      await delay(item.waiting ? Math.min(waitMs - elapsed, pollMs) : pollMs);
    }
  } finally {
    retire();
    closeSync(fd);
  }
}

// Notifications are hints. Only the coordinator can grant a slot.
export function untilChange(lock, ms) {
  return new Promise(resolve => {
    const watchers = [];
    let pending;
    const timeout = setTimeout(finish, ms);
    function finish() {
      clearTimeout(timeout);
      clearTimeout(pending);
      for (const watcher of watchers) watcher.close();
      resolve();
    }
    function listen(dir, relevant) {
      try {
        const watcher = watch(dir, { persistent: false }, (_, name) => {
          if (!pending && relevant(name)) pending = setTimeout(finish, 100 + Math.random() * 220);
        });
        watcher.on('error', () => watcher.close());
        watchers.push(watcher);
      } catch { /* Missing directories and unsupported filesystems retain the normal timer. */ }
    }
    if (ms > 400) {
      const file = basename(lock);
      listen(dirname(lock), name => name === file || name === file + '.waiting' || name === file + '.slots');
      listen(lock + '.slots', name => /^\d+$/.test(name));
      listen(lock, name => name === 'holder.json');
    }
  });
}
