---
name: groundworks-update
description: Update this project's Groundworks to the latest published release, or an exact one named. Previews first, installs on its own branch through the CLI's verified updater and opens a pull request. Merge stays separate.
---

Run `npx --no-install groundworks update --preview`; it changes nothing. Report installed and available version, the release's changelog and any migration. Nothing newer: say so and stop. Only a published release counts.

Show the preview and ask once through [owner input](AGENTS.md#owner-input), unless the request already says to update now. A downgrade, 0.x adoption or unclassified install stops: follow that release's `INSTALL.md`, which the preview names.

Work on its own branch per [work environments](docs/groundworks/tasks.md), id `groundworks-update-<version>`. There run `npx --no-install groundworks update --to <version> --write`. Beta.3–beta.15 need that release's one-time bootstrap. Never install the dependency by hand first: the updater needs the old bytes to keep customizations.

The updater reconciles managed guides and selected adapters, then runs `doctor`, `check` and `skills check`. On conflicts, stop, list each file with its recovery and ask; never overwrite. Keep `.groundworks/packages/` and the lockfile change.

If only managed files, adapters, `.groundworks/` and the dependency changed, the updater's checks suffice; otherwise, or when the changelog names a migration, run the project's fast gate. Commit the update alone and publish it with `change pull-request` under delivery authority. Merging needs its own authorization. Report versions, PR, checks and gaps; new skills appear in a fresh session.
