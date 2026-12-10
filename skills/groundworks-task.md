---
name: groundworks-task
description: Compatibility name for Groundworks Portless, which now owns implementation environments, previews and PR preparation. Migrate explicitly to groundworks-portless.
---

This retained name invokes the same workflow as `groundworks-portless`. Follow [work environments](docs/groundworks/tasks.md) for implementation, continuation and PR delivery, and [preview guidance](docs/groundworks/previews.md) for servers. Existing identities and `change` commands remain valid; do not allocate another environment because the skill name changed. Advice and planning stay read-only.

`groundworks skills migrate` previews consolidation into Portless, including manifests that already select both names. Apply explicitly; preserve customized adapters until reconciled. Fresh projects select only Portless.
