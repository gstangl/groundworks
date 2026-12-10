# Readable project workflows

Specifications, Git, registers and tickets remain authoritative. These local commands derive views from those sources; they do not create a second project database. Every result distinguishes a declaration, current execution evidence, and a human decision.

## Compare and move rules

`groundworks spec diff <feature> --from <commit> [--to <commit>]` compares stable requirement IDs, complete clause text including scenarios, specification paths and mappings. Omit the feature to compare all specifications. Without `--to`, comparison ends at the working tree. Renamed headings do not invent new identities; text differences do not establish their business meaning.

`groundworks spec move <feature> --to docs/specs/new-name.md` previews exact reference changes. Add `--write` to perform the move. The move preserves requirement IDs and updates recognized Markdown links, repository-relative references, JSON references and literal contract/check registers. Relative links inside the moved document retain their destinations. Conflicting targets, unsafe paths and affected computed registers stop all planned file writes. A move that would change a canonical behavior statement and leave its linked register different also stops before writes. Reconcile that wording and computed register references explicitly; the CLI never evaluates an expression to rewrite its source. Review the diff and run the project's checks afterward.

## Inspect scope and proof

`groundworks impact --feature <id>` explains dependency scope, mapped implementation files, method bindings, linked checks, current evidence and target consequences. Use `--file <path>` or `--changed-from <commit>` for a change. Unmapped paths remain visible and retain broader checks.

`groundworks explain <requirement-id>` follows one stable rule through those same links. `--target <name>` restricts target inspection; `--evidence <local-run.json>` selects evidence. Feature-level checks are shown separately because they do not verify every requirement in a feature.

`groundworks coverage [--feature <id>]` names every declared requirement as `unlinked`, `unexecuted`, `stale`, `failed` or `current`. Only explicit `requirement_id` links contribute to its proof. Adding a requirement without a check remains visible even if existing tests pass. No percentage claims complete product coverage. A current passing check does not establish scientific validity, independent review or human acceptance. Gate consequences follow declared blocking policy; advisory failure remains visible even when a target is eligible.

## Reconstruct and continue

`groundworks spec capture <feature> [--file <path-or-glob>]` gathers a bounded, deterministic source inventory for an agent to draft from. For a new feature, give explicit file scope. Accepted intent and its decision source are separate from observed code. Unknown intent remains unknown; existing bugs never become requirements automatically. `--max-bytes` bounds included source text and names omissions. `--output inventory.json --write` saves a new report file.

`groundworks change status [ticket-or-feature]` derives the current rules, ticket criteria, open decisions and evidence. `groundworks change resume <ticket-or-feature>` includes canonical text and continuation context. The next agent can continue without private chat history; neither command infers that work is done.

`groundworks ticket from-check <check-id>` prepares a local investigation draft from an observed check state and canonical references. `--write` saves it; `--id` and `--title` can name it. An existing ticket for the same check is returned instead of duplicated. Review the cause, user impact and intended resolution. Publication remains a separate explicit ticket operation.

## Run a bounded material change

Record the expected result, independent examples, scope, owner decisions, acceptance evidence and a finite repair allowance in the existing ticket or specification. Command retries are not agent repairs. Repair clear failures within that authority. Stop dependent work when intent, scope, spend or a required source is unresolved; continue separable authorized work.

Ask necessary questions through `AGENTS.md#owner-input` and record answers canonically before dependent work. Known authority stands. Never change accepted intent, reference expectations or essential checks merely to pass.

Use `spec diff`, `change resume`, the preview and feature report for handoff. Name changed behavior, examples, evidence gaps, the pending decision and next action. Preserve feedback by meaning. Refresh context and proof after material source changes.

## Share a local view

`groundworks view --output project-view.html --write` exports a static report. It escapes project text, loads no scripts or remote resources, and preserves stale and missing evidence labels. `--feature`, `--target` and `--evidence` narrow the view. Without `--write`, output is a preview; existing destinations are never overwritten. Open the HTML locally. Edit canonical sources, then regenerate a new report: the view is a snapshot, not an editor or proof of delivery.
