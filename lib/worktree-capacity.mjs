import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, statfsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

// Only the clone owner can opt in. Never take deletion authority from a checkout.
export function localSetting(root, key) {
  const result = spawnSync('git', ['config', '--local', '--get', 'groundworks.' + key], { cwd: root, encoding: 'utf8' });
  if (result.status === 1) return undefined;
  if (result.status !== 0) throw new Error('Cannot read local worktree settings.');
  return result.stdout.trim();
}

export class CapacityError extends Error {}

export function limit(root, key) {
  const value = localSetting(root, key);
  if (value === undefined) return null;
  if (!Number.isSafeInteger(Number(value)) || Number(value) < 1) throw new Error(`groundworks.${key} must be a positive integer.`);
  return Number(value);
}

export function checkCapacity(root, common, checkout) {
  const max = limit(root, 'maxWorktrees');
  const folder = join(common, 'worktrees');
  const advice = 'Review change reconcile and git worktree list from a retained checkout.';
  if (max && existsSync(folder) && readdirSync(folder, { withFileTypes: true }).filter(e => e.isDirectory()).length >= max) {
    throw new CapacityError(`groundworks.maxWorktrees (${max}) reached. ${advice}`);
  }
  checkFreeSpace(root, dirname(resolve(checkout)));
}

export function checkFreeSpace(root, destination) {
  const reserve = limit(root, 'minFreeGiB');
  if (reserve) {
    let parent = destination;
    while (!existsSync(parent)) parent = dirname(parent);
    const { bavail, bsize } = statfsSync(parent, { bigint: true });
    if (bavail * bsize < BigInt(reserve) * 1024n ** 3n) throw new CapacityError(`Below groundworks.minFreeGiB (${reserve}). Review change reconcile before installing or adding a worktree.`);
  }
}
