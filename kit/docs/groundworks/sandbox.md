# The Sandbox Kit

Experiments belong in `sandbox/<name>/`: titled sessions, preserved rounds and lettered variants. The owner chooses promotion; local experiments need no release gates.

## Start and continue

Use `groundworks-sandbox` or:

```sh
npx groundworks sandbox new --name navigation --title "Navigation" --question "Which structure works?" --from variants.json
npx groundworks sandbox serve
npx groundworks sandbox round --name navigation --question "Refine B"
```

`--from` reads `{ "name": "…", "description": "…" }` entries; omission creates one starter.

Build in `rounds/<number>/<letter>.html` with project components and fixtures. Preserve earlier files; snapshot shared code first. Reuse one task, branch, `--detach` preview and tab across rounds. Register Nudge rounds when planned; declare them ready after capture and verification. Letters continue A–Z, AA, AB; concurrent appends are locked.

## Session data

`session.json`:

```json
{
  "schemaVersion": 1,
  "id": "navigation",
  "title": "Navigation",
  "summary": "Find a clear structure",
  "rounds": { "1": "Which structure works?" },
  "history": [{ "round": 1, "createdAt": "2026-10-08T10:00:00Z", "question": "Which structure works?" }],
  "variants": [{ "key": "a", "round": 1, "name": "Sidebar", "description": "Keep sections visible", "page": "rounds/1/a.html", "route": "?sidebar=1" }]
}
```

Record questions, observations, decisions and the handoff.

`page` is session-relative; `href` links a separate artifact. `route` is a query string. Links replace variant route keys with the destination's, preserving unrelated state. Routes cannot use picker keys (`variante`, `compare`, `svp`). Own-address visits gain their variant key. `variantHref(v, param, base, page, own, session.variants)` supplies the full route registry.

## Picker and panel

```js
mountVariantPicker({ ...fromSession(session, 'current-page.html'),
  thumbs: '/sandbox/navigation/public/variants/',
  panel: key => starterPanel(session, key) });
```

The dark bar moves full-width fixed layers aside. `destroy()` restores the page.

On phones and under 760 px it is a dark top bar: arrows step, the menu holds the rest. Designs get own viewports; capture with `--width 390`.

Explanations belong in `panel`: `title`, `text`, five `points` maximum, and `controls`: `select` (`options`, `value`, `onChange`), `button` (`onClick`) or `copy` (`text()`). `refreshPanel()` updates it. The bar shows and copies the current ID.

`onSelect(key)` repaints same-page variants; others open in a stage frame. Address and history follow. `sandbox:stage` lets pages pause. Keep `*.picker.mjs` `blocking="render"` in `<head>`, separate from experiment imports. Starter shells stage variants with `frameHost: true`; `false` keeps the opened page native.

## Connect Nudge

Invoking the sandbox skill opts into Nudge. Follow [Nudge's guide](https://github.com/gstangl/groundworks/blob/main/nudge/agent/NUDGE-SKILL.md#arm-the-session) before building. Arm with the sandbox title and worktree. Verify ownership of the preview route; renew expired watchers. Preserve existing prompts. Report unavailability and continue. Installation needs consent.

## Choosing for the agent

Use **Mark element** or **Option+C** to add a numbered reference to the comment. Works in same-origin frames.

Shift-click or use checkboxes to choose across rounds. Nudge sends Develop further, Final or Reject. Declare `sbx:<sandbox>/<key>` units with `data-nudge-unit` and actions with `data-nudge-send`. The drawer shows progress and copies `Nudge #<n>`. Click an open order's text to withdraw. Question dialogs block Nudge. Without Nudge, copy for chat. With `groundworks sandbox mcp`, show ready rounds via `show_sandbox_round` with the verified link. Set `verdict` for final or rejected variants. `?svp=off` hides the bar.

Read orders with `groundworks-nudge show <durable-id>` to acknowledge pickup, including when a hook names the inbox file. Report sandbox, `sbx:<id>`, order and preview. Append planned rounds with `sandbox round --nudge <durable-id>`.

## Round link

End round reports with one titled session link. Prefer configured private HTTPS. Verify the destination renders the round on the recipient's device when available. Label local-only links.

Titles never change the session's `id`. Resolve a pasted `sbx:` ID within the matching worktree by `id`, else folder, then variant key. Ask on none or several.

## Overview and capture

`/sandbox/` lists sessions by worktree, task and `sbx:` ID. Known preview addresses link to their checkout.

Use `groundworks-portless` as the binding default unless an explicit alternative is authorized. On failure, report exact command and error, repair or use owner input before direct serving. Never fall back silently. Port: `PORT` or `--port`.

Capture states as `public/variants/<key>.webp`:

```sh
node groundworks/sandbox/capture.mjs <preview-url> sandbox/navigation/public/variants
```

Capture writes 320×200 previews. `shot` supplies query/hash state; hash shots also open when selected. `shotAt` sets capture scroll. Reconcile assets on update.

## Print documents

`print-desk.mjs` lays paged documents as labelled sheets at one scale, flags sizes off the declared `@page`, focuses `?focus=<selector>` (also in `shot`); `capture.mjs --pdf` writes PDFs. Its header holds the API.
