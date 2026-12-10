---
name: groundworks-ticket
description: Create, assess or finish a requested project ticket with readable outcomes, linked specifications and evidence. Not for ordinary code edits.
---

Use [work records](docs/groundworks/issues.md) and the project's tracker. Write one understandable outcome per ticket: Why, Expected result, Done when; References when relevant. Use concrete acceptance examples and link canonical intent. Unknown intent calls for investigation. Larger work uses [demonstrable slices and real dependencies](docs/groundworks/engineering-methods.md#shape-larger-work-and-interfaces).

Use `groundworks ticket` for local drafts, reference checks and explicit GitHub operations. `ticket from-check` prepares a selected finding; `change resume` restores existing context. Find existing tickets before creating one. A saved specification does not authorize publication. Preserve human edits and reconcile uncertain delivery before retrying. Upstream framework feedback uses `groundworks-feedback`.

For assessment, compare each criterion with the delivered revision and proof without changing tracker state. For commissioned implementation, follow [completion](docs/groundworks/issues.md#finish-ticket-work): record criterion-by-criterion results, close only fulfilled work, and read back the state. Existing implementation authority includes closure unless reserved. Report remaining gaps and distinguish local tests, CI, release and human acceptance. Do not repair code during ticket-only work.
