# Changelog

All notable changes to Groundworks are documented here. Versions follow Semantic Versioning.

## Unreleased

## 1.10.0

- Nudge marks elements and areas with one tool, like the pointer in the sandbox bar. Choose **Pick**, then click an element or hold and drag a rectangle. The separate Freeform tool and its `F` key are gone. After updating Groundworks, run `groundworks nudge setup`, then reload the Nudge extension in Chrome and your open app tabs.
- Sandbox hints list missing thumbnails in the order of the variants.
- Add `--then-exclusive` after `check-run --then-shared` to let independent code checks share capacity between setup and an exclusive final script.

## 1.10.0-beta.1

- Nudge marks elements and areas with one tool, like the pointer in the sandbox bar. Choose **Pick**, then click an element or hold and drag a rectangle. The separate Freeform tool and its `F` key are gone. After updating Groundworks, run `groundworks nudge setup`, then reload the Nudge extension in Chrome and your open app tabs.
- Sandbox hints list missing thumbnails in the order of the variants.
- Add `--then-exclusive` after `check-run --then-shared` to let independent code checks share capacity between setup and an exclusive final script.

## 1.9.0

- Groundworks includes Nudge. Run `groundworks nudge setup` once per development computer to use the shared browser and agent bridge. Authenticated private app previews can send feedback from another device without a second bridge.
- Send browser and sandbox feedback directly to named T3 Code conversations without starting a per-chat watcher. Run `groundworks nudge t3-connect` once with T3 Code open; Groundworks discovers the local T3 server automatically, opens a protected conversation chooser, preserves drafts across recipient switches and bridge restarts, and holds delivery when a conversation is waiting for an answer.
- Groundworks sandboxes served with `groundworks sandbox serve` or an updated Sandbox Kit on a local Portless `*.localhost` sandbox route connect automatically in stock T3 Code and over authenticated private HTTPS links. On macOS, `groundworks nudge t3-connect` and `groundworks nudge setup` supervise the local sandbox helper at login and restart it on Homebrew upgrades; `groundworks nudge t3-disable` disconnects and unloads it while keeping stored orders.
- Stabilizes the 1.9.0 prereleases: spot marking in the Sandbox bar, selective `--no-install` task checkouts and local worktree retention, task preview service management and guarded idle sleep, check cost reports and offline release policy comparison. Existing projects can update without a migration.

## 1.9.0-beta.6

- Run `groundworks check-run --report <evidence.json>` to review check costs and diagnosed findings. Joined requests share an execution but keep their own waits. Reports show missing evidence and can give each failed check a concrete next diagnostic.
- Project preview providers can opt into guarded idle sleep. The helper checks elapsed inactivity again after admission and lets the provider protect live requests, connections and reserved checks before stopping an owned service.
- Compare a proposed risk-based release policy offline using exact-range checks, named deferrals and separately recorded nightly proof.
- Use the controls in a private preview's modal dialog while the Nudge toolbar is visible.

## 1.9.0-beta.5

- Manage the local services owned by a task preview. Use `groundworks change status --task <id> --services` to inspect them and `groundworks change preview --task <id> --stop --services` to plan their retirement. Add `--write` to apply the plan. Projects opt in through a [service lifecycle provider](kit/docs/groundworks/preview-services.md) that confirms an owned service has stopped and protects services still in use.
- Nudge reports when a private preview lacks a task association and explains how to open a matching preview before retrying feedback.

## 1.9.0-beta.4

- Local check phases read the branch, revision and pending edits together. Repeated checks on macOS use fewer Git index threads. Changes to a checkout still invalidate its pending check.
- Status reads reuse path patterns and the current list of specifications. Each check still verifies its own inputs and evidence.
- Use `check-run --keep-waiting` to stay in the local queue beyond four hours. The default limit stays in place. Probes and bounded callers respect their own deadlines.
- Add `--observe` to a local check to record its request before it waits. `check-run --coverage --within-ms 30000` shows how many observed checks started within 30 seconds. Missing outcomes, probes and joined requests have separate counts.
- Use `context --file <path> --later <path> --effect reversible` to compare a first usable change with later work. The saved selection still covers both.

Existing projects can update without a migration.

## 1.9.0-beta.3

- Marked spots stand as chips above the comment, in the form of the chosen variants: the number in the color of what applies, then your comment or the place. The explanations around them are gone, and the bar says whom a send reaches once, at its foot.
- One click on the Groundworks Nudge icon shows or hides the toolbar of a private preview reliably, also while the page is still loading.
- The Nudge toolbar has its own × to hide it. That also works when the browser extension hangs and its icon does nothing; the toolbar then returns with the next reload.

## 1.9.0-beta.2

- Judge single spots of a sandbox variant. **Mark a spot** in the toolbar on the result, or Option+C, marks an element with a click or an area by dragging. For each spot you choose Keep, Change, Move with a target, or Remove, and can add a comment. The marks travel with the choice as text, survive a reload and come back when you take an order back. It works in the page, in same-origin variant frames and on phones. It replaces **Mark element**; existing references are still read.
- `change start --no-install` prepares a checkout without installing dependencies, for work on source or text only. `change setup` installs them once they are needed. Apps with their own lockfile can be declared as `install_groups` in `groundworks/development.json`, so only the groups a task uses are installed.
- Limit how many worktrees a clone keeps, with opt-in Git settings. New tasks and reviews wait for a free place, and free disk space is checked before a checkout is created. Released tasks whose pull request is verifiably merged are cleaned up; branches, open pull requests, active work and unclear files stay. See [local retention](kit/docs/groundworks/workspaces.md#local-retention). Without these settings nothing is removed or limited.
- `check-run --then-shared <npm-script>` gives the exclusive slot back after the first command succeeds and then runs an independent npm script on the same clean revision. Repeat `--resource <key>` for shared checks that use the same port or data, so they do not overlap.
- `check-run --shared --join-pending` lets identical checks that wait at the same time share one run and its result. A waiting check whose checkout changes leaves the queue.

## 1.9.0-beta.1

- Mark elements directly in the Sandbox bar, including in same-origin variant frames. Numbered references go into the comment and travel with the choice when you send an order or copy it to chat.
- Groundworks Nudge’s Option+C shortcut starts element picking. In the Sandbox it adds feedback to the bar’s comment. In ordinary app previews it opens the browser extension’s comment field after you pick an element.

## 1.8.0

- Write and edit drafts in the chat with Groundworks TipTap. The existing Groundworks chat connection opens the editor with Lucide icons and locally bundled assets. Drafts are stored on the computer, and concurrent edits are kept for review.
- Export a draft as Markdown or formatted HTML, with its subject. The HTML can be used to carry formatting into an unsent email draft.

## 1.7.2

- The chat card has a field for a comment. What should change goes with the choice, into the Nudge order or the chat message, and comes back when you take the order back.
- The chat card no longer asks for permission while it stands in the chat. It reads its round as an MCP resource instead of calling a tool; T3 Code confirmed that tool every ten seconds in projects with a permission rule for any MCP tool. Only sending and taking back can still ask.

## 1.7.1

- The chat card shows rounds of projects with their own sandbox kit. Fields the card never uses, such as the capture state or a history in another form, no longer keep a session out; names, descriptions, links and readiness stay checked. A session that cannot be shown is refused with the reason instead of “holds no session”.

## 1.7.0

- Choose from a sandbox round without leaving the chat. In chats that show MCP Apps, such as T3 Code, the agent can open a finished round as a small dark card: all captured previews in one row, the letters below, one button to continue with your choice and one to make it final. A plug shows whether the Nudge bridge is running. With a connected agent the choice becomes an ordinary Nudge order, visible in the side bar and possible to take back; without one it is sent as a chat message. See [the round in the chat](README.md#sandbox-round-in-the-chat). Existing sandboxes work without changes.
- The chat card sets itself up. After `brew upgrade groundworks`, the next Groundworks command registers it once as the MCP server `groundworks` with Claude Code and Codex, if they are installed, and says so. Later upgrades need nothing. `groundworks sandbox connect --remove` takes it back for good; `GROUNDWORKS_NO_CHAT_CARD=1` prevents it.
- Production candidates shorten the way from a tested staging deployment to production. `groundworks candidate watch`, scheduled by the project, qualifies the newest successfully deployed staging revision against production in a separate worktree while people test it, coalesces fixes that arrive meanwhile, starts nothing while a qualification runs and holds a failed range for diagnosis. `candidate list` shows every qualified range with its age, expiry, attention groups such as migrations, and the next action; an earlier candidate stays selectable after staging advances. After the owner's decision, `candidate approve` records the approval of the exact range and `candidate check` rechecks destination, ancestry, expiry, configuration, runner, deployment, later failures and the approval window in seconds, without running checks again. Nothing approves on its own, migrates or publishes.
- A production target can defer named material or advisory checks to strict nightly proof (`deferrals`, with owner, reason and review trigger). `candidate nightly` runs every check and records the results separately; a deferred check that did not run on the candidate answers through the most recent nightly proof on it or an ancestor, a nightly failure blocks, and missing proof stays unknown. Hard contracts and critical checks cannot be deferred.
- `check-run --requires <path>` refuses at once when a checkout lacks a prerequisite such as `node_modules`, instead of after waiting for a slot, and checks again once the slot is granted.

## 1.6.0

- The sandbox works on a phone. In windows under 760 px, and on phones held sideways, the side bar becomes a dark top bar: arrows step through the round, and the menu button opens rounds, variants, explanation, choices and orders. Each variant shows in its own viewport below the bar, so pinned headers, `100dvh` and media queries behave as on the device. “Open without the bar” shows a variant on the full screen. The narrow rail that such windows started with is gone; a wide window keeps the side bar.

## 1.5.1

- A finished sandbox order is now a passing notice: only the latest one shows, and it leaves after ten seconds in view or when you close it. Before, finished orders piled up in the side bar and came back with every reload, most visibly over a private Tailscale link. Open orders stay as they were.

## 1.5.0

- A sandbox order is changed by its own words: they are underlined with dashes when you point at them, and a click pulls the order back for editing. The separate Change button is gone.
- A finished order shows only a green check beside its number, without steps or status lines. The tooltip says what finished.
- The connection line shows a plug: joined in green while an agent is connected, pulled apart in red otherwise.
- The technical-error pages are now qualified with Vite 8.4.4 and Astro 7.5.2. If your project uses Vite 8.3.0 to 8.3.6, update it: those versions have a critical security advisory for development servers reachable over a network (GHSA-p4f5-76q4-ffq7).

## 1.4.0

- Private Tailscale sandbox previews now connect to the host's Nudge watcher by default. From another device signed in as the same user, select variants, send feedback, follow orders and withdraw an open choice without installing a browser extension there.
- The [private sandbox guide](README.md#private-sandbox-handoff) covers setup and stopping. Local launches stay local. No migration is required.

## 1.3.0

- Orders in the sandbox side bar show their progress from the moment you send them: Sent, Picked up, Next round and Ready, or Sent, Picked up and Done for a final choice or rejection. The round's step fills with its captured previews. The `Nudge #<n>` pill now opens the card in place of the icon, and the card's remaining icons are gone. The connection line reads `Agent: <name>` beside a coloured dot.

## 1.2.0

- The sandbox side bar shows how far an order has come. A check beside the order confirms that the agent picked it up; its tooltip names the agent and the time, and the check stays when the connection drops. A round linked to an order fills one segment per captured preview and says when previews are captured, awaiting verification or ready.
- Each order carries a `Nudge #<n>` pill. A click copies that text, so you can name the order in the agent's chat without opening its change action.
- The connection line at the foot marks its state with a coloured glyph: connected, waiting for the next turn, registering, unreachable or off. Expanding it lists connection, agent and delivery first, then the sandbox ID, preview address and order IDs.
- With Groundworks Nudge 1.0.0-beta.12 and a scoped T3 Code watcher, an order can also show that thread's activity, ask for input and link to the thread. The link is separate from the change action and never withdraws the order. Other agents and editors work as before.

## 1.1.0

- New tickets use format 2. Link material requirements to their sources and give concrete acceptance examples. Bug reports include steps to reproduce the problem or explain what prevented reproduction. Use the optional Preserve section for behavior that must stay unchanged.
- `ticket from-check` starts an investigation when a check fails. The failure alone does not establish what the product should do.
- `ticket check` works offline. First publication requires the current sections, including Source and, for bugs, Reproduction. GitHub creation and format 2 edits check linked GitHub issues and pull requests before writing, including at completion. Use fenced code blocks for example URLs because indentation alone can still trigger a lookup. Existing published tickets can still be updated and completed without migration.
- The kit calls for matching behavior across the GUI and CLI for shared product capabilities. Projects without a CLI can use a suitable API. Record intentional differences in the specification and include examples in affected tickets.

## 1.0.0

First stable and first public release.

- An `AGENTS.md` rulebook and project documents that Claude Code and Codex read before they change your project: intended behavior, current work, checks and how decisions are made.
- Sixteen agent skills for recurring jobs: sandbox experiments with numbered rounds and lettered variants, promotion of a chosen prototype, isolated task worktrees with local previews and a matching pull request, readable specifications, tickets, independent commit review, release steps, status reports and updates.
- A local Node.js CLI (`groundworks`) that installs and adopts the kit without overwriting existing files, checks structure and links, runs registered project checks, keeps local evidence and serves the sandbox. It calls no AI model and has no runtime dependencies.
- Installation with Homebrew (`brew install gstangl/tap/groundworks`) or as a pinned development dependency from the release archive, verified against `SHA256SUMS`.
- Homebrew delivery for the tools you build: `groundworks homebrew` configures a formula or cask for your publisher tap, publishes each release with checksum readback and can mirror a privately developed project into a public repository, refusing private terms, local paths, credentials and broken links.
- Workspace projects can select and cache their package checks with Turborepo. `groundworks turbo setup` previews and, for npm, installs the pinned Turborepo 2.11.14 as a project development dependency with a `turbo.json` whose `transit` task invalidates dependents when a workspace dependency changes. Groundworks runs every check with one Turborepo cache shared by all worktrees, records how many tasks executed or were replayed, forces execution for target runs and refuses replayed results for production. `groundworks turbo audit` runs a task under observation and names every file it reads outside its cache key, with the `inputs` entry that covers it. Groundworks itself still has no runtime dependencies.
- `test run --affected` runs only the checks whose observed inputs changed. Groundworks records which repository files each check's own command read, including modules loaded in Node child processes, and skips a check only when an earlier pass had byte-identical inputs. `test plan --affected --touching <path>` names the checks a file can affect before it is edited. `--shadow` verifies the predictions. Skipped checks are never evidence for a target, release or CI. Requires Node 22.15 or newer on macOS or Linux; elsewhere every check runs.
- `groundworks update` previews a newer release, installs it into the project, reconciles managed files while protecting customized ones, and verifies the result.
