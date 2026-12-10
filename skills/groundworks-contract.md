---
name: groundworks-contract
description: Create, change or review a material behavioral contract.
---

Use `docs/groundworks/contracts.md`. Keep hard contracts scarce: name the authorized obligation, unacceptable consequence and falsifiable counterexample. Ordinary requirements belong in specs and `groundworks/checks.mjs`; tests alone do not justify a contract. Existing code does not establish intent.

For changes, keep the explanation, register and executable check consistent. Describe a counterexample the check rejects, or record an honest `unguarded` reason. Run `npx groundworks check` and the affected harness. Resolve uncertain product meaning through `AGENTS.md#owner-input` before dependent changes.

For mapped features, prepare context and reuse the accepted requirement's stable ID. Keep the specification canonical; validation checks the register's text and heading against it. Required project checks remain selected. Keep clean, source-bound execution and explicit reuse provenance; stale or incomplete evidence cannot establish a declared gate. Releases retain exact-revision qualification.

Review requests authorize assessment, not repairs or mutating harnesses. Report subjects and evidence. Production requires every hard contract; staging follows its declared consequences.
