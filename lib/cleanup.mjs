// Decisions for a post-session cleanup. The skill states the same rules to the
// agent. This module does not delete anything; it says whether a recorded
// decision is still safe.

export function githubPullRequests(access) {
  if (!access || access.ok === false) return { known: false, count: null };
  return { known: true, count: access.count };
}

export function dispositionStale(recorded, current) {
  return ['tip', 'dirty', 'untracked', 'ignored'].some((key) => recorded?.[key] !== current?.[key]);
}

export function mayRemove(item) {
  if (!item || item.class === 'active' || item.class === 'unresolved') {
    return { ok: false, reason: 'active or unresolved work stays' };
  }
  if (item.recheck && dispositionStale(item.inventory, item.recheck)) {
    return { ok: false, reason: 'the tree changed after it was classified' };
  }
  if (item.activeWriter) return { ok: false, reason: 'a writer appeared' };
  if (item.uniqueIgnored && !item.ignoredBackedUp) {
    return { ok: false, reason: 'unique ignored files need their own backup; a bundle does not keep them' };
  }
  if (item.uniqueState && !item.recoveryRehearsed) {
    return { ok: false, reason: 'recovery was not rehearsed' };
  }
  if (item.ci && item.ci.passed === false) return { ok: false, reason: 'CI for the delivered revision failed' };
  return { ok: true, reason: 'rechecked and recoverable' };
}

export function completion(state) {
  const gaps = [];
  if (!state.mainClean || state.mainSha !== state.remoteMainSha) gaps.push('main does not match freshly queried remote main');
  if (state.githubKnown === false) gaps.push('pull requests are unknown');
  else if (state.openPullRequests) gaps.push('open pull requests remain');
  if (state.topicBranches) gaps.push('topic branches remain');
  if (state.extraWorktrees) gaps.push('extra worktrees remain');
  if (state.undisposed) gaps.push('a source has no disposition');
  if (!state.proof) gaps.push('delivered work has no proof');
  return { complete: gaps.length === 0, gaps };
}
