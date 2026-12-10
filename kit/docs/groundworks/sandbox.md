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

Explanations belong in `panel`: `title`, `text`, five `points` maximum, and `controls`: `select` (`options`, `value`, `onChange`), `button` (`onClick`) or `copy` (`text()`). `refreshPanel()` updates it. Legacy `sandboxNote()` content moves into the sheet. The bar shows and copies the current ID with any panel.

`onSelect(key)` repaints same-page variants; others open in a stage frame. Address and history follow. `sandbox:stage` lets pages pause. Keep `*.picker.mjs` `blocking="render"` in `<head>`, separate from experiment imports. Starter shells stage variants with `frameHost: true`; `false` keeps the opened page native.

## Connect Nudge

The Nudge Bridge is the standard delivery path for interactive Groundworks sandboxing. Invoking the sandbox skill opts in this session. Follow [Nudge's setup and watcher guide](https://github.com/gstangl/nudge-extension/blob/main/agent/NUDGE-SKILL.md#arm-the-session) before building. Arm with the sandbox title and worktree. Verify ownership of the preview route; renew expired watchers. Preserve existing prompts. Report unavailability and continue. Missing components follow Nudge's installation consent.

## Choosing for the agent

Shift-click or use thumbnail checkboxes to choose across rounds. Nudge sends Develop further, Final or Reject to the agent. Variants declare `data-nudge-unit` IDs as `sbx:<sandbox>/<key>`; buttons use `data-nudge-send`. The orange drawer shows dispatch, sandbox and preview host, durable Nudge ID and toolbar number. "Change" withdraws an open order. A question dialog blocks Nudge's wake. Without Nudge, copy the choice for chat. `verdict` labels final or rejected variants. `?svp=off` hides the bar.

In the first agent-client update, name the sandbox title, stable `sbx:<id>`, durable order ID and source preview URL. For another round, append with `sandbox round --nudge <durable-id>` when variants are planned. The drawer follows that round’s preview image count and readiness. Read the durable ID with `groundworks-nudge show`; toolbar numbers can be reused.

Titles never change the session's `id`. Resolve a pasted `sbx:` ID within the matching worktree by `id`, else folder, then variant key. Ask on none or several.

## Overview and capture

`/sandbox/` lists sessions from every git worktree, labelled by task/branch and `sbx:` ID. Known task preview addresses link to their checkout; unknown ones stay visibly unavailable.

Use `groundworks-portless` as the binding default unless an explicit alternative is authorized. On failure, report exact command and error, repair or use owner input before direct serving. Never fall back silently. Select the static server port with `PORT` or `--port`.

Capture actual states as `public/variants/<key>.webp`:

```sh
node groundworks/sandbox/capture.mjs <preview-url> sandbox/navigation/public/variants
```

Capture writes 320×200 previews without the bar. `shot` supplies query/hash state; `shotAt` a scroll target. Capture new or changed variants. Init/adopt preserve existing files; reconcile copied assets on update.

## Print documents

`print-desk.mjs` lays paged documents as labelled sheets at one scale, flags sizes off the declared `@page`, focuses `?focus=<selector>` (also in `shot`); `capture.mjs --pdf` writes PDFs. Its header holds the API.
