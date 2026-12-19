# Readable specifications

A specification states intended behavior. Accepted requirements are binding; a deviation's release consequence depends on its impact and target. Ordinary checks need no contract. A contract protects an essential obligation. A passing check covers its cases, not every execution of English prose.

## Write for the product builder

Use plain English, stable terms and observable examples. Specify shared behavior once across affected interfaces. Record [parity exceptions](principles.md#human-and-agent-parity) and reasons. Leave implementation open unless required. Omit empty or repetitive sections.

For consequential unresolved intent, use [coaching](coaching.md) at the needed depth. Reuse settled decisions; intensive conversations use `groundworks-grill`. An experiential question may need a proposed Sandbox experiment before its rule can be accepted.

```markdown
---
id: sandbox-rounds
status: accepted
decision: Owner-approved preservation rule, 2026-10-10
---

# Sandbox rounds

## Purpose
Compare a new idea with earlier attempts.

## Requirements

### Requirement: Keep earlier attempts
ID: sandbox-keeps-attempts

Adding a round preserves all earlier variants and their files.

#### Scenario: Try a second round
- GIVEN round 1 contains variants A and B
- WHEN I add round 2
- THEN A and B still open with their original content.
```

The flat frontmatter, stable `ID` line and acceptance source are Groundworks extensions to the OpenSpec-inspired headings. This is not the full OpenSpec schema or runtime. `draft` is a proposal; `accepted` needs a decision source. A recorded source does not authenticate consent. Existing authorization can supply it; do not invent approval or ask again for a settled decision.

Use one canonical requirement. Checks and contracts may add `requirement_id`; their text must equal that clause's body and `defined_in` must address its heading. Keep IDs through renames. Tests may read reviewed example tables directly from the spec; malformed or empty cases must fail, and expected values must not come from the implementation under test.

Define intended behavior and its independent examples before implementation. Then demonstrate a plausible wrong behavior that the check rejects. Automatic references do not prove test quality. State which expectations require human judgment and which remain unverified.

## Find and resume

`groundworks/specs.json` is a versioned index, not another rulebook:

```json
{
  "schema_version": 1,
  "required_contracts": [],
  "required_checks": ["project-tests"],
  "features": [{
    "id": "sandbox-rounds",
    "spec": "docs/specs/sandbox-rounds.md",
    "files": ["lib/sandbox.mjs", "tests/sandbox.test.mjs"],
    "depends_on": [],
    "contracts": ["sandbox-preservation"],
    "checks": ["round-examples"],
    "methods": [],
    "work": []
  }]
}
```

Paths use literals or `*`, `**`, `?`. Dependencies include affected dependents and prerequisites. `required_contracts` and `required_checks` remain selected. Unknown paths retain all checks and mark coverage incomplete. Context names sources, methods, reasons, hashes and omissions; load omitted content before judging behavior. [Method bindings](methods.md) link readable definitions to exact executable sources without copying their algorithms into each feature spec.

```sh
groundworks spec list
groundworks context --feature sandbox-rounds --write --json
groundworks context --changed-from HEAD --json
groundworks context --resume improve-rounds --json
groundworks check --refs
```

No implicit skill selection is guaranteed. Project instructions route relevant changes to `context`; invoke `groundworks-spec` explicitly for drafting, reconstruction or ambiguous intent. The coding agent edits Markdown and code; the CLI selects and validates. It calls no models.

## Change a specified feature

Prepare context, read the clauses and current work, edit the specification under existing authority, then implement and test counterexamples. Review the Git diff as the proposed change. Keep unresolved choices in `Open decisions`. After committing, prepare a fresh selection and execute it with `status --run --selection <id> --no-update-check`. [Evaluate a declared gate](verification.md). A new revision needs new evidence.

## Capture existing behavior

For a commissioned first pass across an existing project, use [Spec-Driven Development](spec-driven-development.md): discover undocumented capabilities, standardize existing documents with preserved decisions and report separate local and CI assurance.

Start with one feature: `spec new <id> --title "..." --file <path> --write`. Record `Observed behavior`, `Known deviations` and `Open decisions` separately from proposed requirements. Reproduce existing behavior; confirm intended behavior from authorized sources or its owner. Bugs remain deviations, not requirements. Accept settled rules, map existing tests and add material missing cases incrementally. Keep uncertain features draft. There is no whole-codebase conversion requirement.

Git retains accepted history. Tickets retain the bounded change and result; do not create a competing copy of permanent rules. Terminal output and archived execution records retain proof, not product intent.
