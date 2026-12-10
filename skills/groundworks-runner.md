---
name: groundworks-runner
description: Make this machine the repository's single proof host, a GitHub self-hosted runner that checks every merge in the background, or move or retire it. Use when asked to set up, move or remove a proof host or runner.
---

Exactly one machine accepts the repository's background proof, so releases take over exact results ([proof host](docs/groundworks/delivery.md#proof-host)). Done means `runner status` shows this machine online with label `groundworks-proof`, no second host, and the project names it.

Check the machine first. Use a dedicated, always-on machine the owner chose, never a personal work laptop. `gh auth status` must succeed, the repository must be private and the machine must stay awake. If one fails, say what to change and stop.

Run `npx --no-install groundworks runner status`, then `runner install` without `--write`. Show the preview and ask once through [owner input](AGENTS.md#owner-input), unless the request already says to install. If another host is registered, ask whether to move it with `--replace`; never take it over silently. Then run `runner install --write`, with `--replace` when chosen.

Verify with `runner status`. A former host runs `runner remove --write` on its own machine; to retire this one, run only that. Record the machine in the project's `PR/CI execution:` decision through a normal change and PR. Workflows select `runs-on: [self-hosted, groundworks-proof]` in their own reviewed change. Report machine, status, replaced host and gaps.
