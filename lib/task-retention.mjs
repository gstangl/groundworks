// Merge discovery is advisory. Only the normal, locked cleanup path may remove a checkout.
import fs from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { assertTaskWorktree, listTasks, taskGit, taskRepository } from './task-environment.mjs';
import { localSetting, limit } from './worktree-capacity.mjs';

export function released(task, cutoff) {
  return !task.writer && !task.setup_running && !task.parked && !task.retired_at &&
    ['completed', 'review-ready'].includes(task.state) && Date.parse(task.updated_at) <= cutoff &&
    !task.apps.some(app => app.preview_starting || (app.preview && app.preview.state !== 'stopped'));
}

export function inspectMerge(root, task, execute) {
  const { main } = assertTaskWorktree(task);
  if (main !== fs.realpathSync(root) || task.main !== main || task.branch !== 'task/' + task.id ||
      task.worktree !== join(main + '-worktrees', task.id)) throw Error('Not a managed task checkout.');
  const origin = taskGit(main, 'remote', 'get-url', 'origin');
  const repository = origin.match(/^(?:https:\/\/github\.com\/|git@github\.com:)([\w.-]+\/[\w.-]+?)(?:\.git)?$/)?.[1];
  if (!repository || !['main', 'origin/main'].includes(task.base_ref)) throw Error('Unknown origin or target.');
  const head = taskGit(task.worktree, 'rev-parse', 'HEAD');
  const rows = JSON.parse(execute(main, 'gh', ['pr', 'list', '--repo', repository, '--head', task.branch,
    '--state', 'all', '--limit', '100', '--json', 'url,state,headRefOid,headRefName,baseRefName,isCrossRepository']));
  if (!Array.isArray(rows) || rows.length >= 100 || rows.some(row => !['MERGED','CLOSED'].includes(row.state))) {
    throw Error('Open PR or incomplete branch history.');
  }
  const matches = rows.filter(row => row.state === 'MERGED' && row.headRefOid === head && row.headRefName === task.branch &&
    row.baseRefName === 'main' && row.isCrossRepository === false);
  const url = matches[0]?.url;
  if (matches.length !== 1 || typeof url !== 'string' || !url.startsWith('https://github.com/' + repository + '/pull/') ||
      !/^\d+$/.test(url.slice(('https://github.com/' + repository + '/pull/').length)) ||
      (task.pr && (task.pr.url !== url || task.pr.repository !== repository || task.pr.base !== 'main'))) {
    throw Error('No unique merged PR for this exact branch and tip.');
  }
  return { url, repository, head, base: 'main' };
}

// The host can additionally protect its check queues, editors and runtime leases.
export function processBusy(path, admin) {
  const read = (command, args) => execFileSync(command, args, { encoding: 'utf8', timeout: 30000, maxBuffer: 64 * 1024 * 1024 });
  try {
    const handles = read('lsof', ['-nP', '-u', String(process.getuid()), '-Fn']);
    const commands = read('ps', ['-A', '-o', 'command=']);
    return [handles, commands].some(value => !value || value.includes(path) || value.includes(admin));
  } catch { return true; }
}

export function retentionPlan(root, { now = Date.now(), only, offset = 0 } = {}) {
  const repo = taskRepository(root);
  const maxIdle = limit(root, 'maxIdleWorktrees');
  if (!maxIdle || localSetting(root, 'autoCleanup') !== 'true' || repo.worktree !== repo.main) return [];
  const tasks = listTasks(root).filter(task => released(task, now) && fs.existsSync(task.worktree))
    .sort((a, b) => a.updated_at.localeCompare(b.updated_at) || a.id.localeCompare(b.id));
  if (only) return tasks.filter(task => task.id === only);
  // Examine excess released checkouts first. A blocked candidate still stays.
  const due = tasks.filter((task, i) => i < tasks.length - maxIdle || Date.parse(task.updated_at) <= now - 86400000 || task.pr);
  if (!due.length) return [];
  const start = offset % due.length;
  return due.slice(start).concat(due.slice(0, start));
}
