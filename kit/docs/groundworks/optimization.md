# Occasional workflow improvement

After five distinct tasks finish, `change state --write` can suggest inspecting friction at review-ready or completion. It prompts at most weekly. Task records in Git's shared directory hold finish and prompt times. Repeated changes and records without finish times do not count. Disable hints with `"optimization": false` in `groundworks/development.json`.

Hints need no network, background job or tracker and grant no approval.

Briefly inspect CI step durations, local logs, repeated preparation or PR work and loaded context. Separate execution, agent round trips, cache effects and interruptions. Leave missing measurements unknown. File size alone cannot establish latency or quality.

Propose one improvement only with evidence. Keep the problem, baseline, candidate, quality checks and next action in an existing task, issue or status record. Avoid creating a new reporting system or rerunning the whole suite for the retrospective.

Investigate delays, gaps and costly tools. Connect existing checks before adding more. Prefer executable protection for mechanical rules; retain judgment guidance for choices tooling cannot assess. Reuse rejected decisions and fix weak context pointers before adding more always-loaded prose.

Implement only within the current commission; otherwise propose the change for a later task. For an authorized change, compare equivalent tasks and check outcomes as well as time. Preserve intended behavior, independent checks, project gates and owner authority. Do not gain speed by hiding failures, dropping coverage, reusing stale proof or deleting relevant decisions. Revert or revise a change that adds overhead without useful benefit.

Package improvements and host setup are different scopes. Skill/plugin duplication may warrant a reversible host configuration change when commissioned; Groundworks never edits a person's global agent configuration automatically.

## Tune local parallelism

Measure the actual command, revision and workload on its host. Group compatible entry points in the same checkout when the tool supports a batch. Keep different revisions, configurations and outputs isolated. Shared ports, mutable data and release steps still use their required coordination.

Compare the current command with bounded parallel jobs and native batches. Tune the number of batches and the workers inside each build or test process together. Keep inputs, selected checks and cache conditions comparable. Repeat in varied order under representative background load. Record queue time, execution time, first usable result, total elapsed time, failures and timeouts. Check output equivalence and that a failing member still fails the batch and can be identified. CPU load alone cannot establish useful throughput.

Optimize interactive work for the first useful result and background queues for total time. Screen a bounded range. Retest the fastest candidates and current setting in fresh interleaved rounds. Compare medians and paired spread. Keep the current setting if the advantage disappears. Otherwise confirm the winner on the real command and make it the default for that workload and host. Record settings, evidence and bounds with the check configuration. Revisit when workload, machine or performance changes.

Use the project coordinator. For `groundworks check-run`, inspect `--status`, set a stable `--label` and repeat `--requires <path>` for prerequisites checked before queueing and execution. Local `heavy-run.lock.timings.jsonl` records mode, wait, execution, capacity and outcome. Unstarted attempts have null runMs.

Use `--observe`. Review seven UTC days with `check-run --coverage`. Add `--within-ms <ms>` for inclusive start targets, separating unstarted and unknown outcomes.

Admission defaults to four hours. Use `--wait-ms 0` to probe or `--keep-waiting` to stay queued locally. Preserve CI and release deadlines.

`groundworks check-run --then-shared lint -- npm run browser` releases the exclusive slot on success, then queues `npm run lint` on the same clean Git branch and revision. Verify follow-up isolation, including hooks. Preserve continuous leases.

Use `--join-pending` for repeatable shared checks with one result. With `--then-shared` only the follow-up joins. Match clean checkout, branch, revision, command, environment and prerequisites. Separate output-producing work, interactive commands and fresh release proof. Waiting phases withdraw on checkout changes. Exclusive reservations take precedence.

Only proven isolated commands use `--shared`. Repeat `--resource port:7001 --resource state:fixture` for conflicting resources of the first command. All participants must use matching keys and compatible runners. Isolate browser profiles, writable data and outputs too.

`test run --affected` runs only checks whose observed inputs changed; `--shadow` verifies the predictions. Skips are local feedback, never target, release or CI proof. Workspace projects select and cache package checks with [Turborepo](workspaces.md).
