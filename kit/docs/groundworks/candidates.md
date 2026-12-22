# Production candidates

Qualify a deployed staging revision while people test it. After explicit approval of the exact range, a short recheck replaces a full run. Follow the project release procedure to publish and migrate.

## Configure

Add `candidates` to the production target in `groundworks/gates.json`:

```json
"candidates": {
  "source": "origin/staging",
  "destination": "origin/production",
  "deployment": "node scripts/deployed.mjs {revision}",
  "prepare": "npm ci",
  "qualification_hours": 96,
  "publication_minutes": 120,
  "attention": { "migrations": ["migrations/**"] }
}
```

- `deployment` exits 0 only when `{revision}` is successfully deployed from the source. A project without such a signal writes `"unchecked"`, and every report says so.
- `prepare` installs dependencies in the temporary qualification worktree.
- `qualification_hours` is how long a qualification stays reusable. `publication_minutes` is the window an approval opens, ending no later than that.
- `attention` names path groups, such as migrations, that a person must see before approving.

Records, approvals and nightly proof live in Git's shared directory, visible to every worktree and outside every checked subject.

## Qualify early

`groundworks candidate watch` observes both refs once and qualifies the newest deployed source tip when it needs proof. Run it from the project's scheduler. The revision must be in the source history, descend from the destination and match the current production gate and its registered requirements. Checks run in a clean, detached worktree at that exact revision. The record includes the range, verdict, conditions, timings and expiry.

A second observation while one runs starts nothing; fixes arriving meanwhile coalesce into the newest tip. A failed range is held for diagnosis. After repairing an environmental cause, `candidate qualify --retry` runs it again. `candidate qualify --candidate <sha>` qualifies a named earlier deployment.

## Choose, approve, recheck

`candidate list` shows each recorded range, deployment, age, verdict, nonpassing conditions, deferrals, attention groups, timing and next action. An earlier candidate remains selectable while its proof and source history remain current.

Present the range to the owner as a release summary with its attention groups. After an actual decision:

```sh
groundworks candidate approve <sha> --by "<name>" --reason "<decision>"
groundworks candidate check <sha>
```

`candidate check` confirms deployment, then rechecks the live refs, current qualification, governing requirements, runner and approval window. Required decisions and their local proof must still match in the governing checkout and remain within cadence. The command exits 0 with the exact eligible revision. Publish it with a lease on the reported base. The approver's name records the project's declaration of identity.

## Defer named checks to nightly proof

Long, noncritical checks may leave the delivery path. Declare each one on the target:

```json
"deferrals": [{ "id": "browser-sweep", "owner": "Maintainer", "reason": "Full browser sweep takes 40 minutes", "review_trigger": "monthly and before external access", "max_age_hours": 36 }]
```

Only material or advisory checks on local-proof targets qualify. The newest applicable nightly on the candidate or an ancestor must match the policy, check definition, bound inputs and runner and prove exact execution. Declare harness files in the check's sources. A fresh pass supplies deferred proof, a required failure blocks, and stale or missing proof stays unknown. Executed checks retain their own result.

Schedule `groundworks candidate nightly` once a night. It runs every check, including deferred ones, on the source tip and records the results separately. Nightly proof answers for deferrals only. It is never a qualification and cannot be approved. Review each deferral at its trigger; new checks stay required.

## Fail fast before waiting

`groundworks check-run --requires node_modules --requires website/node_modules -- npm run verify` refuses at once when a named path is missing, even while all slots are taken. It checks again once a slot is granted. The local timing record lists the refusal with the outcome `missing-prerequisite`, separate from queue wait and run time.
