# The contract standard

A contract protects an authorized, essential obligation with a falsifiable expectation. Ordinary specification requirements can be tested without becoming contracts. A failed check records an observation; the target's gate decides its release consequence.

## When a contract is justified

Require a material obligation, an incident worth preventing or an assumption other components rely on. Name the unacceptable consequence and a concrete counterexample. Existing code alone is not authority. Do not add contracts for completeness, cosmetic polish or every test. Start with no contracts; retain only obligations the project genuinely treats as hard. Installed versions and their data can be such an obligation because a store cannot take them back.

The owner decides new product commitments. An agent may protect already authorized essential behavior without asking again. If uncertain whether a rule deserves a hard obligation, keep its ordinary check and state the unresolved decision.

## The register

Hard obligations live in `groundworks/contracts.mjs`; ordinary checks live in optional `groundworks/checks.mjs`. Each default-exports an array with these fields:

| Field | Holds |
|---|---|
| `id` | stable kebab-case ID, unique across both registers |
| `requirement` | one falsifiable expectation |
| `defined_in` | authoritative file and optional section |
| `harness` | command, manual review or explicitly unguarded check |
| `cadence` | `on_change`, `daily`, `weekly`, `monthly` or `release` |

A command harness is `{ kind: 'command', run: '…' }`. Manual judgment uses `{ kind: 'manual', by: 'Owner', file: '.groundworks/decisions/review.json' }`. Missing protection is `{ kind: 'unguarded', reason: '…' }`. Optional `sources` binds additional local inputs. [Verification](verification.md) defines decisions and exact subjects.

`defined_in` locates authority; `harness` locates proof. Optional `requirement_id` binds an accepted [specification](specifications.md): the register text must match its canonical clause and heading. Update the spec first, then its checked register copy and harness. Other project metadata remains allowed, not authenticated authority.

## Declaration versus status

`groundworks status --run` executes registered command checks and records results. Any failed execution exits 1, including advisory checks. This command measures outcomes; do not use its aggregate indiscriminately as a deployment gate. Failed, stale, missing, manual and unguarded remain distinguishable. A failed test can itself be wrong; investigate before claiming a product defect. Never relabel it as passed to permit release.

## Release disposition

Consequences and target decide. Cosmetic inaccuracies with no functional consequence are non-blocking. A hidden unit or misleading result is not cosmetic merely because it appears in the UI. Essential specification deviations can block production without creating another contract.

Isolated staging may admit documented functional deviations and missing functional proof for testing. Conditions protecting real data, people and external systems remain blocking. Production requires every hard contract and its required current proof. Material and critical declared checks block production; a scoped owner exception may waive a material check, never a hard contract or critical check. [Declared gates](verification.md) enforce the configured part of this policy.

An exception records the exact target, revision, sources, policy, affected check, authorizer, reason, accepted consequence and review trigger. It changes release disposition, not the failed result. Human approval and deployment authority remain separate. Existing CI and package gates remain until deliberately changed under project authority.

Sandbox apps need no CI, mandatory checks or release approvals for local testing or staging. Promotion restores product gates. This exclusion does not authorize harm to real systems.

During authorized implementation, release work or Integrity audits, confirmed material follow-ups can become tickets through `groundworks-ticket`. Cosmetic findings may remain a report; ticket creation or delivery is never itself a release gate. Report-only requests do not authorize tracker writes. Store delivery, installed-version compatibility and backend/app ordering follow the project's existing release ladder.

A command harness may declare `shared_run`, a command covering its condition. A group selected together with the same shared command and execution settings runs once; each result names that actual command and shares its logs, failures and retries. A single selected condition still uses `run`. Equal commands without this declaration remain separate.
