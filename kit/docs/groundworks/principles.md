# Principles

Protect authorized intent and essential behavior as the product evolves. Resolve consequential ambiguity with its owner; code and plausible assumptions cannot supply a missing decision. Record decisions for continuation.

Use the smallest process and prompt context that protect the task. Keep shared instructions short and load task-specific sources only when needed. Ordinary changes need no framework ceremony. Add tests for important obligations and observed failures; choose independent review when judgment beyond checks warrants it. [Release disposition](contracts.md#release-disposition) separates findings from permission to ship.

## Starting or joining a project

Start with an approved outcome, runnable preview, checks and shared UI home in the requested stack. Installation alone is not readiness. Record actual paths and commands in `AGENTS.md`; agree the release ladder when something first ships.

For existing software, preserve conventions and establish the relevant baseline. Adopt around the current task, without whole-app migration or retrofitting contracts everywhere. Keep existing authority and stronger gates unless their change is authorized.

Browser work follows [preview guidance](previews.md).

## Naming

Technical filenames and consistent project conventions take precedence. Otherwise use English kebab-case for ordinary files/directories. Preserve runtime-required and conventional filenames. Do not mass-rename for Groundworks.

## Shared UI and speed

Use one discoverable UI foundation with tokens, components, examples and relevant state/accessibility checks. Reuse the project's library; add shared variants when useful, keeping feature-specific behavior local. Proposed components remain distinguishable from supported ones.

Measure affected startup, bundle or interaction behavior against the project's budget. Measure agent overhead separately, including human interruptions and rework. Instruction size and passing package tests do not establish productivity. Graph tools and extra workflow systems are optional; project instructions retain authority.

## Repository cleanup

Confirm repository, main folder, remote and authorized inventory. Preserve active writers and later work; only unresolved items within scope are gaps.

Inventory relevant refs, worktrees, dirty/ignored files, stashes and PRs; whole-repository passes fetch every PR page. Unreadable GitHub means unknown, not zero. Keep notes and backups outside trees being retired. Bundles omit working files; protect staged, unstaged, untracked and unique ignored state separately. Rehearse restoration and compare the recovered state, or retain the source.

Group mixed uncommitted changes by task, preserving ownership and dependencies. Reuse suitable worktrees, branches and PRs; create missing ones within authorization. Classify each source as integrate, represented, approved discard, active or unresolved. Content, not ancestry, determines squash equivalence. A backup does not authorize discarding unique work.

### Cleanup questions

Follow [owner input](../../AGENTS.md#owner-input) and ask through its structured dialog. Ask only what the request and recorded decisions leave unanswered:

- Unclear ownership: which task should receive these changes, or should they remain separate?
- Competing behavior: which observable behavior should survive integration? Explain the difference.
- Unique work: preserve or explicitly discard the identified changes? Show what would be lost.
- Missing merge authority: integrate the reviewed PRs now, or leave them pending?
- Active-work blocker: finish the safe portion and report the active work as a remaining gap, or defer the pass? Do not interrupt its writer.

Present affected work, options, consequences and a recommendation. Silence is not approval. Wait before dependent actions; continue independent work. Known decisions and authorizations stand; mechanical repairs need no renewed approval.

### Integration and finish

Land one slice at a time under the project's merge rules, retaining newer behavior. Establish required proof for that revision; reuse valid unaffected local proof and prove already checked integration by content or ancestry instead of repeating qualification. Exact-candidate CI retains its authority. Without merge authorization, stop at reviewed PRs; clean main alone does not prove their changes are integrated. Do not weaken tests, force-push, bypass hooks or hide a promotion. Merge, close-after-integration and rejection are different outcomes; leave unrelated issues alone.

Update the person's actual main folder safely. Before each deletion, recheck tip, working state and writers. A new writer stops deletion. Remove resolved trees without force; lease remote deletions to the recorded revision. Keep release refs and recovery archives.

Single-task cleanup proves integration and retires resolved resources; its branch and unrelated active work may remain. Whole-repository cleanup requires clean local main matching fetched remote main and dispositions for every inventoried resource. Report checked subjects, retained work and unresolved gaps within the commissioned scope.
