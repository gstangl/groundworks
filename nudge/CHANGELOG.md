# Changelog — Nudge (formerly Pin)

All notable changes to Nudge (extension + bridge + agent wiring). Format follows
[Keep a Changelog](https://keepachangelog.com); the **extension version is the
product version**, bridge versions noted where they moved. Rule: every version
bump lands here in the same change — no silent releases.

The changelog is English throughout.

## Unreleased

## 1.0.0-beta.17 — 2027-01-02

- **Pick** marks elements and areas, like the pointer in the sandbox bar: click
  for an element, hold and drag for a rectangle. Escape while dragging drops the
  rectangle and keeps the tool active. The separate Freeform tool and its `F` key
  are gone. Areas still carry a screenshot where the browser can take one.
- Buttons, links and fields of a page's modal dialog work again where the dialog
  covers the toolbar. The guard around the toolbar swallowed their clicks, which
  on a phone left a dialog without a working close button.

## 1.0.0-beta.16 — 2026-12-30

- Chrome's Nudge icon now remembers a click made while a private preview's
  toolbar is loading. The private-preview browser test covers the delayed
  toolbar and switching it off and on after it loads.
- The toolbar has its own × to hide it. It works like the Nudge icon, and also
  when the extension's background worker hangs and the icon does nothing. In that
  case it hides the toolbar on the current page only; a reload shows it again.
- A toolbar switched off while a screenshot is taken stays off.

## 1.0.0-beta.15 · Bridge 0.27.0 — 2026-12-22

- Set up and update the browser resources and bridge from the Groundworks package.
- Keep the installed version on a failed setup and leave browser tabs open during updates.
- Keep private order history and edits scoped to the owning session and thread.

## 1.0.0-beta.14 · Bridge 0.26.0 — 2026-12-22

Chrome build `1.0.0.15`. Groundworks owns setup and upgrades. Private app
previews reuse the toolbar and send to the exact local watcher through the
authenticated gateway. Remote orders have separate, URL-scoped visibility.
