# Task environments

Use `groundworks-portless` for implementation; reuse existing work. Advice stays read-only. `groundworks-task` remains a compatibility alias.

## Prepare and resume

Reuse the task ID, worktree or unique work record. Use `change list`; ask only when attribution remains ambiguous. Choose short English area-first IDs (`map-canvas-tiles`).

```sh
groundworks change start <id> --title "Add the desired feature" --app apps/web --owner <host-session> --write --json
```

Reuse one checkout per task. Read-only analysis needs none. Start claims and prepares the checkout. For source-only work, `--no-install` defers setup, including environment copies. Run `change setup --task <id> --owner <session> --write` before using dependencies. For previews select an app and add `--detach`. `--no-preview` or Portless exclusions disable serving. Read-only `change resume --brief` reports omissions (`--max-bytes`).

`--write` is required for preparation writes. New tasks use the profile's base or fetched `origin/main`, recording its exact SHA. Commit accepted framework adoption first; the selected base must include its dependency and environment-skill selection. Offline or stacked work selects `--base` explicitly. `--checkout <absolute-path>` adopts an existing feature checkout or this session's clean branchless editor checkout as `task/<id>`. Dirty main remains untouched. Continuations retain their base and files; do not rebase merely to resume. Add newly runnable apps with another `prepare --app`; existing app associations stay.

Linked worktrees share records under Git's common directory. Intent stays in existing specs. `agent prepare <runtime> --task <id>` selects canonical context. The one-hour writer claim is renewed with `change claim`; pausing or declaring readiness releases it. Claims coordinate participating agents only.

## Project preparation

Optional `groundworks/development.json` declares `schema_version: 1`, `base`, `apps` (path, optional id/name/script/route/source_adapter/namespace), `install` (argv), `env_files` (from/to) and `services`. Select affected apps from existing scripts/workspaces; unsupported workspace patterns need explicit app declarations.

Default npm/pnpm/bun setup disables lifecycle scripts. Declare [separate installs](workspaces.md#local-retention) for independently locked apps. Setup copies only missing repository-relative `file:` packages and declared environment files from main. Secrets stay out of reports. Document shared services or isolated ports, data and commands. Never kill servers by port. A reproduced app failure permits repair.

## Preview and browser

Run `change preview --task <id> --app <app-id> --detach --write`; it [outlives host command limits](previews.md#working-in-parallel). It reuses verified starts and uses [Portless prerequisites](previews.md). Low-level `preview start` creates a separate association. Hand over the returned URL; never reconstruct it. Defaults: `<task>.localhost`, `<task>.sandbox.localhost`; multiple apps keep stable labels. `change preview --stop --write` contacts only the authenticated supervisor.

Use the owner's chosen existing browser/profile connection under [preview guidance](previews.md#interactive-browser-connection); absence is a visible blocker, never an isolated fallback. Within that connection, prefer the stored browser/tab, then a tab for this preview origin, otherwise create one. Navigate and read back the actual tab before recording `change browser --task <id> --app <app-id> --browser <host> --tab <id> --url <observed-url> --write`. `handoffTaskBrowser` validates the chosen connection; unsupported routes stay unavailable.

For Vite, add `taskPreviewIdentity()` from `@gstangl/groundworks/lib/task-preview-vite.mjs` to the project's plugins once. Declare `source_adapter: "vite"`; it runs only in development. Execute `await window.__groundworksPreviewProbe()` in the actual browser and save its JSON under ignored evidence. Pass that relative file as `--proof-file` when recording the tab. It compares executed modules with fresh source. Styles, assets, backend and acceptance stay separate; missing adapters prove nothing.

## Finish

Feedback reuses this task, server and tab. Check risky changes while iterating; required qualification runs once before staging or production. Unknown coverage keeps mapped/required checks and hard contracts with an explicit gap; invalid references keep the conservative fallback.

First PR: [execution setup](pr-ci-setup.md).

Record `change state --task <id> --to paused|review-ready|completed --note "Next action" --write`, with `--owner` while claimed. After checks and scoped commits, `change pull-request --task <id> --validation "Actual check result"` prepares its PR; authorized `--write` marks it review-ready, pushes only its branch and creates or reuses its PR. PR publication does not merge or release.

[Local retention](workspaces.md#local-retention) or manual cleanup from a retained checkout: `change cleanup --task <id> --write`. It verifies integration and retains dirty, active or unknown ignored work. It never force-removes a tree, deletes its branch or stops shared services. Retained branches and unrelated work permit completion. Records survive retirement. Interrupted locks/setup require inspecting their original process before recovery; no blind PID kill or lock removal.
