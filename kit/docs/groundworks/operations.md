# Project operations

Groundworks keeps project installation, local facts and runtime behavior distinct. Commands return versioned JSON with `--json`. Exit 0 means success, 1 means findings or an operational failure, and 2 means invalid usage.

## Diagnose and repair

`groundworks doctor` inspects the active package, project installation, package-manager signals, adapter drift and incomplete upgrade journals. It does not execute project registers or use the network.

`groundworks doctor --repair missing-adapters` previews missing adapter creation. Add `--write` to apply it. Existing adapters, including customizations, stay untouched. `--repair managed-files` previews the existing local update mechanism; adding `--write` applies it only without conflicts. Ownership, incompatible package managers and custom text require deliberate reconciliation.

`--repair portless` previews recommended [companion setup](previews.md); `--write` installs and verifies an exact local development dependency in an npm-owned project. Explicit exclusion is retained. Proxy, certificate trust and application readiness remain separate.

## Upgrade an npm project

Use `groundworks update --write` for the complete accepted workflow, including download and installation checks. See [updates](updates.md). For a separately inspected package plan:

```sh
groundworks upgrade plan --to 1.2.0 --output upgrade.json
groundworks upgrade apply upgrade.json
```

For an offline package artifact, add `--package path/to/package.tgz` while planning. The plan inspects the archive locally, validates its package identity and exact version, and binds its bytes. Registry plans do not download anything. A tarball install retains a hashed local artifact under `.groundworks/packages/`; its npm file reference needs that artifact on another machine. Registry installs save an exact version pin.

For older installations without ownership records, planning compares managed files with the actually installed package. Only exact matches to its canonical files or compatible skill renderer gain baseline ownership during apply. Changed files, custom skill sources and project rules remain protected. The old package identity and source hashes are bound to the plan; recovery restores the earlier baseline, including its absence.

Apply uses project-local npm with exact dependency saving, lifecycle scripts disabled and no global installation. It verifies the installed name and version, then calls that installed CLI's existing managed-file plan and apply commands. Existing skill and documentation customizations stop reconciliation. A successful package install can therefore be followed by a reported conflict; it is not reported as a complete upgrade.

An upgrade preserves the project rulebook and skill manifest. Missing checks, specification, gate and method registers are created empty within the recoverable reconciliation plan. Existing registers remain project-owned. `groundworks adopt --write` can separately fill other missing project files. Review `groundworks skills migrate --include-new` before selecting additional skills. Existing project decisions are not replaced by package defaults.

The journal names completed steps, installer output and known file states. Reapplying a successful unchanged plan is idempotent. Changed inputs or later edits invalidate the plan. If installation fails, inspect the journal and preview recovery:

```sh
groundworks upgrade recover <journal-id>
groundworks upgrade recover <journal-id> --write
```

Recovery refuses to replace later or unrecorded edits. It restores recorded project manifests and lockfiles and delegates managed-file rollback to the installed package. It does not undo `node_modules`, npm caches, downloads or other external effects; reinstall the previous reviewed package when necessary. A hard interruption before resulting files were recorded requires manual inspection. An abandoned upgrade lock must only be removed after confirming no installer is running.

This adapter supports npm-owned projects. Other package managers retain their own installation step followed by `groundworks update --plan`. Even a local tarball installation may need network access for other project dependencies; use an npm offline configuration when those dependencies are already available. Only accepted updates or explicit apply invoke npm.

## Prepare another agent

`groundworks agent check codex` or `groundworks agent check claude-code` compares configured adapter bytes with their canonical source. Missing, customized and current adapters remain distinguishable.

`groundworks agent prepare codex --feature <id>` prepares the selected specifications, work records, unresolved decisions, omissions and check evidence states. It also accepts `--file`, `--resume` and `--max-bytes`. `--output <new-relative-file>` saves the result without replacing an existing file.

These commands establish file installation and deterministic context selection. Discovery by the host, actual skill invocation and human acceptance remain explicitly unobserved until demonstrated in that host. A fresh agent reads the selected rules and all named omissions, preserves unresolved decisions, then runs declared checks and reports their exact subject and limits.
