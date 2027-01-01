# Groundworks Nudge

## Guided setup for agents

Install Groundworks and activate the bundled Nudge runtime once per development
computer. The setup command requires Node 22 or newer and npm.

```sh
brew install gstangl/tap/groundworks
groundworks nudge setup
groundworks nudge status --check
```

Setup installs the locked WebSocket dependency, starts or reuses the loopback
bridge, writes the browser host registration and installs the agent skill and
hooks. An agent still opts in with `/groundworks-nudge` in its own session.
To route browser feedback and Groundworks sandboxes directly to named T3 Code
conversations without a per-chat watcher, run `groundworks nudge t3-connect`
with T3 Code open (`groundworks nudge t3-connect --check` inspects the grant;
`groundworks nudge t3-disable` disconnects and unloads the local T3 sandbox
helper). Use `setup codex` or `setup claude-code` to select one runtime. Later
setup or automatic synchronization remembers that choice. Add `~/.local/bin` to
PATH for the compatibility command `groundworks-nudge`.

## Upgrades and repair

```sh
brew upgrade groundworks
groundworks nudge status --check
```

After a Homebrew upgrade, the first new Nudge watcher, explicit
`groundworks nudge ensure-bridge`, or private gateway start synchronizes the
previously opted-in Homebrew runtime. `groundworks nudge sync` runs the same
check immediately. The first setup after migrating to Homebrew records that
opt-in. Upgrades from an npm package or a local archive use
`groundworks nudge setup`. The command also repairs missing managed files.

`groundworks nudge --version` prints the bundled extension version.
Status compares it to the active runtime and reports the installation source.
Status checks are read-only and can observe a connected toolbar and session.
They cannot attest to the Chrome profile's actual load path. Check that in
`chrome://extensions`.

Setup keeps the store, stable extension path and browser-profile data. It
reuses a healthy bridge when its code is unchanged. An upgrade of bridge code
briefly restarts the single listener, and living watchers reconnect. Setup
restores the previous files and restarts the previous bridge on a reported
installation failure. If shutdown interrupted setup, run it again and verify
the bridge and registration. Any unidentified or incompatible listener needs
inspection before moving it off port 4700.

## Chrome installation

Enable Developer mode in `chrome://extensions` and load
`~/.local/share/groundworks-nudge/extension` unpacked once. Save active drafts
and wait for queued local orders before reloading the extension card and its
open tabs. The managed directory preserves the generated Chrome ID across
future updates. The shared store holds open orders and evidence independently
of Chrome.

A card loaded from a Git checkout or another directory may have a different
Chrome ID. Record the old ID and its settings, keep its profile data and drain
or copy its drafts and pending work before loading the managed directory.
Confirm its ID matches the Native Messaging manifest and verify the new card
against an isolated local preview. Disable the old card after verification.
Chrome data scoped to the old ID stays with that card. Retain the checkout
and card while any work still depends on them.

For a separate Homebrew installation, verify the integrated launcher and
bridge, then retire the standalone formula after any watchers from its keg
have finished. Preserve the existing store and all historical releases.

## Safari developer preview

In Safari 26 or newer, add `~/.local/share/groundworks-nudge/safari-preview`
as a temporary extension. Groundworks setup stages the resources for it
alongside Chrome. See the [Safari guide](SAFARI.md) for permissions and
manual acceptance.

## Private previews

On a Mac already configured for private Portless HTTPS and Tailscale Serve,
`groundworks nudge tailnet start` starts the optional foreground preview gateway.
Use one gateway per serving Mac. An existing service can run the installed
`~/.local/share/groundworks-nudge/lib/tailnet/tailnet-preview.mjs start` directly.
Restart that service after upgrading. The gateway makes active Groundworks
previews accessible within the existing tailnet policy, with one stable port per
preview. Start it only where that sharing is intended. Use
`groundworks nudge tailnet link <Portless-URL>` to verify the private address.

A Vite app on an authenticated private link loads the toolbar automatically.
An amber dot means the bridge is available and the page has no assigned agent.
Keep writing, invoke `/groundworks-nudge` in the serving worktree, then send
when the intended label appears. Reload an already open tab.
The serving Mac's bridge handles the private page even when the other device
has no local bridge. The page owns its toolbar and delivery. Chrome's icon
toggles that toolbar on a recognized private preview, even while it loads.
Option+C starts element picking in the page.

Private previews support element picking, multi-select, DOM and style context,
freeform coordinates, status, amendments and withdrawals. History is scoped
to the exact preview URL and receiving session. Unconfirmed drafts and retries
stay in the originating tab. After a disconnect, restore connectivity and
send again explicitly. An unconfirmed submission keeps its ID. If the receiver
changed, copy the draft and select the target again for the new receiver.
Local Chrome provides screenshots, before/after evidence, console context,
session switching and a persistent background queue. Remote pages use the
same toolbar without access to those privileged Chrome capabilities.
Sandbox pages use their dedicated choice controls.

## Opt-in ACP launcher

Most sessions do not need this: Claude Code wakes through Monitor and Codex
through its own queue, also behind Zed's Codex adapter. The launcher serves ACP
sessions that have neither. It starts the agent itself, forwards ACP version 1
and preserves the thread that explicitly arms it. For a Zed custom external agent, point
`command` at the installed `groundworks-nudge` launcher. Use the appropriate
`args` below, with the absolute path and arguments of your installed ACP agent:

```json
["acp", "claude-code", "--", "/absolute/path/to/claude-agent-acp"]
```

```json
["acp", "codex", "--", "/absolute/path/to/codex-acp"]
```

Start the Sandbox in the configured custom agent thread. Its Nudge skill calls
`acp-arm` from the experiment worktree. Each Sandbox needs its own worktree to
keep browser feedback routed to its owner. Start a fresh custom thread if an
existing thread was launched directly from the registry. Run just one active
turn in a launcher while arming, so the launcher can identify its owner.

## Daily use

| Action | How |
|---|---|
| Groundworks Nudge | `Alt+C` (`Option+C` on macOS), then click an element to open its comment field. In the Sandbox the same shortcut marks the element in the bar's comment field. |
| Show/hide toolbar | Click the Nudge icon in the browser toolbar. A Sandbox still sends while the toolbar is hidden. |
| Move the toolbar | Drag the six-dot handle. Menus open above it when parked at the bottom; long lists scroll |
| Prompt on an element | **Pick** → click the element → type → `↩` |
| Correct the level | after the click, chips show the parent elements (`td → tr → table`). Click the one you meant |
| Several elements | `Shift+click` collects elements into one prompt ("swap these two"). Shift+click again removes one. A plain click starts over with one element |
| Prompt on a region | **Freeform** → circle it with the mouse held down → type → `↩` |
| Mark only | click an element → send empty. Then write "make *this* larger" in the agent session. Esc clears the current mark |
| Many changes, fast | send them one after another. The agent works through them strictly in order. The counter in the toolbar shows how many are open |
| Add a thought to a sent prompt | click the counter → **+ amend** on the row |
| Take a prompt back | click the counter → **×** on the row. The agent that has it is told to stop |

**Feedback chips** (top right, small, they fade on their own):

- ✈ **nudge_X — agent working**: arrived, an agent is on it now
- 🕐 **nudge_X saved — no agent**: stored, runs when an agent arms
- 🕐 **nudge_X received · arrives with the next message**: a pull agent has it and reads it on your next message
- ⚠ **Bridge offline — queued**: re-sent automatically when the bridge is back
- ✓ **nudge_X done**: the agent resolved the prompt. Region after-evidence is
  captured only when the original browser/tab is eligible; it can remain pending.
  A resolved prompt is not, by itself, verified pixels.

**The status dot** (page toolbar and browser extension icon):

| Colour | Meaning |
|---|---|
| **green** | an agent session is armed. Without a tag it wakes by itself. With a *Pull* tag it reads on its next message |
| **amber** | bridge is up, no agent is armed. Prompts are stored |
| **red** | bridge unreachable. Prompts wait in the browser queue |
| **grey** | toolbar switched off (browser icon) |

Click the dot for a one-line explanation of the current state.

## Working with several projects

Each local hostname and port is owned by one agent session. HTTP and HTTPS Portless
addresses such as `task-a.app.localhost:1355` and `task-b.app.localhost:1355`
are separate hosts even when they share the same proxy port. The Skill's
project-scoped watcher verifies Portless's serving processes against its Git
worktree and binds those hosts automatically, including later server starts.
Discovery uses the process listening on the internal app port; a shared proxy
process does not establish ownership. The proxy TLS state selects HTTPS URLs.
Use `groundworks-nudge previews --project <worktree>` to inspect that mapping.
For another local preview, pass its actual browser address to `watch --url`.
The toolbar's **Switch session** dropdown remains an explicit override.
Project-scoped sessions do not claim unrelated hosts. Older unscoped sessions
retain the newest-session fallback on local pages.
When two dev servers run
(say `localhost:5173` and `localhost:5174`), arm one session per project and
pick the owner per port in the toolbar's **Switch session** dropdown. A prompt
on one port never wakes the other project's agent.

Chrome and Safari connect to the same local bridge and agent roster. Choose an
already armed agent from either browser. Currently that choice is shared per
website/port (including the `localhost`/`127.0.0.1` alias), not independent per
browser. Previously sent prompts keep their original owner. Browser on/off,
toolbar position, author and offline queue are separate; region evidence stays
bound to the originating browser/tab. Browser selection never arms a chat or
changes a pull runtime into an automatic push runtime.
