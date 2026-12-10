# Delivery integration

`groundworks ci run --target <target>` executes registered checks, retains their results and exits according to the declared target gate. Advisory failures remain failed without blocking an allowed target. Hard contracts and required unknown proof keep their existing consequences. Commands have bounded execution; project harnesses may access networks or mutate data. Review them before running.

For agent-guided first PR/CI setup or material workflow changes, use [execution setup](pr-ci-setup.md) to explain GitHub Actions, local triggering and scheduled subscription cloud. Retain project decisions beside the check commands. Existing workflows and gates stand; routine check execution does not ask again. These CLI commands stay deterministic and do not configure a model provider or scheduler; only an explicit `runner install --write` registers a proof host.

## GitHub integration

For a project-local npm dependency and lockfile, `ci plan --target <target> --output .groundworks/evidence/ci-plan.json` prepares a missing GitHub workflow. `ci install --plan-file .groundworks/evidence/ci-plan.json` applies the exact unchanged plan. Existing workflows are never replaced. Other package managers retain their installation command and integrate `ci run` manually.

The generated job runs checks; it does not deploy. Configure required provider checks and connect the decision to the existing delivery job. Keep existing stronger checks, registry credentials, environment controls and owner authority. A workflow name alone does not establish protection. `ci check --target <target>` reports exact generated files or textual mentions and explicitly leaves provider enforcement unverified. Conditional execution and bypass permissions need provider review.

Checkout and evidence use the provider's event revision: the merge revision for a pull request, the pushed commit for a push. A PR merge result does not establish evidence for its separate branch head. Qualify a release on the exact pushed candidate before tagging it.

## Proof host

Proof follows the merge: one dedicated machine, registered as GitHub self-hosted runner, checks every default-branch commit in the background. A release takes over a complete green run of exactly its candidate; missing, failed, partial, reused or other-revision proof leaves qualification to the release. GitHub gives each job to one runner. `runner status` shows the registered runners; `runner install` previews, and with `--write` installs the verified official runner under `~/.groundworks/runners`, as a service on macOS and with named service commands on Linux. It refuses public repositories and a second registered host with the label `groundworks-proof` unless `--replace` moves the host. `runner remove --write` cleans up a former host.

Projects activate it in their own workflows with `runs-on: [self-hosted, groundworks-proof]` and name the machine in their `PR/CI execution:` decision. Use a separate operating-system user, a fresh checkout per job and only needed secrets; keep workflows from fork pull requests disabled. Background proof grants no release authority.

## Release inspection

`release inspect --target <target> --tag <tag>` reports the exact code revision, tree state, tag identity, current gate and workflow wiring. `--artifact <local-file>` adds a SHA-256 content identity. `--remote` explicitly reads matching GitHub runs and release metadata through authenticated `gh`; it does not publish or change provider settings. `release prepare --target <target> --output <new-file>` saves the report. Save generated reports under ignored evidence to preserve a clean subject.

Compare target consequences with `gate compare staging --to production`. `gate explain production` explains individual conditions. Neither operation creates release authority.

Where staging policy allows it, pin the reviewed SHA and destination base
while main advances. Recheck a moved destination or new relevant failures.
Report the queued SHA, active check, wait and execution time separately.
Use the project's scheduling policy.

## Decisions

`decision prepare <target> --id <id>` prepares a pending decision for an existing declared approval. Use `--kind manual` or `--kind exception` for those declarations. The record binds the current code, policy and source hashes; preparation cannot satisfy a gate.

After an actual authorized decision, `decision record <target> --id <id> --decision approved --reason <text>` saves a new record at its declared `.groundworks` path. Manual decisions require `--evidence`; exceptions require `--consequence` and `--review-trigger`. Existing records are not overwritten. Keep decision records ignored by Git so recording them does not change the checked subject. The named person is a declaration, not authenticated identity. Provider-enforced approval requires the provider's own protection and identity mechanisms.

All inspection is local except explicit `--remote`. No command here grants permission to publish, changes a project's risk classification or proves human acceptance.
