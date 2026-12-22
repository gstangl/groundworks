# Changelog — Nudge (formerly Pin)

All notable changes to Nudge (extension + bridge + agent wiring). Format follows
[Keep a Changelog](https://keepachangelog.com); the **extension version is the
product version**, bridge versions noted where they moved. Rule: every version
bump lands here in the same change — no silent releases.

The changelog is English throughout.

## 1.0.0-beta.15 · Bridge 0.27.0 — 2026-12-22

- Set up and update the browser resources and bridge from the Groundworks package.
- Keep the installed version on a failed setup and leave browser tabs open during updates.
- Keep private order history and edits scoped to the owning session and thread.

## 1.0.0-beta.14 · Bridge 0.26.0 — 2026-12-22

Chrome build `1.0.0.15`. Groundworks owns setup and upgrades. Private app
previews reuse the toolbar and send to the exact local watcher through the
authenticated gateway. Remote orders have separate, URL-scoped visibility.
