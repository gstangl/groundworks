---
name: groundworks-status
description: Report project progress, evidence and open decisions. Read-only.
---

Use `npx --no-install groundworks status --brief` and the relevant project status/issue. Expand receipts or budget history only when needed. `--no-update-check` skips advisory release discovery and its external cache. Report ambiguous status filenames rather than choosing silently.

Explain the current outcome, verified progress, remaining decisions and useful next action, with sources and gaps. Recorded evidence is not new verification. Mention available updates without installing them; leave project files unchanged.

For a named feature or resumed ticket, use `groundworks context --feature <id>` or `--resume <ticket-id>` to find its intent and active work. Report incomplete coverage and omitted sources. A requested gate evaluation is read-only unless explicitly saved; eligibility does not imply human acceptance or release authorization.

Use `coverage` and `explain <requirement-id>` for proof gaps, `change resume` for continuation, and `doctor` for installation faults. These views inspect existing sources; they do not authorize repair.
