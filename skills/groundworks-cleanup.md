---
name: groundworks-cleanup
description: Retire a task's resolved resources or reconcile an authorized repository inventory. Use when asked to clean up branches, worktrees and pull requests; completion follows that scope.
---

Use [cleanup guidance](docs/groundworks/principles.md#repository-cleanup). For one task, use [task cleanup](docs/groundworks/tasks.md#finish); do not retire other tasks or claim global cleanup. Pushing, merging and deletion need authorization; existing permission stands.

Fetch and inventory the commissioned resources, their writers, ignored files and pull requests. Secure recovery outside source trees. Classify items as integrate, represented, approved discard, active or unresolved. Group mixed uncommitted changes by task; reuse suitable worktrees, branches and PRs, creating missing ones within authorization. Preserve active and later work.

Resolve mechanical conflicts. For unclear task ownership, competing behavior, discarding unique work, missing merge authority or active-work blockers, ask through the structured dialog of [owner input](AGENTS.md#owner-input). Explain affected work, options, consequences and recommendation. Wait before dependent actions; continue independent work.

Land checked slices under the merge rules. Without merge authority, leave reviewed PRs pending and report incomplete integration. Recheck every deletion and rehearse recovery; retain unrecoverable sources.

Done means the commissioned resources are resolved and integration is proven. Single-task cleanup may retain its branch and unrelated active work. Whole-repository cleanup additionally requires clean main matching fetched remote main and dispositions for every inventoried PR, branch and worktree. Preserve release refs and archives. Report checked subjects, remaining items and scope.
