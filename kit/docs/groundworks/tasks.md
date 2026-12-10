# Task environments

Use `groundworks-portless` for implementation; reuse existing work. Advice stays read-only. `groundworks-task` remains a compatibility alias.

## Prepare and resume

Reuse the task ID, worktree or unique work record. Use `change list`; ask only when attribution remains ambiguous. New IDs: short English slugs, area first (`map-canvas-tiles`).

```sh
groundworks change start <id> --title "Add the desired feature" --app apps/web --owner <host-session> --write --json
```

Start prepares, claims, restores and returns bounded context. No server starts without `--app` or `--preview`; select an app when visual feedback needs one. Agents add `--detach`. `--no-preview` or a Portless exclusion disables serving. `change resume --brief` is read-only; `--max-bytes` bounds excerpts and names omissions.

`--write` is required for preparation writes. New tasks use the profile's base or fetched `origin/main`, recording its exact SHA. Commit accepted framework adoption first; the selected base must include its dependency and environment-skill selection. Offline or stacked work selects `--base` explicitly. `--checkout <absolute-path>` adopts an existing feature checkout or this session's clean branchless editor checkout as `task/<id>`. Dirty main remains untouched. Continuations retain their base and files; do not rebase merely to resume. Add newly runnable apps with another `prepare --app`; existing app associations stay.

Linked worktrees share records under Git's common directory. Intent stays in existing specs. `agent prepare <runtime> --task <id>` selects canonical context. The one-hour writer claim is renewed with `change claim`; pausing or declaring readiness releases it. Claims coordinate participating agents only.

## Project preparation

Optional `groundworks/development.json` declares `schema_version: 1`, `base`, `apps` (path, optional id/name/script/route/source_adapter/namespace), `install` (argv), `env_files` (from/to) and `services`. Select affected apps from existing scripts/workspaces; unsupported workspace patterns need explicit app declarations.

Setup restores existing dependencies with the project's package manager. Default npm/pnpm/bun restoration disables lifecycle scripts; declare an established install argv when needed. Exact repository-relative `file:` package artifacts and explicitly listed environment files are copied from main if missing, never all ignored files. Secrets stay out of reports. Services remain project-owned; declare shared use or isolated ports, data and start commands in existing setup guidance. Do not invoke global scripts that kill servers by port. A reproduced application failure does not prevent its own repair.

## Preview and browser

Run `change preview --task <id> --app <app-id> --detach --write`; it [outlives host command limits](previews.md#working-in-parallel). It reuses verified starts and uses [Portless prerequisites](previews.md). Low-level `preview start` creates a separate association. Hand over the returned URL; never reconstruct it. Defaults: `<task>.localhost`, `<task>.sandbox.localhost`; multiple apps keep stable labels. `change preview --stop --write` contacts only the authenticated supervisor.

Use the owner's chosen existing browser/profile connection under [preview guidance](previews.md#interactive-browser-connection); absence is a visible blocker, never an isolated fallback. Within that connection, prefer the stored browser/tab, then a tab for this preview origin, otherwise create one. Navigate and read back the actual tab before recording `change browser --task <id> --app <app-id> --browser <host> --tab <id> --url <observed-url> --write`. `handoffTaskBrowser` validates the chosen connection; unsupported routes stay unavailable.

For Vite, add `taskPreviewIdentity()` from `@gstangl/groundworks/lib/task-preview-vite.mjs` to the project's plugins once. Declare `source_adapter: "vite"`; it runs only in development. Execute `await window.__groundworksPreviewProbe()` in the actual browser and save its JSON under ignored evidence. Pass that relative file as `--proof-file` when recording the tab. It compares executed modules with fresh source. Styles, assets, backend and acceptance stay separate; missing adapters prove nothing.

## Finish

Feedback reuses this task, server and tab. Check risky changes while iterating; required qualification runs once before staging or production. Unknown coverage keeps mapped/required checks and hard contracts with an explicit gap; invalid references keep the conservative fallback.

First PR: [execution setup](pr-ci-setup.md).

Record `change state --task <id> --to paused|review-ready|completed --note "Next action" --write`, with `--owner` while claimed. After checks and scoped commits, `change pull-request --task <id> --validation "Actual check result"` prepares its PR; authorized `--write` marks it review-ready, pushes only its branch and creates or reuses its PR. PR publication does not merge or release.

Cleanup is explicit from a retained checkout: `change cleanup --task <id> --write`. It verifies integration and retains dirty, active or unknown ignored work. It never force-removes a tree, deletes its branch or stops shared services. Retained branches and unrelated work leave task cleanup complete. Records survive retirement. Interrupted locks/setup require inspecting their original process before recovery; no blind PID kill or lock removal.
