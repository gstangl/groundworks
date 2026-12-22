# Work records

Use the project's tracker, GitHub Issues by default. `groundworks-ticket` covers issues, including the `groundworks-issue` alias. Ordinary changes need no ticket.

## Every ticket

Write one independently acceptable outcome in plain English unless the project chooses otherwise. Title and opening stand alone. Keep steps together unless independently deliverable.

- **Why** names the problem, affected people and concrete use case.
- **Source** attributes each material expectation to a request, accepted specification clause or decision. Summarize chat decisions with decision maker and date. Separate reports, observed facts, hypotheses and proposals from commitments. Unknown intent calls for an investigation.
- **Reproduction** for bugs gives version or revision, starting state, minimal safe input, steps or commands, actual result and frequency if intermittent. If reproduction fails, record attempts and missing conditions. A bug requires evidence of deviation.
- **Expected result** describes observable behavior and limits. For investigations, state known facts, open questions and what would settle them.
- **Done when** gives one independent test per line with starting state, action and exact expected result. Include relevant counterexamples, [interface parity](principles.md#human-and-agent-parity) and human checks. For example, duplicating quote Q in either interface creates a distinct ID visible in both. A denied attempt creates nothing.

Add **Preserve** for important unchanged behavior, **Open decisions** for unresolved choices, **Implementation notes** when helpful and **References** for canonical links (required for mapped specs). Omit empty sections. Specs own durable rules. Tickets grant no implementation or decision authority.

Use [demonstrable slices](engineering-methods.md#shape-larger-work-and-interfaces) for larger work. Retain reasons for deferred, delivered or rejected scope. Distinguish defects from missing protection or proof and identify [target blockers](contracts.md#release-disposition). Reuse matching tickets. Report-only work creates none. Without access, leave a draft.

## Prioritize open work

Use the Eisenhower matrix in `groundworks-ticket`. Read current tracker state, decisions, checks and reviews. Link related work and name remaining scope. Report uncertainty, blockers and next steps. Tracker changes and implementation require their own authority.

## Cold-reader rule

Before publishing, check that someone without the conversation can locate each decision, reproduce the observation or understand its limits, derive the same tests, find current evidence and identify open choices and next steps. Verify essential links and summarize inaccessible sources safely. Exclude secrets and private data.

## Local drafts and GitHub

`groundworks ticket new` previews `docs/tickets/<id>.md`. `--write` creates without overwriting. Keep the id across renames. Flat frontmatter records ticket_format (2), type (change, bug or investigation), status (proposed, active or done), comma-separated features and optional language. Edit Markdown directly.

`ticket check` validates structure and references offline. Inline links resolve from the ticket, completion evidence from the project root. HTTPS gets syntax checks. Replace placeholders before publication. Older tickets remain readable, updatable and finishable. First publication requires current sections.

Explicit GitHub operations require authenticated `gh` and a matching remote. Creation and format 2 edits, including completion, check GitHub.com issue and PR URLs in prose and Markdown links. Review individual comments, other external sources and relevance yourself. Local links become immutable URLs matching HEAD. Uncommitted completion evidence carries a local hash.

Search for semantic duplicates. A marker finds open and closed issues. Tracking protects human edits. Local locks cannot prevent cross-machine races. Inspect readback. On conflict or uncertain delivery reconcile marker and baseline before retrying.

## Feature work

Before material implementation, preserve intent and constraints in an issue, spec or status. Identify UI references, states and permitted changes. Resolve consequential gaps through [owner input](../../AGENTS.md#owner-input).

Use canonical typed or validated configuration. Protect affected commitments in existing CI. Report missing CI and outstanding visual or human acceptance. Reserve contracts for material obligations, incidents or dependencies.

## Handoff issue

Link the experiment to an existing record preserving the chosen revision, decisions, behavior, checks, results, remaining work and material migration, interface or security concerns. Create a separate ticket only on request or for coordination. No duplicate approval or tracker access is required.

## Finish ticket work

Commissioned implementation includes closure unless reserved. References, brainstorming and assessments authorize no tracker changes. Record authorized criteria changes, results and gaps. Leave incomplete work open.

CLI finish requires an existing commit and passing evidence per criterion. Judge relevance yourself. It records **Result**, closes, confirms both remotely and marks local status done. Read back writes. Closure establishes neither deployment, release, independent review nor human acceptance.
