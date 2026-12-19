---
name: groundworks-ticket
description: Create, assess or finish a requested project ticket with readable outcomes, linked specifications and evidence. Not for ordinary code edits.
---

Follow [work records](docs/groundworks/issues.md). Write one outcome per ticket. Explain Why, attribute intent in Source, include Reproduction or its limits for bugs, then Expected result and independent Done when examples. Link canonical rules. Separate observations and proposals from decisions. Investigate unknown intent. Use [demonstrable slices](docs/groundworks/engineering-methods.md#shape-larger-work-and-interfaces).

Identify affected interfaces and include concrete [parity](docs/groundworks/principles.md#human-and-agent-parity) examples only where relevant. Before publishing, apply the [cold-reader rule](docs/groundworks/issues.md#cold-reader-rule) and check essential sources.

Use `groundworks ticket` for drafts, checks and explicit GitHub operations. `ticket from-check` prepares investigations. `change resume` restores context. Find matching tickets first. Specifications grant no publication authority. Preserve human edits and reconcile uncertain delivery before retrying. Upstream feedback uses `groundworks-feedback`.

For assessment, compare each criterion with the delivered revision and proof without changing tracker state. For commissioned implementation, follow [completion](docs/groundworks/issues.md#finish-ticket-work): record criterion-by-criterion results, close only fulfilled work, and read back the state. Existing implementation authority includes closure unless reserved. Report remaining gaps and distinguish local tests, CI, release and human acceptance. Do not repair code during ticket-only work.
