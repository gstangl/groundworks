# Lessons

One lesson per file, written when a task went wrong or a rule proved itself. Agents read this folder when a task resembles an earlier one; keep each file short enough to read in a minute.

File name: `YYYY-MM-DD-<slug>.md`. Shape:

```markdown
# <one-line summary: the rule itself>

**What happened:** the incident in one paragraph, with the date and where it surfaced.

**Rule:** what to do next time, and why.

**Enforced by:** the type, test, check or hook that now holds it, or "prose only" with the reason nothing executable can.
```

Do not save what the repository or the conversation already records. Update an existing lesson rather than adding a near duplicate. Delete a lesson that turns out wrong. Once a lesson is enforced by a check, shrink it to its summary line and a pointer to the check.

For Groundworks observations add relevant package/runtime versions, expected and observed behavior, reproducible evidence, observed cost and recurrence. A correct rule that was hard to find can expose a usability problem. Useful mechanisms deserve evidence too. Submission and the return loop follow [Framework feedback](../groundworks/feedback.md); no automatic external transmission occurs.

When an upstream issue is linked, retain its URL, maintainer decision, fix version and project recheck result. Keep `framework-fixed, project-unconfirmed` distinct from `confirmed`; a failed recheck is `still-occurs`. Retain the original incident and evidence when a local rule is shortened. Issue closure does not prove the fix worked here.
