# Practical engineering methods

Use the relevant section when it helps the commissioned task. These methods add neither universal stages nor new release gates.

## Diagnose a hard bug

Build a short repeatable signal for the reported symptom before committing to a theory: a failing test, CLI fixture, HTTP request, browser action or captured trace. Assert the exact wrong result rather than “did not crash”. Pin inputs and relevant time, randomness or state. For intermittent failures, record comparable reproduction rates rather than claiming determinism.

Minimise the reproduction where it reduces uncertainty. Rank plausible hypotheses, state the prediction that would distinguish each and change one variable at a time. Use focused instrumentation; remove it when finished. For performance, establish a comparable measurement before changing code.

Repair within authority, add a regression check at an interface that reaches the actual failure, and rerun the original scenario. If no useful regression surface exists, state that gap rather than adding a shallow test that misses the bug. If reproduction is unavailable after bounded attempts, report observations, attempted signals and the specific missing input. Preserve hypotheses as hypotheses; access or production instrumentation needs its own authority.

## Test observable behavior

Test through the interface whose behavior matters, using the lowest-cost surface that can catch the failure. Explain what important coverage is missing. Routine technical test placement needs no owner approval; unresolved intended behavior does.

Derive expected results from an independent example, accepted requirement or known-good result. For prices 10 and 5, an expected total of 15 is independent; recomputing the implementation's summation as the assertion is not. Avoid coupling tests to private helpers, internal call counts or copied implementation logic. Substitute external systems, time or randomness where needed; retain the meaningful behavior under test.

For suitable behavior, work one failing case and minimal implementation at a time. Confirm failure for the intended reason. Refactor when useful within scope. A reversible text or wiring change needs its appropriate check, not a test that merely repeats the edit. While working, check risky changes only; required qualification runs once before staging and production. Existing gates remain.

## Keep iteration tied to the outcome

Reuse passed evidence while relevant source, dependencies and environment remain unchanged. A new commit alone warrants no rerun. After corrections, repeat failed and affected checks; reserve broad qualification for the staging or production boundary. Keep unresolved proof visible.

When checks dominate iteration, distinguish framework rules, project hooks and agent-chosen repetition. Use authorized narrow or cached paths; bypassing required gates needs authority. Continue independent work while waiting without competing with performance measurements. For performance, compare equivalent workloads, actual rendered work, coverage and tail latency. Green suites or callback frequency alone cannot prove the outcome; preserve failures and acceptance criteria.

## Shape larger work and interfaces

Slice large features into small end-to-end outcomes, each independently demonstrable, with only real blocking dependencies. A working “save one draft” is a useful slice; isolated UI and API scaffolding may not be. Broad mechanical migrations may need compatible old/new forms, bounded caller migration, then removal of the old form. Preserve existing behavior throughout the chosen integration strategy.

Concentrate complexity behind an interface a caller can understand. Consider configuration, ordering, invariants and failures as well as method signatures. Compare alternative shapes using real caller examples, maintenance locality and testability. If removing an abstraction removes complexity instead of distributing useful work across callers, it may not earn its keep. These are judgment aids, not compulsory architecture rules or reasons to delete protective tests.

## Behavior experiments

For a logic, state or data-shape question, build a small isolated runnable model in the existing [Sandbox session](sandbox.md). One model is sufficient when there are no alternative models to compare. Show meaningful state after each action, provide reset and guided scenarios, and include an invalid transition where relevant. Use domain labels a non-engineer can understand. Keep modeled rules separable from the demonstration controls.

For visual choices, compare materially different structures in the application's representative context, using existing components and fixtures. Preserve the host's meaningful density and states. Use fixtures or stubs for mutations. Keep rounds, picker, files and observations under existing Sandbox rules. Record the question answered, limitations and owner choice; [promotion](issues.md#handoff-issue) restores product checks.
