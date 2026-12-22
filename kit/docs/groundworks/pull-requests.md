# Resolve pull requests

Use `groundworks-pull-request` for selected PRs or a bounded backlog. Prepare and repair within accepted intent. Invocation alone grants no remote mutation, merge, rejection, release, deployment or deletion authority; retain existing permissions.

First use without an execution decision, or material workflow changes, follows [execution setup](pr-ci-setup.md). Reuse settled choices and required CI.

For manual or recurring batches, use the [bounded batch playbook](pr-batches.md).

## Establish the queue

Confirm repository, remote, target branch, merge rules and deployment effects. Inventory every open PR, including drafts, with pagination. Record selected PRs, permissions and conditions in existing task or PR records; later arrivals stay outside that batch unless requested. Read full diffs, discussions and linked intent. Distinguish actual dependencies, overlap and blockers. Process prerequisites first while continuing independent work. Preserve intentional stacked bases.

Map heads, bases, worktrees and writers. Reuse an inactive matching `groundworks-portless` environment or isolate the exact head. Forks need their actual source remote. Preserve dirty and ignored work; coordinate active writers before changing branches or pushing.

## Prepare one candidate

Inspect accepted behavior, reproduce defects, resolve mechanical conflicts and assess current-base integration. Preserve meaningful review objections. Competing product behavior needs an authorized choice; selecting a conflict side cannot supply it.

Own technical preparation. Do not ask the owner to select checks or approve mechanical work already authorized. Use an implement/check/repair loop. If a failure repeats twice without new evidence, retain its cause, attempts and next step and continue independent PRs. Existing authorization may delegate design choices; do not reopen settled questions.

Check risky changes with the cheapest sufficient existing check under [verification](verification.md); full qualification and CI belong to the staging and production transitions unless the project makes them a merge condition. Separate local checks, provider CI, [independent review](assurance.md#reviewer-independence) and owner acceptance. Missing review stays missing. Do not repeat unaffected qualification merely because main moved.

For visual work, follow [preview guidance](previews.md#working-in-parallel). Show PR, branch, worktree, exact head, checked URL and browser tab together. Verify serving source and backend; preserve the owner's browser connection and use isolated automated-test state. Missing previews remain explicit gaps.

## Let the owner decide

Ask only for unsettled behavior or missing authority after preparing a concrete result and evidence. Explain purpose, final change, recommendation, consequences and gaps. Use a permitted structured host form through [owner input](../../AGENTS.md#owner-input): two or three distinct options with a recommendation, consequences and free text. Claude Code uses permitted `AskUserQuestion`; another host uses its permitted equivalent. Without one, use the canonical fallback. Silence, preselection and timeout are not answers. Pause only dependent work and continue other authorized PRs without another permission question.

Make changes assessable with a suitable check, small diagram or result screenshot. Before/after pictures or pixel comparisons need a request or behavior whose meaning requires comparison. Explain affected consumers, migrations, destructive effects and reversibility. Distinguish observations from forecasts.

## Confirm the outcome and continue

Refresh head, base, required checks and reviews immediately before integration. Honor repository strategy, protection and merge queues; never bypass with `--admin`. Use `gh pr merge <number> --repo <owner/repo> --match-head-commit <checked-sha>` with the configured strategy. Head matching does not protect a moving base. Without a queue, serialize merges and assess overlap, dependencies and configuration; reuse valid unaffected local proof; exact-candidate CI is required only where the project makes it a merge condition. A skill is not a queue controller.

Prepare-only authority cannot merge. Merge authority does not authorize rejecting another PR or discarding unique work. Recheck changed subjects; seek decisions only where existing authority leaves a material choice unresolved.

Read back merge state, commit and target. Queued or auto-merge-enabled is not merged. Reconcile uncertain delivery before retrying. Preserve unique work before an authorized superseded closure; compare squash content rather than ancestry alone. Confirm ticket completion separately.

From a retained checkout, plan with `change cleanup --task <id> --after-merge` or `change reconcile`. Apply authorized retirement with `--write`. Declare reproducible ignored directories in `cleanup_outputs`. Park open PRs by request with `change park <id> --write`; `change start` restores them.

After each outcome, refresh and continue. Keep subjects, decisions, proof links and next steps in existing records. Report each selected PR's confirmed outcome or remaining gap. [Cleanup](principles.md#repository-cleanup) and release retain separate authority.
