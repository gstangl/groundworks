---
name: groundworks-release
description: Move one product stand through its target gates and owner authority, or roll live back.
---

Isolated sandbox experiments deploy directly, without CI, mandatory checks or approvals.

- **Draft, staging, live:** move upward one stage at a time, using the exact revision or artifact from below.
- **The candidate is a revision the remote already has,** never the working tree.
- **Staging** is a deliberate move, never automatic, with full qualification and its blocking conditions. Functional deviations may remain; real data and external systems stay protected.
- **Live** moves on one yes from the responsible person to a summary: what changes, what is invisible, whether a migration is in it.
- **Rolling back** moves live to its previous stand, with the same yes. A migration is not undone; say so first.

Follow `AGENTS.md` and [release disposition](docs/groundworks/contracts.md#release-disposition). Production requires hard contracts and critical proof. Cosmetic findings don't block; material exceptions need the named owner's exact decision. Existing gates remain. No stage's yes authorizes another.

Use `release inspect`, [delivery](docs/groundworks/delivery.md) and [Homebrew](docs/groundworks/homebrew.md) integration. `ci run --target <target>` collects evidence and applies that gate. Provider protection and owner authority remain separate.

**No ladder?** Resolve target, gates and authority through `AGENTS.md#owner-input`.

**Done** means the destination runs the exact revision, proven by its named run. Failed checks stay failed. Announcements follow delivery.
