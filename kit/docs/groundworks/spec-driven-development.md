# Spec-Driven Development

Discover a project's observable capabilities, retain their intended behavior and
show which requirements have current protection. The first pass includes existing
documentation and undocumented features. It is optional, bounded work commissioned
by the owner; ordinary edits need no whole-project inventory.

`groundworks-spec` is the central skill for this workflow. Fresh installations
select it by default; updates retain the project's selection. Before the first
pass, verify it with `skills list`. If its activation is commissioned, add only
`{"name":"groundworks-spec","source":"package"}` to `groundworks/skills.json`,
then run `skills generate` and `skills check`. Preserve other selections and
project-owned skills. Verify the selected runtime adapters and use a fresh agent
session in that project root; adapter delivery and host discovery are separate.

## Discover and prioritize

Run `groundworks spec inventory --json`. Review the listed implementation areas,
documents, tests and workflows. Group observable outcomes, such as accepting a
variant and withdrawing acceptance when it changes. A directory, route, function
or graph node is a lead, not automatically a feature. Record stable identities in
the existing `groundworks/specs.json`; avoid overlapping capability counts.

Schema 1 remains supported. Schema 2 also permits entries without `spec`:

```json
{
  "schema_version": 2,
  "inventory": {
    "scope": ["apps/**", "packages/**", "docs/specs/**"],
    "excluded": [{"pattern": "apps/demo/**", "reason": "Isolated experiment"}],
    "status": "partial",
    "notes": "First pass; remaining capabilities need review."
  },
  "features": [{
    "id": "variant-acceptance",
    "title": "Accept a variant",
    "files": ["apps/estimate/src/variant.ts"],
    "documentation": ["docs/specs/estimate.md"],
    "observed": {"summary": "Named acceptance is revoked on edits.", "sources": ["apps/estimate/src/variant.ts"]},
    "priority": {"level": "high", "reason": "Acceptance authorizes a customer proposal."}
  }]
}
```

Optional `observed` records source observations, not runtime proof. `documentation`
names original documents; intended rules stay in canonical Markdown. Priority
levels are `high`, `medium`, `low` or `unknown`, with a reason. Prioritize
irreversible effects, decision-bearing results, shared dependencies and known
protection gaps. Importance inferred from these sources remains an inference;
usage importance needs usage evidence.

Keep discovery `partial` until semantic boundaries and the entire declared scope
have been reviewed. To record `complete`, copy the current inventory's
`subject.source_digest`; omissions, unassigned implementation and changed sources
keep the total unknown. Counts describe this scope, not excluded applications.
Relevant Git-ignored paths and symlink omissions remain visible; generated
artifacts and private environment files are excluded.
Graphify is optional: inspect existing graph freshness, verify original sources
and use relationships to find dependencies. It supplies no intent or QA proof.

## Standardize existing documentation

`spec standardize <id> --source <doc.md> --output .groundworks/drafts/<id>.md --write`
saves a draft scaffold and returns the source hash. The agent adds readable rules
and independent scenarios while preserving the complete original document before
added headings, including approved decisions, reference anchors and open gaps.
Existing standard documents are validated and associated without inventing rules.

Preview with `spec standardize <id> --source <doc.md> --draft <draft.md> --json`.
Apply with the same command plus `--expect-hash <source-hash> --write`.
The guarded write updates the canonical document in place and its index mapping;
conflicts leave both unchanged. Preserve accepted IDs, clauses and decisions.
Formatting changes require no renewed approval. Unknown intent remains draft;
existing bugs remain deviations. A changed business rule needs its own authorized
specification change. Use `spec move` when relocation is needed.

## Connect proof and keep the report

Define independent examples before implementation. Link ordinary checks through
`requirement_id` and the exact canonical clause; hard contracts remain scarce.
Use `context`, `test plan`, `test run`, `coverage` and declared gates incrementally.
`ci plan`, `ci check` and `ci run` connect existing checks to delivery. CI must record
relevant exact-revision execution; preserve its evidence artifact. Workflow
presence or an unrelated successful run does not establish feature CI proof.
Provider enforcement remains a separate verification.

For commissioned material changes, use the bounded continuation protocol in
[project workflows](project-workflows.md#run-a-bounded-material-change). Ordinary
repairs remain direct.

`groundworks spec report --write` saves `latest.md`, `latest.json`, `index.html` and
immutable history in `.groundworks/reports/features/`. This directory must remain
Git-ignored. Regenerate after changes; the files are dated snapshots. Refresh
protects manual edits. `view` includes the feature summary.

Counts overlap: reviewed, implementation observed, standardized, accepted intent,
requirement-linked, local execution and CI execution. Each feature retains its
evidence and gaps. Missing proof means assurance is not demonstrated; it does not
prove a defect. Skipped/TODO cases require scope review. Independent review, domain
judgment, human acceptance and rollout remain distinct facts.
