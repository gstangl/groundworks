---
name: groundworks-verify
description: Independently review one commit when requested or risk warrants it.
---

Review exactly one commit. Evidence and independence: `docs/groundworks/assurance.md`.

Use the review worktree from `npx groundworks verify <sha>`, not an active working tree. If this session produced the candidate or carries its conversation, hand back a copy-ready invocation for a fresh session: a producer cannot independently verify itself.

Read intent, affected contracts and evidence. Judge technical quality and fidelity to authorized intent separately, following [review guidance](docs/groundworks/assurance.md#reviewer-independence). Write independent counterexamples before reading producer tests. Run non-destructive checks; a failure is evidence, not permission to repair.

Report the subject, coverage, findings and verdict `pass`, `fail` or `inconclusive`. Keep criterion failures visible; distinguish non-blocking defects, valid exceptions and target-specific blockers under `docs/groundworks/contracts.md`. A review verdict records its criteria, not deployment permission. Missing proof is not a demonstrated defect.

Record the receipt at the `--project` path printed by `groundworks verify`, not in the disposable worktree. The legacy `accepted-on-proof` flag rates whether the evidence lets the owner decide without reading code. It does not record human acceptance or establish framework effectiveness.
