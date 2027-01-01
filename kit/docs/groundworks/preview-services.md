# Preview service lifecycle

This opt-in workflow covers local backends that can outlive a [task preview](previews.md). The project owns their shutdown and restart.

Declare the service in `groundworks/development.json` with `"scope": "task"` and `"lifecycle": { "apps": ["web"] }`. Use explicit app IDs declared in the profile. A service can name several consumers. Existing health checks and per-app service bindings retain their behavior.

```sh
groundworks change status --task my-task --services
groundworks change preview --task my-task --app web --stop --services
groundworks change preview --task my-task --app web --stop --services --write
```

Status and the stop preview query only the control plane. The write operation can retire a service whose frontend supervisor is gone. It reports the frontend and backend outcomes separately. Supply `--owner <session>` for your active task claim. Another writer, setup or a preview launch blocks the operation. Shared services remain outside this workflow. An older live supervisor may need the original stop command before service retirement can proceed. Busy or unconfirmed services leave the combined stop incomplete.

## Project control protocol

Write a private, user-owned JSON file at `groundworks/service-lifecycle/<task>/<service>.json` in the common Git directory. Supply `schema_version: 1`, `service`, `task`, `checkout`, `branch`, `pid`, `port` and a private 48- or 64-digit lowercase hex `token`. Use mode 0600. The PID identifies a launch.

Serve `/__groundworks/service-lifecycle` on IPv4 loopback. Authenticate the `x-groundworks-service-token` header and keep the route off application proxies. Replies include the record identity through `pid`, plus `state`. GET returns 200 with `idle`, `busy`, `blocked` or `stopping` and leaves the application untouched. POST must recheck consumers, active requests and project check reservations. Return 409 with `busy`, `blocked` or `stopping` if use prevents retirement. Return 200 with `stopped` after the owned work has ended. The project can replace its record with the confirmed stopped identity and state, omitting port and token. Groundworks retains data and worktrees. A subsequent start is the project's normal preview start.

## Optional idle sleep in a project runtime

A provider may use `lib/preview-idle.mjs` to track requests and upgraded connections. Enable sleep only for isolated launches with confirmed shutdown and a known restart path. The provider owns activity signals, pins, the admission guard and the decision about attached clients. When it cannot establish whether a tab is in use, keep the full preview available.

Use `use(stream)` for actual client streams and `check()` at a bounded interval. Internal health and control probes do not count as users. The controller measures inactivity using an injected clock. It acquires the provider guard and checks again immediately before sleep. The provider serializes the stop against wake requests, keeps the route and data and confirms child shutdown. An occupied check reservation, changed launch, pending request or uncertain stop leaves an explicit reason for the next inspection.
