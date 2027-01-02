# Groundworks

Agent instructions, skills and a local CLI that help Claude Code and Codex turn prototypes into tested, reviewable software — without a rewrite or a hosted service.

**For** developers, product managers, designers and founders who build with Claude Code or Codex and want the result to stay understandable, tested and safe to change.

**What you get**

- **An `AGENTS.md` rulebook and project documents** your agent reads before it changes anything: the intended outcome, current work, how decisions are made and which checks matter.
- **Sixteen [skills](#skills)** for recurring jobs: trying ideas in a sandbox, turning a chosen prototype into product code, working in isolated worktrees that end in a pull request, writing readable specifications, independent review, releases and updates.
- **A local CLI** that installs the kit without overwriting your files, checks structure and links, runs your registered checks and keeps the evidence. It calls no AI model, needs no account and has no runtime dependencies.

Your stack, product decisions and deployment stay yours.

## Install

```sh
brew install gstangl/tap/groundworks
cd your-project
groundworks init            # new project without AGENTS.md
groundworks adopt --write   # existing project or prototype; fills only missing files
```

Then open a fresh agent session in the project and send:

```text
Read AGENTS.md and its status file. Integrate Groundworks around [one feature]:
confirm the intended behavior, keep useful code, connect the important rules
to tests and show me the result and what is still unproven.
```

**Requirements:** Node.js 20 or later and Git. **License:** MIT, see [LICENSE](LICENSE). **Status:** prerelease, `1.10.0-beta.1`.

The global command suits individual use. For teams and CI, [pin a project version](#manual-installation) so everyone runs the same release.

### Let your agent install it

Open your project, or an empty folder, in Claude Code or Codex and send:

```text
Install or update Groundworks in this project from gstangl/groundworks.
Inspect the project and any installed version first. Use the newest
published stable release.
Never downgrade or use moving main. Read and follow INSTALL.md from that
exact release tag. Preserve existing work and stronger checks, verify the
result and ask only for an ambiguous target or a consequential decision.
```

The [installation guide](INSTALL.md) covers new projects, existing applications and older Groundworks versions. The agent inspects the project before it writes anything.

## Manual installation

Pinning Groundworks as a development dependency gives every person and CI job the same version. Download the release archive and verify it:

```sh
version=1.10.0-beta.1
groundworks_download="$(mktemp -d)"
cd "$groundworks_download"
curl -fsSLO "https://github.com/gstangl/groundworks/releases/download/v$version/gstangl-groundworks-$version.tgz"
curl -fsSLO "https://github.com/gstangl/groundworks/releases/download/v$version/SHA256SUMS"
shasum -a 256 -c SHA256SUMS
tar -xzf "gstangl-groundworks-$version.tgz"
groundworks_source="$groundworks_download/package"
cd -
```

A tagged checkout works the same way: `git clone --branch v1.10.0-beta.1 --depth 1 https://github.com/gstangl/groundworks.git` and set `groundworks_source` to it.

Then, in your project root (create a minimal `{ "private": true }` `package.json` first if there is none, so npm cannot install into a parent folder):

<!-- install-example:start -->
```sh
set -eu
test "$(node -p 'require(process.argv[1]).version' "$groundworks_source/package.json")" = "1.10.0-beta.1"
mkdir -p .groundworks/packages
npm pack "$groundworks_source" --pack-destination .groundworks/packages --ignore-scripts
npm install --save-dev --save-exact --ignore-scripts ./.groundworks/packages/gstangl-groundworks-1.10.0-beta.1.tgz
npx --no-install groundworks --version
```
<!-- install-example:end -->

Expected: `1.10.0-beta.1`. Commit `package.json`, the lockfile and `.groundworks/packages/` so others and CI can reinstall offline; keep `node_modules/` out of version control. The commands are for npm; with pnpm, Yarn or Bun use the equivalent local-archive dev dependency with lifecycle scripts disabled.

| Project | Command |
|---|---|
| New, without `AGENTS.md` | `npx --no-install groundworks init` |
| Prototype or existing application | `npx --no-install groundworks adopt`, review, then `npx --no-install groundworks adopt --write` |
| Already uses Groundworks | See [Update](#update) |

Adoption keeps your instructions, settings, application code and status file. It adds what is missing; your agent then merges existing rules deliberately. Groundworks does not scaffold an application.

Finish with `npx --no-install groundworks check` and `npx --no-install groundworks skills check`. A fresh project reports `OK: no findings`. Skills are generated for Claude Code and Codex; choose one with `--runtimes claude-code` or `--runtimes codex` during `init`.

## Skills

Skills are **messages to your agent, not terminal commands**. Name one in a prompt, for example `Use groundworks-sandbox to build three variants of the onboarding screen I can open and compare.`, or use `/groundworks-sandbox` where your runtime offers slash commands. Ordinary coding requests need no skill.

| Skill | Use it to… | What you get |
|---|---|---|
| [`groundworks-sandbox`](skills/groundworks-sandbox.md) | Try an idea in rounds of named variants, apart from the product. | Runnable variants in a local launchscreen and the one you chose, ready to promote. |
| [`groundworks-promote`](skills/groundworks-promote.md) | Turn a chosen prototype into application behavior. | Integrated code with the tests and rules it needs, and a handoff another session can continue. |
| [`groundworks-portless`](skills/groundworks-portless.md) | Implement a change in its own branch and worktree with a local preview. | One reusable environment, a checked preview URL and a matching pull request. |
| [`groundworks-pull-request`](skills/groundworks-pull-request.md) | Work through open pull requests in dependency order. | Checked, repaired candidates and clear merge or close decisions for you. |
| [`groundworks-cleanup`](skills/groundworks-cleanup.md) | Retire finished branches, worktrees and pull requests. | Integrated work on main and an exact list of anything still open. |
| [`groundworks-spec`](skills/groundworks-spec.md) | Describe what a feature must do, or reconstruct it from existing docs and code. | Readable requirements with stable IDs, linked to the checks that prove them. |
| [`groundworks-contract`](skills/groundworks-contract.md) | Define what must always hold in production. | Testable commitments connected to real checks, with gaps named. |
| [`groundworks-grill`](skills/groundworks-grill.md) | Challenge an idea, plan or decision in an intensive conversation. | Sharper intent, explicit choices and a sensible next experiment. |
| [`groundworks-verify`](skills/groundworks-verify.md) | Have a fresh session review one exact commit. | A pass, fail or inconclusive verdict with concrete findings. |
| [`groundworks-integrity`](skills/groundworks-integrity.md) | Audit whether intent, specs, code and evidence agree. | A scoped report and tickets for confirmed findings. |
| [`groundworks-ticket`](skills/groundworks-ticket.md) | Record, assess or close a project issue. | A ticket with *Why*, *Expected result* and *Done when*, or an evidence-backed closure. |
| [`groundworks-release`](skills/groundworks-release.md) | Move one revision to staging or production, or roll production back. | Evidence that the target runs that revision, or the specific gaps. |
| [`groundworks-runner`](skills/groundworks-runner.md) | Make one machine the GitHub self-hosted runner that checks every merge. | A registered, online runner recorded in the project's CI setup. |
| [`groundworks-status`](skills/groundworks-status.md) | See the current goal, open work, evidence and decisions. | A read-only summary and the next sensible step. |
| [`groundworks-update`](skills/groundworks-update.md) | Update the project's Groundworks to a newer release. | A preview, then the verified update on its own branch as a pull request. |
| [`groundworks-feedback`](skills/groundworks-feedback.md) | Report a Groundworks bug, confusing instruction or idea. | A sanitized report, drafted or filed as a public issue. |

Review a [private sandbox over Tailscale](#private-sandbox-handoff) from another device. Its Nudge controls connect to the host automatically.

The usual prototype path is **sandbox → promote → release**, with independent review when the risk warrants it. Everything else is available when a task needs it; there is no mandatory sequence.

## Start working

Describe the outcome you want; the agent finds the rest in the project. For a first feature:

```text
Use groundworks-spec for [feature]. Define the intended behavior and
independent examples before implementation, add a check that rejects a
plausible wrong result and show which checks ran and what remains unproven.
```

You are ready to work when the agent can name the intended outcome, the current task, a runnable preview and the relevant tests. Installation alone proves none of these.

## Sandbox

The sandbox kit gives every idea a titled session: a launchscreen at `/sandbox/`, numbered rounds, lettered variants (A, B, … Z, AA) and a side bar to compare and choose. Earlier rounds are never overwritten. See the [sandbox guide](kit/docs/groundworks/sandbox.md).

```sh
groundworks sandbox new --name first-idea --title "First idea" --question "What should we try?"
groundworks sandbox serve
```

The local server needs no application framework or AI service. Your agent builds the variants with your project's components.

## Specifications and checks

Groundworks keeps intended behavior in plain Markdown [specifications](kit/docs/groundworks/specifications.md) with stable requirement IDs, and connects them to the checks that prove them.

- **Ordinary checks** live in `groundworks/checks.mjs`; **hard contracts**, the few rules that must hold in production, live in `groundworks/contracts.mjs`. Existing project tests are registered, not replaced.
- **Missing, failed and stale evidence stay different.** A passing check counts only for the clean Git revision it ran on.
- **Gates** for staging and production are declared per project; the CLI evaluates them but never deploys or approves a release.
- **Existing projects** can adopt one feature at a time. `groundworks spec inventory`, `spec standardize` and `spec report --write` find features and bring existing documentation into a consistent shape without losing it. See [Spec-Driven Development](kit/docs/groundworks/spec-driven-development.md).

## CLI

Run `groundworks --help` for all commands, or `groundworks <command> --help` for one. With a pinned project version use `npx --no-install groundworks …`. Exit codes: 0 success, 1 findings or a failed check, 2 usage error. Most commands accept `--json`; `groundworks schema` prints the command catalog and `groundworks completion bash|zsh|fish` prints shell completion.

| Outcome | Commands | Guide |
|---|---|---|
| Check structure, contracts, documents and skill drift | `check`, `skills check`, `skills list` | [Verification](kit/docs/groundworks/verification.md) |
| See or refresh evidence | `status`, `status --run` (runs all registered checks) | [Testing](kit/docs/groundworks/testing.md) |
| Collect the context for one feature | `context --feature <id>`, `spec list`, `spec show <id>` | [Specifications](kit/docs/groundworks/specifications.md) |
| Prepare an independent review | `verify <sha>`, then `groundworks-verify` in a fresh session | [Assurance](kit/docs/groundworks/assurance.md#reviewer-independence) |
| Diagnose and update a project | `doctor`, `update`, `upgrade plan`, `upgrade apply`, `upgrade recover` | [Operations](kit/docs/groundworks/operations.md) |
| Review intended changes | `spec diff`, `spec move`, `impact` | [Project workflows](kit/docs/groundworks/project-workflows.md) |
| Find proof for a requirement | `explain <requirement-id>`, `coverage` | [Project workflows](kit/docs/groundworks/project-workflows.md) |
| Plan and run checks | `test plan`, `test run`, `test explain` | [Testing](kit/docs/groundworks/testing.md) |
| Compare calculations with reference cases | `method list`, `method test`, `method compare` | [Methods](kit/docs/groundworks/methods.md) |
| Connect CI and delivery gates | `ci plan`, `ci install`, `ci check`, `gate <target>` | [Delivery](kit/docs/groundworks/delivery.md) |
| Ship your own CLI or Mac app with Homebrew | `homebrew init`, `homebrew check`, `homebrew publish` | [Homebrew delivery](kit/docs/groundworks/homebrew.md) |
| Write and publish tickets | `ticket new`, `ticket publish`, `ticket finish` | [Tickets](kit/docs/groundworks/issues.md) |
| Continue in another session | `change status`, `change resume` | [Task environments](kit/docs/groundworks/tasks.md) |

## Update

**Homebrew:** `brew upgrade groundworks`. To bring a project's Groundworks files up to the new version, run `groundworks update --plan --output update-plan.local.json`, review the plan, then `groundworks update --apply update-plan.local.json`.

**Pinned project version:** from the project root,

```sh
npx --no-install groundworks update --write
```

or ask your agent to use `groundworks-update`, which previews the release, asks once, updates on its own branch and opens a pull request. Without `--write`, `update` asks before installing in a terminal; `--preview` only shows what would change; `--to <version>` selects an exact release.

The updater downloads the release archive over HTTPS, verifies it against `SHA256SUMS` and installs it with npm lifecycle scripts disabled. It updates the files Groundworks manages, stops and names any file you customized instead of overwriting it, keeps a journal for `upgrade recover`, and finishes with `doctor`, `check` and `skills check`. That verifies the installation, not your application. Downgrades are refused. Your own rulebook, specifications, contracts and skill selection stay yours; the agent merges relevant rule changes deliberately. See [safe project updates](kit/docs/groundworks/updates.md).

To add skills that a newer release introduced, preview the change first:

<!-- migration-preview:start -->
```sh
npx --no-install groundworks skills migrate --include-new
```
<!-- migration-preview:end -->

Review the proposed renames and new skills, then apply them and refresh the adapters:

<!-- migration-apply:start -->
```sh
npx --no-install groundworks skills migrate --include-new --write
npx --no-install groundworks adopt --write
npx --no-install groundworks skills generate
```
<!-- migration-apply:end -->

Omit `--include-new` to keep a deliberately smaller selection. Renamed skills move to their current names, and the originals are kept under `.groundworks/migrations/` for recovery.

**Update checks.** `groundworks status` checks for a newer release at most once a day, never in CI, and never installs anything. Stable installations see stable releases; beta installations also see betas. Requests go only to the public GitHub releases of `gstangl/groundworks` and contain no project data. `groundworks status --no-update-check` or `GROUNDWORKS_NO_UPDATE_CHECK=1` turns the check off.

**Migrating from a pre-public beta.** Projects on an older 1.0 beta update with `groundworks update` like any other project, then review `groundworks skills migrate --include-new` before applying it. Releases before 1.0 use a different architecture; follow the legacy section of [INSTALL.md](INSTALL.md#legacy-migration-0x-is-a-different-architecture).

## Browser feedback and previews

Groundworks includes Nudge. Activate it once on the computer running the projects. Portless remains optional.

- **[Portless](https://github.com/vercel-labs/portless)** gives each worktree a stable, named local preview URL, so parallel agents can hand over recognizable previews. It is installed as an exact project dev dependency and needs Node 24 or later. Opt out with `"groundworks": { "portless": false }` in `package.json`. See [local previews](kit/docs/groundworks/previews.md).
- **[Groundworks Nudge](nudge/INSTALL.md)** uses one browser extension and local bridge. Run `groundworks nudge setup` once after installing Groundworks. The next Nudge watcher synchronizes an opted-in Homebrew runtime after `brew upgrade groundworks`. A private Vite app preview can load the same toolbar on another device through the authenticated preview gateway. With it, the sandbox side bar sends your chosen variant straight to the agent, and any element you mark in a preview reaches the agent with its context. One bridge serves all projects on a machine; Groundworks reuses an existing installation. Without Nudge, the side bar copies your choice for you to paste into the chat.

## Feedback

Say **"Groundworks feedback: [what happened]"** to your agent. The `groundworks-feedback` skill prepares a sanitized report with versions, a minimal reproduction, expected and actual behavior and impact. It shows you a draft first; "submit this feedback to Groundworks" files it as a [public issue](https://github.com/gstangl/groundworks/issues/new/choose). Reports are public: never include credentials, customer data or private project details. See the [feedback guide](kit/docs/groundworks/feedback.md).

Report security problems privately as described in the [security policy](https://github.com/gstangl/groundworks/blob/main/SECURITY.md), not in an issue. To contribute, read [CONTRIBUTING.md](https://github.com/gstangl/groundworks/blob/main/CONTRIBUTING.md).

## Limitations

- Read the [changelog](CHANGELOG.md) before updating; a release can change instructions and skills, so each project updates deliberately.
- It guides your agent; it is not a coding agent, an application scaffold or a sandbox. Agent instructions are not a security boundary.
- Passing checks show that the registered checks passed, not that the application is correct, secure or usable.
- Skills are generated for Claude Code and Codex. Other agents can read the files, but their skill discovery is untested.
- The complete updater supports npm-owned projects. pnpm, Yarn and Bun projects install by hand and use `update --plan` / `--apply` for project files.
- Portless needs Node 24+; the task, preview and runner workflows assume Git and GitHub.

Each release is qualified on Node 20, 22 and 24 before publication; the public CI installs the packed package on those versions.

## Learn more

- [Vision](VISION.md): the design principles behind Groundworks.
- [The rulebook](kit/AGENTS.md) adopted into your project, and its [guides](kit/docs/groundworks/).
- [Changelog](CHANGELOG.md).

`lib/` implements the CLI, `kit/` holds the files adopted into projects and `skills/` the skill sources. The project chooses skills in `groundworks/skills.json`; `.agents/skills/` and `.claude/skills/` are generated from them. The `groundworks-` skill prefix is reserved.

MIT licensed. See [LICENSE](LICENSE). The bundled sandbox fonts keep the SIL Open Font License and the sandbox icons the Lucide ISC notice.

## Sandbox round in the chat

Chats that support MCP Apps, such as T3 Code, can show a finished sandbox round as a card. With the Homebrew installation there is nothing to set up: the first Groundworks command after installing or upgrading registers the local MCP server `groundworks` once with Claude Code and Codex, and T3 Code uses their entries. Start a new session to see it.

```sh
groundworks sandbox connect            # register it now, or again
groundworks sandbox connect --remove   # remove it for good
```

Set `GROUNDWORKS_NO_CHAT_CARD=1` before the first command to prevent the registration. An existing entry named `groundworks` is never replaced. For another chat app, add the command `groundworks sandbox mcp` as a local MCP server yourself.

### Local drafts in chat

The same MCP server includes **Groundworks TipTap**. MCP Apps hosts show drafts in a compact editor. Ask the agent to create a draft, or reopen a saved one. Typing stays in the card until you choose **Save**. The host can ask you to confirm a save. Saving checks the revision so an agent's update cannot silently replace a version you were editing.

Drafts and prior revisions are stored on the machine running Groundworks in `~/.groundworks/drafts`. Export gives the subject, Markdown and formatted HTML. An agent can use either body format when creating a separate mail draft with a connected mail tool. The editor itself needs no mail account or external service.

The distributed card and its format converters are bundled. Run `npm run build:draft-editor` after editing their source.

The agent then shows a round with the tool `show_sandbox_round` after `groundworks sandbox ready`. Choose one or more variants, say what should change if you like, and press the button. The plug at the foot of the card tells you where the choice goes: with a `groundworks-portless` preview and its [watcher](kit/docs/groundworks/sandbox.md#connect-nudge) connected it becomes a Nudge order that you can take back, otherwise it becomes a message in this chat. The chat app may ask you to confirm each send. Chats without cards show the round as a list.

The agent names the checkout with each call, so one registration serves every project. The server reads that checkout's `sandbox/` folder and its preview record and talks only to the local Nudge bridge on port 4700.

## Private sandbox handoff

For an authorized Tailscale handoff, keep the canonical Portless URL for evidence. Use the existing private service where configured. Otherwise run the packaged companion on the preview host with the full verified HTTPS sandbox URL. Use only a trusted sandbox on a dedicated host with a `sandbox` DNS label. The serving account can access the whole preview origin.

```sh
node node_modules/@gstangl/groundworks/lib/tailnet/serve.mjs "$sandbox_url"
# Or with the Homebrew installation
node "$(brew --prefix groundworks)/libexec/lib/tailnet/serve.mjs" "$sandbox_url"
```

The host needs signed-in Tailscale with HTTPS and Serve enabled, a private HTTPS Portless proxy and an available tailnet port in 32000–39999. Share the printed link after checking the page. Stop with Ctrl+C. Local launches never enable sharing or change tailnet permissions.

The same Tailscale user can open the link on another device without a browser extension. The shipped picker and Vite sandbox pages use the host's local Nudge bridge on port 4700 automatically. Verify the [watcher](kit/docs/groundworks/sandbox.md#connect-nudge) for that exact host. Check the recipient before sending. With no scoped watcher the picker offers copying. The relay supports declared choices, including numbered element references in Sandbox comments, order status and withdrawal. Screenshot capture uses the local extension.
