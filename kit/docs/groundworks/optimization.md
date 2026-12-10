# Occasional workflow improvement

Groundworks can remind the local agent to inspect friction when a task becomes review-ready or completed. After five distinct finished tasks since the previous hint, and at most once in seven days, `change state --write` returns one advisory prompt. Repeated state changes do not count as new tasks. Task records in Git's shared directory retain the finish and prompt times; older records without a finish time do not count. Set `"optimization": false` in `groundworks/development.json` to disable hints.

This uses no background process, scheduled model call, network request or extra tracker. It runs only when the agent already finishes work; inactive repositories receive nothing. A hint does not declare the work merged, accepted or released.

Spend only a few minutes on existing evidence: recent CI job/step durations, local check logs, repeated preparation or PR work, and context actually loaded. Separate machine time, agent round trips, fresh/cached input and human interruptions. Missing measurements are unknown, not zero. Repository text size is not model latency or quality evidence.

Propose at most one concrete improvement, or stop when evidence is insufficient. Keep the problem, baseline, candidate, quality checks and next action in an existing task, issue or status record. Avoid creating a new reporting system or rerunning the whole suite for the retrospective.

Investigate observed navigation delays, missing information, repeated interruptions and costly tools. Check whether an existing automated check is unwired before proposing another. Prefer executable protection for mechanical rules; retain judgment guidance for choices tooling cannot assess. Reuse rejected decisions and fix weak context pointers before adding more always-loaded prose.

Implement only within the current commission; otherwise propose the change for a later task. For an authorized change, compare equivalent tasks and check outcomes as well as time. Preserve intended behavior, independent checks, project gates and owner authority. Do not gain speed by hiding failures, dropping coverage, reusing stale proof or deleting relevant decisions. Revert or revise a change that adds overhead without useful benefit.

Package improvements and host setup are different scopes. Skill/plugin duplication may warrant a reversible host configuration change when commissioned; Groundworks never edits a person's global agent configuration automatically.

## Tune local parallelism

When local work queues or a build repeats the same setup, start with the actual command, revision and workload on the machine that runs it. Group compatible entry points in the same checkout when the tool supports a batch. Keep different revisions, configurations and outputs isolated. Shared ports, mutable data and release steps still use their required coordination.

Compare the current command with bounded parallel jobs and native batches. Tune the number of batches and the workers inside each build or test process together. Keep inputs, selected checks and cache conditions comparable. Repeat in varied order under representative background load. Record queue time, execution time, first usable result, total elapsed time, failures and timeouts. Check output equivalence and that a failing member still fails the batch and can be identified. CPU load alone cannot establish useful throughput.

For interactive work, optimize time to first useful result. For a background queue, optimize time to finish the fixed workload. Screen a bounded range, then rerun the fastest candidates and the current setting in fresh interleaved rounds. Compare medians and the spread of paired results. Keep the current setting when the advantage disappears. Otherwise confirm the winner on the project's real command and make it the default for that workload and host. Save its settings, evidence and search bounds in the project's build or check configuration and notes. Reuse it until the workload, machine or observed performance changes.

For Groundworks-coordinated jobs, `groundworks check-run --status` shows current capacity and holders. The runner appends a local JSON line per finished attempt next to its lock (default `~/.groundworks/checks/heavy-run.lock.timings.jsonl`). Use a stable workload label with `--label`. Compare waitMs, runMs, capacity, kind and exitCode. Busy attempts have null runMs. A project with its own coordinator should capture the same timings there. After an abrupt process or host loss the final sample may be missing.

`test run --affected` runs only checks whose observed inputs changed; `--shadow` verifies the predictions. Skips are local feedback, never target, release or CI proof. Workspace projects select and cache package checks with [Turborepo](workspaces.md).
