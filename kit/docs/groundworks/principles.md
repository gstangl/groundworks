# Principles

Protect authorized intent and essential behavior. Resolve consequential ambiguity with the owner. Record decisions for continuation.

Keep shared instructions and routine work lean. Load relevant sources on demand. Test important obligations and observed failures. Use independent review for judgment beyond checks. [Release disposition](contracts.md#release-disposition) separates findings from permission to ship.

## Human and agent parity

Make meaningful product capabilities available to people and agents. Products offering both GUI and CLI provide functional parity by default. A suitable API can serve agents where there is no CLI.

Share business logic, validation, permissions, state and outcomes. Agents can perform and verify operations without browser automation using structured results, identifiers and errors. Preserve human approvals. Purely visual interactions need no command. Record intentional differences and reasons in the specification. Apply this to affected capabilities within scope.

## Starting or joining a project

Establish the approved outcome, runnable preview, checks and shared UI in the requested stack. Record paths and commands in `AGENTS.md`. Agree the release ladder before shipping.

Preserve existing conventions and establish the relevant baseline. Limit adoption to current work. Changing authority or stronger gates requires authorization.

Browser work follows [preview guidance](previews.md).

## Naming

Preserve technical filenames and project conventions. Otherwise use English kebab-case for files and directories. Avoid mass renames.

## Shared UI and speed

Reuse one discoverable UI library with tokens, components, examples and state/accessibility checks. Share reusable variants, keep feature behavior local and distinguish proposed components from supported ones.

Measure startup, bundles and interactions against project budgets. Measure agent overhead, interruptions and rework separately. Text size and passing tests cannot establish productivity. Graph and workflow tools stay optional.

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
