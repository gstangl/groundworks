# Workspace checks with Turborepo

For multi-package projects, [Turborepo](https://turborepo.com) replays unchanged package checks across worktrees. It is a pinned project development dependency. Groundworks itself stays free of runtime dependencies.

## Set up

```sh
groundworks turbo setup --json
groundworks turbo setup --write --json
```

The preview names every change. With `--write`, an npm project receives a missing `turbo.json`, the exact tested Turborepo version as a development dependency, a missing `packageManager` field and an ignored `.turbo/`. Other package managers receive the plan and the exact command. An existing `turbo.json` is kept.

The generated configuration has a `transit` task and one task per check script found in the packages (`test`, `lint`, `typecheck`, `type-check`, `check`). Through `transit`, a change in a workspace dependency's files invalidates its dependents' checks. A version change in the root `package.json` invalidates nothing.

Point the project's check commands at Turborepo, for example a root script `"test": "turbo run test"` or a registered check `turbo run test lint`. Packages consumed through build output need a `build` task with declared outputs that their dependents' checks depend on; setup names them.

Tasks see only the environment variables declared in `turbo.json`. A check that needs one fails visibly until it is declared under `env`, which also adds it to the cache key, or `passThroughEnv`.

## Run

Every command check Groundworks runs in such a project uses one Turborepo cache in Git's shared directory, unless `TURBO_CACHE_DIR` is already set. A linked worktree at the same commit therefore replays every task instead of executing it. Each check result records how many Turborepo tasks executed and how many were replayed.

Runs for a declared target (`test run --target`, `ci run`) set `TURBO_FORCE` and execute every task. A production gate does not accept a result that replayed tasks from the cache.

## Audit the cache key

Turborepo hashes the files of each package and of its workspace dependencies. A test that reads a file elsewhere, such as a shared fixture or document at the repository root, keeps replaying an old result after that file changes.

```sh
groundworks turbo audit --task test
```

Audit after setup, new checks or unexpected cache hits. It bypasses the cache, observes Node file reads and proposes missing inputs such as `$TURBO_DEFAULT$` and `$TURBO_ROOT$/docs/info.md`. Findings or failures exit 1. Scope with `--filter <package>`. Package managers, other runtimes, environment variables, time and network reads remain unobserved.

## Measure

On one machine and revision, compare cold, one-file-change and second-worktree runs before and after setup. Record durations and executed/replayed counts per [local parallelism](optimization.md#tune-local-parallelism).

## Local retention

Use `change start --no-install` for source-only tasks. Keep shared dependencies in the root install. For separately locked apps add groups to `groundworks/development.json`.

```json
{"install_groups":[{"path":"website","apps":["public"],"install":["npm","ci","--prefix","website","--ignore-scripts"]}]}
```

Setup runs each selected group's command from the checkout root and checks its own manifest, lockfiles and `node_modules`. Keep writable installs isolated. Cache immutable packages or use verified copy-on-write snapshots. Review jobs should verify receipt transfer before retiring their clean checkout.

Pin with `git worktree lock <path>`. Plan existing PRs with `change reconcile`. Clone settings are opt-in. Example for a large disk with a two-terabyte reserve

```sh
git config --local groundworks.autoCleanup true
git config --local groundworks.maxActiveWorktrees 30
git config --local groundworks.maxIdleWorktrees 15
git config --local groundworks.minFreeGiB 1863
git config --local groundworks.deferInstall true
git config --local groundworks.sharedReceipts true
```

Active limits queue new tasks and reviews before allocation. Release writers promptly. Renew hourly. An optional `maxWorktrees` counts all linked registrations, including protected work. Direct Git operations bypass limits. Free space is checked before allocation and installation.

New starts from main inspect three released tasks. With an idle target, inspect excess tasks, recorded PRs and releases older than a day. Completion from main checks that task immediately. Hosts can schedule `maintainTasks` from `lib/task-workflow.mjs`. Require a unique merged PR matching branch, tip, repository and main, and normal safety checks. Retain branches, active work, open PRs and unclear files regardless of budget. Without an idle target, only recorded PRs idle for a day qualify.

Shared receipts append under the Git common directory at `groundworks/evidence/receipts.jsonl`. Historical ledgers remain readable. Preserve required exports. Store local sandbox choices with task state.
