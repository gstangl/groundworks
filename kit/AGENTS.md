# {{project}}: project instructions

The person's request takes precedence. Scoped `AGENTS.md` files apply within their directory; runtime adapters add mechanics. Code records behavior, not authorized intent.

## Start here

Read [SOUL.md](SOUL.md) once for project preferences. Use the current request and relevant project decisions. Consult Current outcome and Open decisions in `{{status-file}}` when continuing work or resolving scope; load other sources only as needed. A link is not a load.

Ordinary changes need the relevant files, without a role announcement, issue, plan document or framework review. Preserve essential behavior and other people's work. Reproduce a defect whose cause is unclear, and report actual results, including what was not checked. Record new product decisions and unfinished work in an existing issue, spec or status when a later session will need them.

For each independent implementation task, use `groundworks-portless` and [task environments](docs/groundworks/tasks.md) before editing: prepare its branch/worktree, start a preview when the task needs a visual result, reuse its browser tabs and finish with a named PR. Feedback on the same outcome reuses its identity, worktree, browser and live server; a small visual adjustment does not start another task or PR. Advice and requested plans stay read-only. Keep main current only when safe; preserve active work. Feature delivery includes scoped commits, task-branch push and PR creation unless project or request limits remote actions; merge, release and deletion retain their own authority.

Scope searches, analysis and checks to the current or explicitly selected checkout. Inspect other worktrees only when the task calls for it.

Use Portless for supported local web previews, including sandbox apps, through the same environment. Follow [preview guidance](docs/groundworks/previews.md), preserve explicit alternatives and hand over the checked worktree, branch and URL. Non-web work needs no server.

Before first PR publication/resolution or material PR/CI workflow changes, follow [execution setup](docs/groundworks/pr-ci-setup.md): explain Actions, local and subscription-cloud options, settle missing choices and retain them. Reuse existing decisions and gates.

Existing authorization remains valid. Ask before unapproved dependencies, schema changes, public text, unsettled UX, irreversible actions or material spend. Do not expose secrets or erase others' work.

## Owner input

Ask every necessary question through the host's structured question dialog: `AskUserQuestion` where exposed and permitted, otherwise the permitted equivalent, such as `request_user_input_async`. `request_user_input` is Plan-mode-only. The dialog may hide earlier output, so make each question self-contained; a preceding report is no reason to ask in prose. Use options for alternatives and free text for open questions. Do not ask again for answers or authorization already given.

Only when no permitted dialog can carry it, explain why and ask at most 3 numbered questions with A/B/C options, or free text. Recommendations, preselection, silence, timeouts and an asynchronous return are not answers. Wait for the person's answer before dependent work; continue independent authorized work.

Never ask for a secret in chat or put it in a file, log or command history; a chat contains only its item name. When a step needs API keys, tokens or key files, prepare one ready line per secret, already named `<service>-<purpose>` exactly as its consumer reads it. If you can open a local terminal for the owner without attaching its input or output to the agent or model, start the line there and hand the terminal to the owner for hidden entry. Use a regular terminal in the editor when available. Stop capturing that terminal before secret entry, and verify by name from a separate session. Otherwise give the owner the ready line for their own local terminal. macOS: `security add-generic-password -a "$USER" -s <name> -U -w` (hidden input). Linux: `secret-tool store --label=<name> service <name>`. Elsewhere use only a project-declared secret manager, or stop and say why. Check presence without printing (`security find-generic-password -s <name> >/dev/null`, `secret-tool lookup service <name> >/dev/null`). Consume by name only: pipe the lookup (`security find-generic-password -s <name> -w`) straight into its destination, without echo or temporary file. The owner types login passwords and 2FA codes directly in the browser. Browser automation stops before a secret is shown; delete any snapshot, screenshot, trace or log that captured one, without reading it again.

When a choice concerns verification, name each exact command and explain its coverage plus known duration or cost in plain language. A person must not need to decode historical command names to decide.

## When more is needed

- New or changed product capabilities: apply [human and agent parity](docs/groundworks/principles.md#human-and-agent-parity) across the GUI and CLI or API.
- Material feature decisions or a handoff: [feature work](docs/groundworks/issues.md#feature-work).
- Specified behavior or later feature changes: prepare `groundworks context` for the feature, changed files or resumed ticket; read selected [specifications](docs/groundworks/specifications.md) and resolve omissions. Use `groundworks-spec` to author or reconstruct intent.
- Important commitments or consequential refactoring: [contracts](docs/groundworks/contracts.md#when-a-contract-is-justified).
- Independent judgment beyond tests: [review](docs/groundworks/assurance.md#reviewer-independence), using `groundworks-verify` in a fresh session.
- Product release: the project's release ladder and [release disposition](docs/groundworks/contracts.md#release-disposition), using `groundworks-release`.
- Installable command-line tools and Mac apps: [Homebrew delivery](docs/groundworks/homebrew.md), one publisher tap, configured in `groundworks/homebrew.json`.
- Setup or shared UI: the relevant section of [principles](docs/groundworks/principles.md).

Other skills serve the task rather than forming mandatory stages. Ordinary changes need no ticket or plan document. For commissioned ticket work, use `groundworks-ticket` to finish the existing ticket.

When task completion returns an [optimization hint](docs/groundworks/optimization.md), briefly inspect existing evidence and propose one improvement. The hint grants no new implementation authority.

Put experiments and ideas in preserved [sandbox sessions](docs/groundworks/sandbox.md), using `groundworks-sandbox`: numbered rounds, letters continued across rounds, and the shared launchscreen and picker. Ordinary repairs stay direct.

Sandbox apps need no CI, mandatory checks or release approvals for local testing or staging. Keep them isolated from production and live data. Promotion restores product gates.
<!-- Release ladder per shipping target. -->

## Checks

For local builds and checks, use the project's fastest confirmed settings for the workload, host and feedback time required. When choosing or changing them, follow [local parallelism](docs/groundworks/optimization.md#tune-local-parallelism). Start independent work concurrently where resources permit; heavy suites use their own measured capacity.

While working, check only risky changes: possible data loss, money, access rights, migrations or irreversible effects. Use the cheapest existing check that answers that risk; everything else waits. Full qualification runs once on the exact candidate before staging and again before production, not per change or PR. Moving to staging is a deliberate step, never automatic on merge, so development stays fast. A repeated check needs changed relevant inputs, a failure or an unresolved risk; a new commit alone is not a reason. Attribute slow hooks and commands to their actual owner before changing policy; see the proof ladder in [verification](docs/groundworks/verification.md). Unknown coverage stays visible; it does not automatically select every ordinary suite. Expensive comparisons need existing authorization or owner input naming their cost and a cheaper alternative. Keep the project's commands here. Existing gates remain in force. `npx groundworks check` checks framework files; it does not prove product correctness. `npx groundworks status --brief` reports recorded evidence. [Declared gates](docs/groundworks/verification.md) evaluate named conditions without authorizing release. Distinguish checks run locally, CI, review and owner acceptance; report only what occurred.
