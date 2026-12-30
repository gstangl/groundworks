import fs from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { confinedPath } from './references.mjs';
import { limit, checkCapacity, CapacityError } from './worktree-capacity.mjs';

const alive = pid => {
  try { process.kill(pid, 0); return true; }
  catch (error) { return error.code !== 'ESRCH'; }
};
export const working = (task, now = Date.now()) => !task.retired_at && !task.parked &&
  (Boolean(task.setup_running) || Date.parse(task.writer?.expires_at) > now ||
   (task.state === 'active' && Date.parse(task.workspace_until) > now));

function reviewLeases(folder) {
  let count = 0;
  for (const file of fs.readdirSync(folder).filter(name => /^review-[a-f0-9-]+\.json$/.test(name))) {
    const path = join(folder, file);
    const lease = JSON.parse(fs.readFileSync(confinedPath(folder, file), 'utf8'));
    if (fs.existsSync(lease.path) && lease.until > Date.now()) count++;
    else fs.unlinkSync(path);
  }
  return count;
}

// Only the first live requester tests capacity. Keep its place until the
// reservation is durable. Releasing a writer never waits on the queue.
export function admit(repo, id, checkout, tasks, enqueue, operation) {
  const max = limit(repo.worktree, 'maxActiveWorktrees');
  if (!max) return operation(false);
  const folder = confinedPath(repo.common, 'groundworks/admission', { allowDirectory: true });
  fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
  const token = randomUUID();
  // Serialize publication so a descheduled producer cannot insert an earlier
  // ticket after another process already observed itself at the front.
  const ticket = enqueue(() => {
    const name = String(process.hrtime.bigint()).padStart(24, '0') + '-' + process.pid + '-' + token;
    fs.writeFileSync(join(folder, name), id, { flag: 'wx', mode: 0o600 });
    return name;
  });
  const path = join(folder, ticket);
  const sleep = new Int32Array(new SharedArrayBuffer(4));
  let waiting = false;
  try {
    for (;;) {
      const first = fs.readdirSync(folder).filter(file => /^\d{24}-\d+-[a-f0-9-]+$/.test(file)).sort().find(file => {
        if (alive(Number(file.split('-')[1]))) return true;
        fs.rmSync(join(folder, file), { force: true });
        return false;
      });
      let reason = 'another request is first';
      if (first === ticket) {
        const occupied = tasks().filter(task => working(task) && task.id !== id).length + reviewLeases(folder);
        reason = occupied + '/' + max + ' active workspaces';
        if (occupied < max) {
          let allowed = true;
          if (checkout) {
            try { checkCapacity(repo.worktree, repo.common, checkout); }
            catch (error) {
              if (!(error instanceof CapacityError)) throw error;
              allowed = false;
              reason = error.message;
            }
          }
          if (allowed) {
            const result = operation(true);
            if (checkout && id.startsWith('review-') && fs.existsSync(checkout) && !tasks().some(t => t.worktree === checkout)) {
              fs.writeFileSync(join(folder, 'review-' + token + '.json'),
                JSON.stringify({ path: checkout, until: Date.now() + 3600000 }), { flag: 'wx', mode: 0o600 });
            }
            return result;
          }
        }
      }
      if (!waiting) process.stderr.write('Waiting for a workspace for ' + id + ' (' + reason + ').\n');
      waiting = true;
      Atomics.wait(sleep, 0, 0, first === ticket ? 1500 : 500);
    }
  } finally { fs.rmSync(path, { force: true }); }
}
