# Choose PR and CI execution

Use this guidance at first PR publication/resolution without a known execution decision, or for material PR/CI provider, trigger, schedule, gate or permission changes. Read project instructions/workflows first. Reuse settled choices and authority; routine edits, repeat PRs, check execution and advice need no questionnaire. Existing CI wiring settles the check location. Authorized PR publication continues; new automation/policy waits for missing decisions. CLI commands remain deterministic.

## Explain and ask

Explain the setup and these paths in the person's language:

| Path | What it provides |
|---|---|
| GitHub Actions | Repository-triggered checks on hosted or owned [proof-host](delivery.md#proof-host) runners; optional commissioned agent jobs need own authentication/billing. |
| Local triggering | PR agent work starts in a local session; checks retain their separately chosen location. |
| Subscription cloud | Provider-hosted agent work starts on a schedule or supported event, using verified account capabilities. |

Use [owner input](../../AGENTS.md#owner-input) for unresolved choices, separately:

1. **Checks:** GitHub Actions or local execution, subject to existing required CI. Retain established CI.
2. **PR agent:** local on request, subscription cloud on schedule/event, or a GitHub Actions agent job. A checks-only project needs no additional agent workflow.

Recommend from context; recommendations are not answers. Combine choices explicitly: local agent plus required Actions is common. Preserve stronger gates. Ask only relevant missing details: canonical commands, events or cloud provider/environment, cadence/timezone, runtime/usage limits and reporting. Retain existing inspection, repair, push, PR-publication, comment/review, merge and closure authority; clarify only missing powers. Profile selection grants no release or new-spend authority.

## Retain the decision

Use a labelled `PR/CI execution:` paragraph beside Checks, Proof or a linked project workflow document. Recognize equivalent existing prose; never record decisions in this shipped guide. Retain repository/branch scope, agent runner/trigger, check commands/gate policy, powers, reporting, continuation and readiness evidence. Cloud adds environment/schedule identity, timezone, limits and pause/resume instructions. Cite the actual answer or existing authority; credentials stay in the provider store.

Commit this as a small setup change or separate commit. Other checkouts/cloud runs reuse it once their base contains it. Until then, share the pending decision's existing source rather than re-asking or pretending it is available. Commit required adapters there. Distinguish intended, configured and verified; reconsider only changed settings. Reconcile retained adopter routing deliberately.

## Prepare, apply and prove

Prepare commands, workflow diff or cloud prompt. Apply commissioned changes, preserving stronger checks and project files.

- **Actions:** reuse existing workflows; [delivery integration](delivery.md) supplies missing npm wiring. Verify runs and repository protection separately. Deterministic checks need no model subscription; agent jobs need their documented authentication/cost path.
- **Local:** use canonical commands in the matching task worktree. Local evidence cannot satisfy required remote CI.
- **Cloud:** verify current official documentation, account/repository/tools/network access and subscription authentication. [OpenAI](https://learn.chatgpt.com/docs/environments/cloud-environments) needs a coding environment plus available [delegation/scheduling](https://learn.chatgpt.com/docs/dots/tasks-and-memory); desktop project schedules need their machine. [Claude](https://code.claude.com/docs/en/routines) and [Grok](https://docs.x.ai/grok-bot/skills-routines-and-automations) differ.

Recorded powers are instructions, not technical enforcement. Check connected identity, repository/app scope and protections it cannot bypass. Verify provider overage/usage-credit settings; label each cap technically enforced or instruction-only. Do not promise bounded charges from a prompt or assume quota stops metered overage.

Test a bounded run and inspect output; green infrastructure status alone is not task success. Read back the destination, configured trigger and next run before claiming scheduling. Preserve blockers; get an answer before substituting a provider, paid API or local runner.

## Gates and unattended work

AI review remains advisory until authorized named criteria become blocking through an executable check and verified provider enforcement. Required proof stays unresolved when absent. Preserve [gate policy](verification.md) and exact-subject evidence.

Cloud prompts reference committed `groundworks-pull-request` and project instructions. Name a reachable durable continuation/report location: provider session/artifact, or authorized PR/issue records. Without remote write authority, retain output in the provider session and verify the next run can retrieve it. Ignored task/evidence files, local browsers and Portless URLs do not transfer automatically. Local task claims are not distributed locks; coordinate cloud/local writers and duplicate triggers before writes.

Reuse saved decisions. Pause dependent actions for missing prerequisites; continue independent work within powers and limits. Stop unproductive retries, retain partial results/next steps and confirm remote outcomes under [PR guidance](pull-requests.md). Failures, quota loss, silence or an absent owner never grant authority or turn tests green.
