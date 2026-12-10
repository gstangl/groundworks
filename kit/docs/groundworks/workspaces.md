# Workspace checks with Turborepo

A project with several workspace packages can rerun only the package checks whose inputs changed and replay the rest from one cache shared by all of its worktrees. Groundworks uses [Turborepo](https://turborepo.com) for this as a pinned project development dependency; Groundworks itself stays free of runtime dependencies. A single-package project gains nothing from it.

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

The audit executes the task in every selected package under observation, bypassing the cache, and reports each file read that the task's cache key does not cover, with the `inputs` declaration that adds it (`"$TURBO_DEFAULT$", "$TURBO_ROOT$/docs/info.md"`). It exits 1 on a finding or a failed task. Run it after setup, after adding a check and when a cached result looks wrong; register it as a project check when the configuration changes often. Use `--filter <package>` to narrow it.

Reads by the package manager itself, programs other than Node, environment variables, time and network are not compared. A partly unobserved package is reported as such, never as clean.

## Measure

Compare a workspace check before and after setup on the same commit and machine: a cold run, a warm run after a one-file change and a run in a second worktree. Keep the recorded executed and replayed counts and durations in the project's notes. See [local parallelism](optimization.md#tune-local-parallelism) for the method.
