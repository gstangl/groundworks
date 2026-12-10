# Integrity review

Integrity examines fidelity to authorized intent across descriptions, specs, architecture, behavior and evidence. It helps projects improve while shipping; routine work does not acquire this audit. Apply [principles](principles.md) and [release disposition](contracts.md#release-disposition).

## Prepare the run

Recommend a high-capability reasoning model at high effort in a fresh session. Cross-document reasoning and ticket preparation can be expensive in time and tokens. Report known settings and unknowns; do not claim an unconfirmed model switch. A constrained model can collect evidence; disclose limitations.

State scope, source inventory, tracker and spending/time limits; estimate effort qualitatively if costs are unavailable. Respect authorization and limits; preserve partial findings and uncovered areas when stopping.

Bind sources to repository, commit, working-tree changes, paths/sections and dated external snapshots. Separate commitments, proposals, aspirations, experiments and history. Newer text or code does not automatically supersede authorized intent.

Check whether the measure is clear: intended outcome, applicable values, fundamental principles and essential behavior. Resolve existing sources first. Where materially different interpretations remain, ask the responsible person a concrete question with consequences. Record confirmed decisions; mark dependent judgments unresolved, not failed or passed. Continue independent work.

## Investigate

Inventory original sources even with a graph. Trace commitments forward to specs, architecture, code and proof, and behavior back to authority. Check subsystem boundaries, definitions, permissions and lifecycle assumptions. Tests can repeat implementation mistakes.

Record examined sources, samples and exclusions. Use relevant non-destructive checks; structural checks do not establish semantic coherence. For large projects, examine domains and their connections.

Graphify locates relationships; Archify clarifies architecture. Check freshness and inferred edges against sources. Both are optional: installation, regeneration and diagrams need separate scope, never application runtime dependencies.

Challenge each candidate against actor, time, scope, terminology, exceptions, superseding decisions and counterexamples. Cite both sides; separate consequence from confidence. Distinguish defects, stale descriptions, evidence gaps, decisions, valid exceptions and suspicions. Missing proof is not a defect; aspiration is not a promise. Recheck findings when sources change.

Experiments need not satisfy excluded product requirements, but must respect their own boundaries and fundamental principles. Validate exception scope, authority and review trigger; a label alone is insufficient. Non-critical findings normally produce follow-up, not release blocks. Name any blocker, affected target and violated essential commitment or missing required approval/proof. An audit does not grant release authority.

## Turn findings into work

A commissioned run includes ticketing unless report-only or otherwise limited. Discussing/editing the skill commissions neither an audit nor tickets. Review permits reports and tickets, not repairs, changed commitments or issue closure/reopening.

Use `groundworks-ticket` and [work records](issues.md), GitHub by default. Verify tracker/repository; framework defects use `groundworks-feedback`. Include revision, sources, consequence, target disposition and closure evidence. Ticket missing important contracts as improvements; preserve essential behavior for refactoring without inventing intent. Track decisions when blocking committed work or requested; otherwise report alternatives and owner. Protect private data.

Search open/closed issues. Link matching open tickets; group only shared resolutions. Confirmed recurrences get linked tickets. Valid exceptions need no automatic repair ticket; actionable investigations preserve uncertainty.

Read back tickets and retain URLs. After ambiguous creation, search once; if uncertain, stop writes and retain drafts. Access failures produce drafts, not submissions. Recheck duplicates before resuming.

## Deliver

Use the ordinary audit home. Report subject, coverage, checks, limits, available usage, findings, dispositions and ticket URLs/drafts. Separate review completion, ticket delivery and release eligibility. Apply [assurance](assurance.md); producer work is not independent review. No universal all-clear or overall integrity score follows from finding no contradictions.
