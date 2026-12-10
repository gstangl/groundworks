# Safe project updates

`groundworks update` discovers the selected release and asks before installing in a terminal. For an agent or unattended update, use:

```sh
groundworks update --write
```

The accepted command obtains one exact package, installs locally with npm lifecycle scripts disabled, reconciles managed files and runs the installed CLI's `doctor`, `check` and `skills check`. It reports completion only when verification adds no failure; checks that already failed before the update are listed separately. These checks cover installation structure, not application behavior or host skill invocation.

A customized managed file blocks only when the release changes it; otherwise the project text stays. `--preview` and `--json` report conflicts from `--package`. Without it, unresolved rows are pending (`blocked: null` when none are known to block) until archive inspection before installation. Customized Markdown adapters use the target skill and a compatible renderer; unproven outputs stay protected. For each blocking file: keep the project text, restore the named package original, rerun, then merge. The previous release's text, which decides whether a file was customized, comes from the installed package or, in a checkout without `node_modules` such as a fresh worktree, from the archive `package.json` pins in `.groundworks/packages/` when its bytes match the hash in its name.

`--preview` inspects without installation. `--json` or `--no-input` without `--write` also stays read-only. `--to <exact-version>` selects a target; add `--package <archive.tgz>` for a supplied package. Automatic downgrades are refused. `GROUNDWORKS_NO_UPDATE_CHECK=1` disables discovery; explicit `--to` and local reconciliation remain available.

Downloads use the fixed public GitHub release and verify its `SHA256SUMS`, through `gh` when signed in, otherwise over HTTPS. Public npm is never substituted. A local archive avoids discovery, but npm may resolve other dependencies. The adapter supports npm-owned projects and refuses conflicting lockfiles. No global installation is needed.

## Older clients and ownership

Clients without a complete updater only discover updates. Run the new release's updater from a reviewed temporary checkout or extracted archive **before replacing the old package**; the release's `INSTALL.md` gives the bootstrap commands. Old installed bytes establish ownership only for identical managed files. Unknown or customized content remains protected. Future updates use the command above.

Missing checks, specification, gate and method registers are created empty in the same recoverable plan. Existing registers are never replaced, even when a previous update created them. No contract or release policy is added.

Project-owned rulebooks, preferences, status, contracts, specifications, gate policy, skill selection and budgets remain protected. Custom skill sources remain project-owned. Symlinked artifact paths are refused. The agent reconciles project decisions under the existing authorization and shows the diff. Init/adopt continue to fill missing files only.

## Inspected plans and local reconciliation

`upgrade plan --to <version> --output upgrade.json` and `upgrade apply upgrade.json` remain available for separately reviewed package plans. A tarball installation retains its npm file dependency on the retained `.groundworks/packages/` archive; preserve that archive for reinstalls and sharing.

Existing local commands retain their meaning:

```sh
groundworks update --plan --output update-plan.local.json --json
groundworks update --apply update-plan.local.json --json
```

They change no package dependency. Plans bind package sources, project root, selected manifest, baseline and affected bytes and modes. Changed inputs stop application. An unchanged repeat rewrites no managed file.

## Recovery and migration

An update may install the package and then stop on a customized file. The result reports partial progress and its journal; another invocation cannot treat an unfinished journal as success. `upgrade recover <journal-id>` previews recovery. `--write` restores recorded project files only while they still match the operation. Later edits stop recovery. Dependency directories, caches and external effects are not undone; reinstall the previous reviewed package when needed.

`update --rollback <plan-id>` restores only a local copied-file update. Keep `.groundworks/updates/` journals and required archives until deliberately retired. Local metadata is ignored by new kits; retained projects should add the matching ignore entries without replacing existing rules.

`skills migrate` previews known renames; `--write` applies conflict-free migrations with recoverable originals. Issue remains a compatibility alias for Ticket. `--include-new` adds missing default skills; omit it to retain a smaller selection. `adopt --write` adds missing optional files. Review adapter changes and open a fresh agent session afterward. No update weakens gates, rewrites shared history or publishes a release.
