# Local previews

Use `groundworks-portless`. Preserve authorized alternatives like `groundworks.portless: false`, with a checked worktree-to-URL mapping. Report the failing Portless command and error. Repair or obtain authority before switching.

## Installation and first use

The launcher supports local Portless 0.15.7 and Node 24+; Groundworks supports Node 20+. Preserve selected dependencies, package manager and lockfile. Restore worktree dependencies. For an npm-owned project:

```sh
groundworks doctor --repair portless --json
groundworks doctor --repair portless --write --json
```

Repair plans without `--write`. Installation pins a dev dependency, disables lifecycle scripts and verifies the executable. It does not start the proxy, rewrite scripts or configure trust. Follow `INSTALL.md`; package installation and init/adopt alone do not install companions.

Configure the proxy under existing machine authority. HTTPS may require certificate trust. The helper requires a responsive proxy in `PORTLESS_STATE_DIR` or `~/.portless` before startup, refuses automatic restart, uses loopback `.localhost`, disables hosts synchronization and rejects bypass/LAN/public sharing. Isolated tests use separate proxy state and unprivileged HTTP. Check host/origin, OAuth and backend settings before claiming application correctness.

## Private sandbox handoff

Tailscale sandbox previews include Nudge. Use the configured service or follow the package README.

## Working in parallel

Reuse the [assigned environment](tasks.md). Select an app when visual feedback needs one. Use `change preview --task <id> --app <app-id> --write`, `change status --task <id>` and `change browser`. Do not duplicate its low-level launch. Select the exact directory and underlying script; avoid nested Portless commands. The workspace root may declare Portless.

Standalone diagnosis uses `preview start/status/stop --project /absolute/app`; start requires `--write`. Use consistent `--name` and `--script` when overriding configuration. Name defaults to project/package configuration, with `.sandbox` for sandbox directories. Script defaults to configured script or `dev`. Native branch prefixes remain; one identical leading label is removed. Task names are recorded completely. Portless assigns the app port; collisions never replace another live route.

A foreground start ends with its host session, and agent hosts end background commands at a limit (Claude Code: two hours). Agents, and every sandbox session, therefore start with `--detach`: the supervisor runs in its own process session, logs to `groundworks/tasks/<task>/preview-<app>.log` under Git's common directory, records its PID with the task and returns once ready. JSON emits one checked `ready` event; logs use stderr. Repeated start reuses the verified supervisor. Stop through the authenticated command or original session, never a saved PID; the recorded PID serves inspection. Inspect blocked task locks and resume partial checkouts with the command reported.

Status checks supervisor nonce, worktree, branch, process, owned route and the app route's HTTP response. Stored URLs and replaced or stopped launches cannot pass. Ignore `.groundworks/evidence/previews/` in Git. Hand over verified `handover.urls` with checkout labels. Bare loopback ports are internal; report and repair a Portless page failure before handover. Open the returned origin through the connected browser. Verify source and behavior separately.

## Task backends

Use existing `development.json` app/service declarations:

```json
{
  "schema_version": 1,
  "apps": [{"path":"apps/web","services":["api"]}],
  "services": [{"id":"api","url":"http://127.0.0.1:8796","scope":"task","env":"API_TARGET","health_path":"/health"}]
}
```

The project script owns backend startup/restarts, isolated ports and data. It receives the service URL as `API_TARGET` and the task's `GROUNDWORKS_TASK_ID`. URL templates may use `{task}` for a project-managed named backend. Scope is explicitly `task` or `shared`; shared health does not prove isolation. Task health returns successful JSON with `task` equal to the current ID. Status probes this independently of frontend success; stopped, unhealthy or wrong-task backends block handover. Binding changes require restarting the owned launch. Credentials, remote service origins and system-variable overrides are rejected. No global service manager or dependency patching is introduced.

[Retire owned preview services](preview-services.md) through their project lifecycle.

## Interactive browser connection

Inventory the owner's existing browser/profile connection and retain its ID and task tab. Use only that connection and read back the actual tab. Preserve other tabs; use isolated profiles for automated tests. `handoffTaskBrowser` confines `listTabs`/`openTab` to the selected browser and rejects wrong-connection observations; host APIs enforce that selection. Native host discovery needs separate acceptance evidence.

For explicit local Vite/Astro diagnostic adapters see [technical errors](technical-errors.md).

Vite's `taskPreviewIdentity()` labels development tabs. For Astro add
`astroPreviewOrigin()` from `@gstangl/groundworks/lib/task-preview-origin.mjs`
to `integrations`. App wiring is required.

To check a handoff, pipe the reply's Markdown to
`node groundworks/hooks/guard-preview-handoff.mjs`. Exit 2 asks for a repair.
Connect it through the project's agent host if automatic checking is needed.
