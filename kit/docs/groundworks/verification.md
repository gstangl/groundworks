# Verification and declared gates

`check --refs` validates registrations and links, not product behavior. Use independent examples, hand calculations or authoritative fixtures for critical expectations; implementation and tests can repeat a mistake.

## Instruction budget

The starter ordinary check protects the instruction chain's Codex 32 KiB default. Growth from the frozen baseline is advisory. It is not automatically a production contract.

## Proportional proof

Check only risky changes, targeted first. Comparisons need a request or behavior that requires comparison. Name the risk before escalating. One result screenshot or structural check may suffice. Record scope in existing task notes. Report occupied heavy-run locks and use sufficient authorized targeted checks; preserve required gates and execution lifetimes.

## Execution evidence

Risky changes use affected checks and `test run --selection <id|file>`. Unknown coverage retains mapped/required checks and hard contracts, staying incomplete; invalid references retain the broad fallback. Qualify fully once before staging and production or take over [proof-host](delivery.md#proof-host) proof; after corrections repeat failed checks. CI proves its exact commit.

`status --run` executes command checks from both registers. `--selection <id|file>` validates selected contracts, ordinary checks and method bindings plus required project checks. Unknown coverage does not add unrelated ordinary suites. Required target conditions remain selected. Review registered shell commands before execution; they run with local permissions and can access networks or mutate data.

Runs record starting/finishing subject, sources, policy, selection, commands, results, runtime and CI identity. Records live under `.groundworks/evidence/runs/`; `contracts.json` retains the latest run for compatibility. A clean completed v2 run may remain current for a local non-release check after a base move when its conservative tracked inputs, explicit sources, command and runtime still match. Mapped unrelated features can be excluded only with declared source scope; unmapped/shared files, configuration, locks and new inputs remain bound. Reuse preserves the original execution revision and note; legacy or imported proof cannot transfer. Changed inputs invalidate affected proof. Production, release checks, CI and decisions require exact subjects. Hashes identify content; they are not signatures.

For planned execution, timeouts, reference cases and portable bundles, see [testing](testing.md). For delivery wiring and exact decision records, see [delivery integration](delivery.md).

## Target conditions

`groundworks/gates.json` declares project-authorized conditions. Version 1 remains supported. Version 2 distinguishes target consequences:

```json
{
  "schema_version": 2,
  "targets": {
    "staging": {
      "stage": "staging",
      "contracts": [],
      "checks": [
        {"id": "core-behavior", "severity": "material", "blocking": false},
        {"id": "data-protection", "severity": "critical", "blocking": true},
        {"id": "visual-polish", "severity": "advisory", "blocking": false}
      ],
      "level": "checked_locally",
      "approvals": []
    }
  }
}
```

IDs must exist in their matching register. Projects declare consequences. Advisory checks never block; critical checks always block. Production includes every hard contract and blocking material checks. Staging may explicitly admit material failures. `custom` names project-defined targets. Empty declarations prove no readiness.

Use `reproduced_in_ci` when CI is required; contradictory or missing CI subjects cannot satisfy it. `groundworks gate <target> --json` returns `eligible`, `blocked` or `unknown`; the latter two exit 1. `--evidence <run.json>` reads an archived run; `--write` preserves a verdict. Missing, stale and insufficient required proof stays unknown. `status --run` exits 1 for any failed harness; capture that result and still evaluate the target instead of treating every failure as a release veto. Existing CI requirements remain. Non-blocking results stay visible, not passed. Eligibility never publishes or grants owner authorization.

## Human decisions and exceptions

A target can declare `approvals: [{"id":"owner-release","by":"Owner","file":".groundworks/decisions/release.json"}]`. A manual harness names `by` and `file` in the register. Version 2 records use `schema_version: 1`, `id`, `by`, `target`, `revision`, `policy_hash`, `sources_digest`, `decided_at`, `reason` and `decision: "approved"` or `"rejected"`. Manual proof also supplies nonempty `evidence` references: existing local files/headings or HTTPS links. External availability is not checked; bind mutable local evidence through register `sources` when its bytes matter. Use subject fields from the current gate report. Record actual authorized decisions; identity is not authenticated.

An exception is enabled explicitly by `exceptions: [{"id":"core-behavior","by":"Owner","file":".groundworks/decisions/exception.json"}]`. It can reference only a blocking material check. Its decision also includes `accepted_consequence` and `review_trigger`. Changed subjects expire the exception. The trigger requires human reassessment. The original failed or unknown result remains visible as waived, never passed. Hard contracts and critical checks cannot be waived.

All loading, selection and gate evaluation are local. Project check harnesses may need network access. [Methods](methods.md) bind executable domain sources; [release disposition](contracts.md#release-disposition) governs judgments beyond declared policy.
