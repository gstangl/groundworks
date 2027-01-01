# Evidence and assurance

Describe what was actually checked against which output, and what remains unknown. These labels support stored evidence and precise claims; ordinary reports need no framework vocabulary.

| Level | Evidence required |
|---|---|
| `declared` | A claim only |
| `traceable` | Identifiable subject and output that exist |
| `checked_locally` | Required checks ran on that output |
| `reproduced_in_ci` | A verifiable CI run repeated checks on that exact revision |
| `independently_reviewed` | Another reviewer judged intent, output and evidence |
| `human_approved` | The authorized person explicitly accepted the defined result |

These are not mandatory workflow stages. Review or human acceptance does not imply unperformed technical checks. An owner can authorize release with disclosed non-blocking gaps under [release disposition](contracts.md#release-disposition).

Changed requirements, dependencies or output can invalidate evidence. `groundworks status` reports stale inputs and identifies source-bound local reuse after a base move; missing/stale evidence cannot establish present correctness. Reuse does not establish CI on the new revision. Identify CI by provider run and attempt: `CI=1` alone is self-asserted. A retry is not a first-attempt pass.

## Review the cost and value of checks

For a bounded retrospective, collect the existing local attempt timings, CI runs and review findings. Sum queue and execution time separately across all attempts, including retries. Link repeated observations of one defect to its existing issue or repair. Record the first evidenced detection, other detections, user impact, and open or repaired state. Mark test, environment and product failures separately and include known defects that checks missed. Keep unavailable timing or attribution visible as unknown. Compare the same checks and scope before proposing a cadence change.

## Reviewer independence

Use a fresh review for security, data integrity, irreversible effects, evidence authority or owner-designated risk when judgment beyond tests is needed. Ordinary changes do not trigger fresh review automatically. Existing required review remains required. Write independent expectations and counterexamples; rerunning producer-written checks alone cannot assess their assumptions.

Judge technical quality and fidelity to authorized intent separately. Quality considers appropriate interfaces, maintainability, tests and project standards; fidelity checks missing requirements, incorrect behavior and unrequested scope. Repository standards override generic architecture heuristics, which remain judgment calls. Skip mechanical rules already enforced by reliable tooling. Compare interface choices through concrete callers using [engineering methods](engineering-methods.md#shape-larger-work-and-interfaces). Separation between perspectives does not establish reviewer independence.

Receipts retain these separation labels for compatibility:

| Label | Reviewer |
|---|---|
| `producer` | Producing agent |
| `automated` | Deterministic executor, such as CI |
| `same_session` | Subagent sharing the producer's context |
| `separate_session` | Fresh session of the same model |
| `distinct_model` | Different model, same vendor |
| `distinct_vendor` | Different vendor |
| `human` | Another person |

A fresh repair review may cover the prior findings and their repair diff, naming retained coverage and the exact new subject. Broaden it when the repair changes other behavior or dependencies. Separation is not review quality. Record the exact subject, independent criteria, findings, verdict and limitations. Producer and automated execution provide no independent judgment. `groundworks-verify` prepares the review; `groundworks receipt` stores its report. The CLI validates receipt fields, not the truth of the declared independence.

New receipts live in `.groundworks/evidence/receipts.jsonl`, alongside ignored execution proof. Historical `.groundworks/receipts.jsonl` remains readable and unchanged. Keep generated evidence ignored; tracking it makes later recording a source change. Export or archive these local records separately when sharing proof.

The legacy `accepted_on_proof` field rates evidence readiness; it records neither human acceptance nor framework effectiveness. Permission to implement is not acceptance of the result.

## Local check retrospectives

Run `groundworks check-run --report <evidence.json>` on local request, attempt and finding records. Keep diagnoses separate from checks and raw evidence private. Project adapters can use `lib/check-findings.mjs` to give each red check a specific repair or a diagnostic with a clear decision.
