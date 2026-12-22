# Run a bounded PR batch

Use the [PR workflow](pull-requests.md) with an existing [execution setup](pr-ci-setup.md). The host supplies the manual or scheduled trigger. Before a recurring run, the maintainer records which repository, target and change scopes qualify, which actions are authorized, and what proof is required. Within that mandate, integrate eligible work with a current base, passing required checks and resolved objections. Reuse approval within its recorded scope. Follow explicit independent and human review requirements in project policy and provider protection. Ownership routing identifies who to involve.

## Host instruction

Run the named batch against the current target branch. Capture a bounded cohort of same-repository PRs at the start. Exclude drafts, protected deployment source branches and later arrivals. Order prerequisites first. Reconcile any earlier merge request with GitHub before retrying it. Recheck the head and base before any write. Review interacting changes together when independent review is required. Preserve failures and rerun evidence. Stop new merges on a confirmed integration regression and continue unaffected preparation.

## Continuation and handoff

Use a project-owned task or PR record reachable from the next run. Retain the run identity, repository and target, mandate reference, initial base and PR heads, plus each outcome, exact checked head, checked base, proof links, merge commit when confirmed and next action. Use one host-owned writer per target. If a repeat trigger finds an active writer, it observes that run. If it finds an interrupted run, it reconciles the recorded cohort before requesting any more writes.

For a host that stores a structured continuation, use these fields in its existing record. Replace example revisions with full commit IDs.

```json
{
  "run": "nightly-2026-01-03",
  "repository": "example/demo",
  "target": "main",
  "mandate": "project decision reference",
  "initialBase": "base revision",
  "pullRequests": [
    {
      "number": 17,
      "initialHead": "initial revision",
      "checkedHead": "checked revision",
      "checkedBase": "base revision",
      "proof": ["check run reference"],
      "state": "queued",
      "mergeCommit": null,
      "next": "Read back the queue result"
    }
  ]
}
```

Read back the effective target and distinguish deferred, queued and merged items. A merge-only mandate ends there. For an authorized Staging handoff, include the exact prior and new revisions, intervening changes, migration status, material risks and any downstream automation. Call the deployment successful only with the provider run for that revision. Production approval, migrations and publication retain their separate authority.
