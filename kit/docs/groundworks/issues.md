# Work records

Use the project's tracker, GitHub Issues by default. Ticket and Issue mean the same work record; `groundworks-ticket` is canonical and `groundworks-issue` is a compatibility alias. Ordinary changes need no ticket.

## Every ticket

Use three sections: **Why** describes the problem and who it affects; **Expected result** describes the outcome; **Done when** lists concrete acceptance criteria. Add **References** for canonical specifications and decisions; mapped features require their specification links. Add decisions, notes or results when useful; omit empty sections.

The title and opening stand alone. Use plain English unless the project chooses otherwise. One ticket covers one acceptable result; steps remain a checklist unless separately deliverable.

For large work, use [demonstrable slices and real dependencies](engineering-methods.md#shape-larger-work-and-interfaces). Keep durable exclusion reasons in existing decisions or ticket dispositions. Distinguish deferred, already delivered and rejected work.

A spec owns durable behavior; a ticket summarizes a bounded change and links that rule. A bug needs evidence of a difference from intended behavior. Unknown intent calls for an investigation with observations and open decisions. Ticket creation does not authorize implementation or resolve decisions.

For findings, distinguish defects from missing evidence/protection and identify any target-specific blocker under [release disposition](contracts.md#release-disposition). Reuse matching issues. Report-only work creates no tickets; unavailable access leaves a draft.

## Local drafts and GitHub

`groundworks ticket new` prepares `docs/tickets/<id>.md`; `--write` creates without overwriting. Flat frontmatter records id, type (change, bug or investigation), status (proposed, active or done), comma-separated features and optional language. Keep the id when renaming the title. Edit prose directly; `ticket check` validates structure and references. Replace placeholders before publishing. Inline Markdown links resolve relative to the ticket; completion evidence paths resolve from the project root. HTTPS links are syntactically checked, not fetched.

GitHub operations require explicit invocation, authenticated `gh` and a matching repository remote. A stable marker finds open and closed issues; local tracking protects human edits. Review related issues for semantic duplicates. A process lock guards concurrent local writes. Cross-machine edits can still race; inspect the readback.

Publish converts local references to immutable GitHub links; targets must match HEAD. Uncommitted completion evidence is labeled local with its content hash. Conflicts or uncertain delivery stop writes, including later retries. Reconcile the marker and tracking baseline; never force a duplicate. Local validation needs no network.

## Feature work

Before material implementation, keep intent and important preservation decisions in the existing issue, spec or status. For UI, identify the chosen visual reference, states and permitted changes. Resolve consequential gaps through [owner input](../../AGENTS.md#owner-input).

Keep important configuration in canonical typed or validated data consumed by code. Select checks for the affected commitments, including independent counterexamples. Wire appropriate automated protection into existing CI; report absent CI or remaining human/visual acceptance. Use contracts for material obligations, incidents or dependencies, not every feature. Routine changes need neither a feature dossier nor a checklist of omitted artifacts.

## Handoff issue

For prototype promotion, reuse a sufficient spec, ticket, status or experiment record as the handoff. Link it from the experiment so another session can find the chosen outcome. A separate ticket is needed only when requested or useful for coordinating remaining work; tracker access is not a prerequisite.

Preserve the chosen prototype/revision, authorized decisions, behavior and checks. Record migration, interfaces or security where material. Update results and remaining work. Existing decisions stand; no duplicate approval or specification is required.

## Cold-reader rule

Someone outside the conversation can find the outcome, decisions, current result, evidence and next action. Record missing choices before dependent work. Source links suffice.

## Finish ticket work

Commissioned ticket implementation includes closure on fulfillment unless the owner reserved it. Assess each criterion against the delivered revision and actual proof; record results and remaining gaps. References, brainstorming and assessment requests alone do not authorize tracker changes.

CLI finish needs an existing commit and one passing result with evidence references per criterion. It records results before closing, reads back both and then marks local status done. The caller judges whether references prove claims; the CLI validates existence or URL syntax.

Incomplete work stays open. Record authorized criteria changes explicitly; closure does not establish release, deployment, independent review or human acceptance. Read back tracker state after writing. If delivery is uncertain, reconcile it before retrying.
