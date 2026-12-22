# Install or update Groundworks with an agent

This is the agent entry for **v1.7.0-beta.1** from **gstangl/groundworks**. Read it before changing the target project. The person asked for a local installation or update, not for application work, deployment, a whole-project rewrite or publication of their repository. Preserve product decisions, stronger checks and unrelated work. Ask only for missing access, an ambiguous target or a consequential decision the project cannot answer.

The outcome is a project-local CLI, integrated instructions and discoverable skills, with actual verification and an honest next action. A copied kit is not proof that an application works. Installation needs Node.js 20+, Git and a package manager. No account, token, global installation, MCP server, hosted service or model API key is required.

Use the commands below for the published release named above. Automatic release selection must choose a release that is actually published, not an unreleased checkout with the same manifest version.

## 1. Inspect before installing

Confirm the exact project directory from the person's workspace. Read existing `AGENTS.md`, runtime instructions and the current status. Inspect Git status, the top-level layout, manifests, the authoritative lockfile and Groundworks records without running project scripts. Keep dirty work; stop only where changes overlap. In a monorepo identify the intended package or root rather than defaulting to its parent. A folder with experiments, notes or miscellaneous code is **existing**, not empty; do not reorganize it as part of setup.

Record any installed Groundworks version, dependency source and lockfile resolution before replacing the package. Inspect `groundworks/skills.json`, existing adapters and `docs/engineering/framework-adoption.md` when present. Do not print credentials or environment dumps. Groundworks is distributed as `@gstangl/groundworks` through the GitHub releases of `gstangl/groundworks` and the Homebrew tap `gstangl/tap`; similarly named packages on the public npm registry are not Groundworks.

For an update request without a version, use the installed CLI's `update --json` when available, or list the published releases of `gstangl/groundworks` (`https://github.com/gstangl/groundworks/releases`). Select by semantic version, not release date: exclude drafts and 0.x; stable installations stay stable, prerelease installations may use newer prereleases or stable releases. For a fresh installation prefer stable 1.x+; when none exists, use the newest 1.0 beta. Do not substitute a tag without a published release. If the selected tag differs from this entry's version, read **that tag's** `INSTALL.md` and continue there instead. An explicit target version stays explicit. Unavailable discovery is unknown, not permission to guess or downgrade.

## 2. Obtain the matching source

Download the release archive and its checksum outside the application, verify and extract it:

<!-- source-example:start -->
```sh
groundworks_project="$PWD"
groundworks_download="$(mktemp -d)"
cd "$groundworks_download"
curl -fsSLO https://github.com/gstangl/groundworks/releases/download/v1.7.0-beta.1/gstangl-groundworks-1.7.0-beta.1.tgz
curl -fsSLO https://github.com/gstangl/groundworks/releases/download/v1.7.0-beta.1/SHA256SUMS
shasum -a 256 -c SHA256SUMS
tar -xzf gstangl-groundworks-1.7.0-beta.1.tgz
cd "$groundworks_project"
groundworks_source="$groundworks_download/package"
node -p 'const p = require(process.argv[1]); `${p.name}@${p.version}`' "$groundworks_source/package.json"
```
<!-- source-example:end -->

Expected identity: `@gstangl/groundworks@1.7.0-beta.1`. A checksum mismatch stops installation; do not retry with another source. Record the archive checksum.

Alternatively, clone the tag: `git clone --branch v1.7.0-beta.1 --depth 1 https://github.com/gstangl/groundworks.git "$groundworks_download/source"`, set `groundworks_source` to that directory and record `git -C "$groundworks_source" rev-parse HEAD`. Never use moving `main` or an unqualified registry install. If the person supplied the archive themselves, verify it the same way and use it. If a browser cannot read this file, fetch it from `https://raw.githubusercontent.com/gstangl/groundworks/v1.7.0-beta.1/INSTALL.md`.

Read the source's `README.md`, this `INSTALL.md` and the relevant kit files before executing its CLI. Then run the read-only inventory, **before installing the package**:

```sh
node "$groundworks_source/bin/groundworks.mjs" adopt "$groundworks_project" --json
```

`inventory.onboarding` reports known signals, installed and requested versions, package manager, legacy files and conflicts. An explicit `init`/`adopt` directory is used exactly, never resolved to an ancestor. The classification assists judgment; customized or older layouts may need further inspection. Inventory exits 0 when it produced a report, including `review`; read the state and problems, not only the exit code.

| State / observation | Route |
|---|---|
| `empty`: no substantive files | Install, then `init` with the explicit target |
| `existing`: app, prototype or unstructured files, no Groundworks signals | Install, then `adopt --write`; merge instructions, keep the app |
| `kit`: current-generation files | Compare versions and sources; use the update route in section 3 |
| `installed`: the package is present and the kit is not | Say that it is installed, then adopt; this is not a damaged install |
| `legacy`: 0.x adoption or Controls files, including mixed generations | Use [Legacy migration](#legacy-migration-0x-is-a-different-architecture) before any package or kit writes |
| `review`: damaged or partial install, symlink ownership or conflicting lockfiles | Resolve the specific uncertainty first; never fall through to `init` |

Tell the person the detected case and the proposed bounded action, then continue where authorized. Do not ask them to classify the project themselves.

## 3. Install and integrate

### Update an existing installation

For an **existing scoped npm installation**, use the verified new source as the updater before replacing the old package:

```sh
node "$groundworks_source/bin/groundworks.mjs" update "$groundworks_project" --to 1.7.0-beta.1 --write
```

To use the downloaded archive directly, add `--package "$groundworks_download/gstangl-groundworks-1.7.0-beta.1.tgz"`. The updater obtains the exact package, preserves verified ownership of old files, installs with lifecycle scripts disabled, reconciles managed files and verifies the installed CLI. Keep its `.groundworks/packages/` archive: npm retains a file dependency on it. An incomplete result names conflicts and recovery; do not continue as though integration succeeded. Do not install the new dependency by hand first: that would discard the old bytes needed for the ownership comparison.

Later updates use `npx --no-install groundworks update --write`, or bare `update` with a terminal confirmation. `--preview`, unattended discovery and `--json` without `--write` do not install. Other package managers and legacy unscoped packages use the deliberate migration route below.

**Migrating from a pre-public beta.** A project on an older 1.0 beta updates with `groundworks update` as above. Then follow [README Update](README.md#update): preview `skills migrate --include-new`, review renames and new skills, apply the conflict-free migration, fill missing kit files with `adopt --write` and refresh the adapters. Omit `--include-new` when the project deliberately uses a smaller selection. Customized adapters stop for reconciliation. Compare the retained `AGENTS.md` and standards with the package's `kit/` and merge changed rules deliberately; `check` lists changed shipped standards.

`package.json` sets `groundworks.updatePolicy` to `migration`. A version bump changes instructions, so it is not a routine patch. If the project merges dependency updates automatically, exclude this package until the migration has run. For **the same version**, avoid needless reinstallation: verify provenance, fill genuinely missing files and repair explained drift. For **a newer installed version**, report it and do not downgrade without explicit authorization. Unknown or custom versions and sources require reconciliation, not guessed semver ordering.

The update plan adds missing checks, specification, gate and method registers empty, without changing existing contracts or policies. `upgrade plan` and `upgrade apply` remain the inspected-plan route. `upgrade recover <journal-id>` previews guarded file recovery; `--write` applies it only while recorded files are unchanged. It does not restore `node_modules` or external effects. The updater refuses to hide an unresolved journal, even if the package version is current.

### New installation or package-manager migration

For a new installation, or a deliberately reviewed migration from another package manager or a legacy unscoped package, follow the [README install commands](README.md#manual-installation), using the verified `groundworks_source`. Run package operations in `groundworks_project`, not in the source directory. If the project has no `package.json`, create a minimal `{ "private": true }` there with the editing tool first: this prevents npm from using an ancestor's package. It is development tooling, not a change of application stack. Preserve existing manifests. Use the project's established npm, pnpm, Yarn or Bun route and pinned manager version; do not create a second lockfile. The README shell example is for npm; for another manager use its local-archive dev-dependency equivalent with lifecycle scripts disabled, or report the gap before switching managers. Keep the packed archive, manifest and matching lockfile for reproducible installation, and exclude `node_modules/` without replacing existing ignore rules.

A pinned project version is recommended for teams and CI. If the person explicitly prefers the Homebrew command (`brew install gstangl/tap/groundworks`) without a project dependency, use `groundworks` in place of `npx --no-install groundworks` below and report that the project does not pin a version.

For **empty** or **existing without Groundworks**, run the corresponding command from the project:

```sh
npx --no-install groundworks init "$groundworks_project"
# OR, for existing work:
npx --no-install groundworks adopt "$groundworks_project" --write
```

Use only the applicable command. The direct local executable is `node node_modules/@gstangl/groundworks/bin/groundworks.mjs`; prefer it if the package manager does not expose `npx`. No CLI command needs an AI model. Sixteen skills are selected by default and generated for Codex and Claude Code; existing selections and custom skills belong to the project. `groundworks/skills.json` is the ownership boundary a host generator must consult. Generation and adoption refuse to overwrite selected targets without the `Generated by groundworks` header; resolve ownership first.

### Integrate retained project files

The CLI preserves existing files; the agent integrates them. Compare `AGENTS.md`, runtime adapters, standards and hook settings with the shipped `kit/`. Keep project-specific rules, route to the canonical status, architecture and tests and avoid duplicate authority. Include the shipped Groundworks update route; explain that status may check for releases but cannot authorize installation. Merge the Claude hook into the existing configuration, never replace other hooks. Do not invent a stack, product outcome, sandbox location, preview command, test result or contract. Record missing decisions in the existing status; initializing a blank folder does not authorize scaffolding an application.

The character lives in `SOUL.md`, in English, with the project's conversation and artifact-language preferences. Keep existing preferences and real examples; do not replace a customized character wholesale. Merge the [owner input](kit/AGENTS.md#owner-input) section and the checkout scope rule from [the shipped rulebook](kit/AGENTS.md#start-here) into retained instructions. Retain stronger existing gates unless the person explicitly changes them; record stage-specific essential behavior, blocking checks and approvals in the existing release ladder.

Read `docs/groundworks/testing.md` before running application checks and `docs/groundworks/delivery.md` before connecting CI. A fresh project can start with one feature. On macOS or Linux with Python 3, `groundworks check-run --shared -- <command>` coordinates checkout-local checks; route local build and check tuning to the [parallelism method](kit/docs/groundworks/optimization.md#tune-local-parallelism) and keep measured project settings.

### Task environments, specifications and pull requests

`groundworks-portless` owns implementation environments, supported web previews and pull request preparation. Reconcile retained `AGENTS.md` to route independent implementation through it; keep explicit alternative servers, local-only requests and stronger project authority. Open the task checkout as the workspace so host searches and watchers start there. On macOS, if Spotlight indexing of task copies creates load, the person can exclude the dedicated worktree parent in Spotlight's privacy settings, keeping the main checkout indexed. For finished tasks, run `groundworks change reconcile` from a retained checkout and inspect the plan before an authorized `--write`. Update agents that share a task store to the same Groundworks version. [Task guidance](kit/docs/groundworks/tasks.md) covers non-web work, continuation, services and pull request delivery.

`groundworks-spec` is the central Spec-Driven Development skill. A requested existing-project pass uses `spec inventory`, `spec standardize` and `spec report --write`, preserves original documentation and settled decisions, and keeps local, CI and human proof separate; see the [workflow](kit/docs/groundworks/spec-driven-development.md). Installation alone does not start such a pass.

First pull request work and material PR/CI workflow changes follow [execution setup](kit/docs/groundworks/pr-ci-setup.md): GitHub Actions, local triggering or a scheduled cloud agent, keeping existing checks and actual authority. Installing a skill neither configures provider access nor grants authority for remote actions.

### Add one skill to an existing selection

An update preserves `groundworks/skills.json`, so an older project gains a new package skill only when it is selected. When the person asks for one skill (for example `groundworks-spec`, `groundworks-update`, `groundworks-runner`, `groundworks-portless` or `groundworks-pull-request`), add only `{"name":"<skill>","source":"package"}` to the existing `skills` array. Keep runtimes, metadata and other selections; reconcile any project-owned skill with the same name first, and update a recorded exclusion to reflect the new decision. Do not use `skills migrate --include-new` for a single skill: it selects every missing default.

Run the installed CLI's `skills generate`, `skills check` and `skills list`. Verify `.agents/skills/<skill>/SKILL.md` for Codex and `.claude/skills/<skill>/SKILL.md` for Claude Code when those runtimes are selected, commit the adapters and open a fresh agent session in the same root. Generated files prove adapter delivery; the host's skill picker or an actual invocation proves discovery separately.

## 4. Install companions

Portless and Groundworks Nudge are independent, optional companions; Nudge lets the sandbox side bar hand a choice straight to the agent. On first installation, offer both once through a structured choice; unanswered offers install neither. Preserve settled choices.

### Portless

After Portless is selected, install it in the confirmed project as an exact local development dependency. A recorded `groundworks.portless: false` remains an exclusion; record a new opt-out as that boolean in the existing `groundworks` object, keeping its other keys. Do not uninstall a pre-existing package when the person excludes this setup. Keep an existing Portless declaration, version and configuration.

The reviewed default is `portless@0.15.7` from [Vercel Labs](https://github.com/vercel-labs/portless), published on the public npm registry. It requires Node 24+; check the runtime first. Groundworks itself supports Node 20 and 22; report incompatible companion setup and its next action instead of upgrading the person's runtime or treating it as an opt-out.

For an npm-owned project:

```sh
npx --no-install groundworks doctor --project "$groundworks_project" --repair portless --json
npx --no-install groundworks doctor --project "$groundworks_project" --repair portless --write --json
```

Read the plan before applying it. Missing manager ownership, an existing selection needing restoration and incompatible Node stop the automatic repair. The direct equivalent is:

```sh
npm install --save-dev --save-exact --ignore-scripts portless@0.15.7
npx --no-install portless --version
```

For pnpm, Yarn or Bun, use the project's pinned manager with the equivalent exact dev-dependency command and lifecycle scripts suppressed; keep its lockfile and workspace ownership. Verify the package name, exact selection and local executable version. If installation fails, inspect the manifest and lockfile diff and report incomplete companion setup.

Install the companion only. Do not start its proxy, trust a certificate, change `/etc/hosts`, install an OS service or rewrite the application's dev scripts. The shipped [preview guidance](kit/docs/groundworks/previews.md) explains named URLs, handover and frontend/backend ownership; integrate its route into retained project instructions where relevant. The task launcher additionally needs an already configured local Portless proxy.

### Groundworks Nudge

For selected Nudge, first run `command -v groundworks-nudge` and, if found, `groundworks-nudge status --check`. Reuse an existing installation, however it was set up: its CLI, bridge and runtime skill. Only when it is missing follow its [installation guide](https://github.com/gstangl/nudge-extension/blob/main/INSTALL.md), which installs the extension, the bridge and the skill. One bridge serves every project on the machine: never install a second project-owned copy, start a second bridge, or stop or replace a running listener; `groundworks-nudge ensure-bridge` validates a listener before reuse. Nudge owns its browser installation and updates. Verify the installed version's Portless hostname support and report companion readiness separately from Groundworks.

## Workspace checks

For a project with several workspace packages, `groundworks turbo setup --json` previews a pinned Turborepo development dependency and a `turbo.json` whose checks are invalidated by changes in their own package or its workspace dependencies; `--write` applies it for npm projects. Groundworks then runs every check with one Turborepo cache shared by all worktrees and records executed and replayed tasks; target runs execute every task. Run `groundworks turbo audit --task test` once after setup to find files a check reads outside its cache key. Single-package projects skip this. See [workspace checks](kit/docs/groundworks/workspaces.md).

## 5. Verify and hand off

Complete companion setup before reporting the handoff. Report a deliberately excluded companion as excluded and unavailable or failed setup as incomplete, even when framework checks pass.

From the target root, run the local package's `--version`, `doctor`, `check`, `skills list`, `skills check` and `agent check`. Resolve errors; adapter checks leave host invocation unobserved. Read the findings and reconcile adoption gaps. Snapshot growth is advisory; freeze it with `budget freeze --reason "..."` to record an intended new baseline, never to hide an instruction-size failure. Inspect the final diff for preserved application code, unrelated work and lockfile changes. Run only relevant, safe existing project checks; `status --run` executes project harnesses, so review their commands and side effects first.

Check runtime discovery in a **fresh session** when available: the agent should find `groundworks-status` and `groundworks-feedback` without extra context. Adapter files alone are not discovery proof. If a fresh runtime cannot be launched, report `adapters verified; fresh-session discovery pending` and tell the person to reopen their agent. A feedback test prepares a draft only; do not create test issues upstream.

Report the detected initial case, archive checksum or source commit and installed version, changed and preserved files, companion state, actual check results, the recovery path for an update and any remaining decisions. Separate **installed**, **integrated**, **runtime discovered** and **application verified**; never report all four from one green command. End with one useful next project task, or one question about the missing outcome. Do not commit, push or deploy the application unless separately asked.

## Legacy migration: 0.x is a different architecture

Do not run a 0.x `groundworks-update` skill to install 1.0, and do not overlay two frameworks silently. Before writes, inventory the active adoption mapping, Controls/CI adapters, runtime skill pointers, contracts, evidence and framework log. Propose a short mapping in the existing task or status, not a new mandatory ledger:

| Preserve | Map to 1.0 |
|---|---|
| Product intent, architecture, approvals and project-specific rules | Project sources and the integrated `AGENTS.md` |
| Contract definitions, IDs, actual harnesses and cadence | `groundworks/contracts.mjs`, linking their existing canonical definitions |
| Existing stronger CI/proof and risk gates | Keep them or replace with demonstrated equivalent coverage |
| Status and historical evidence | One existing status file; retain evidence with its original scope, never upgrade old assurance |
| Framework lessons and upstream issue links | Existing lessons and history; use the feedback procedure for future reports |

Ask for one scoped migration decision if retiring a 0.x authority or gate would change project policy or cannot be mapped without loss. A routine install or update request does not authorize weakening those commitments. Explain the unresolved item and leave the current installation usable while waiting. Where the person already explicitly authorized that exact migration, proceed without asking again.

After the mapping is authorized, take a recoverable copy of the exact touched instructions, manifest and lockfile, old adoption record and framework-owned runtime pointers. Keep the recovery paths in the existing status. Move only identified superseded pointers out of discovery into that backup; keep project and custom skills. Install the new package, adopt missing files, merge the mapped rules and register, and retire active 0.x routing references in the same bounded change. Keep historical files as history, not a second active authority. Do not delete old Controls or CI until their still-required proof has an executable replacement. Conflicts or unexpected changes stop the migration; use the named backup to recover only this operation's changes. This is agent-assisted migration, not a universal automatic converter.
