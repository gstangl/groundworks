# Feedback to Groundworks

Use `groundworks-feedback` for Groundworks bugs, confusing instructions, suggestions and helpful experiences. Use `groundworks-ticket` for the application's work. Uncertain ownership is valid feedback, labelled as uncertain; neither a prior lesson nor a proven defect is required.

## A report another agent can act on

Write a concise English title and these sections; they serve the maintainer who reads the issue cold, and each is as short as its evidence allows. Preserve meaning; translate faithfully, quoting original wording only when useful and safe. Use explicit `unknown` or `not applicable` with a reason rather than inventing facts. In the conversation, present the title, a one-line summary and the destination; the body belongs in the draft the person can open, not in the chat.

1. **Intent and kind:** the attempted task; bug, friction, suggestion or helpful experience.
2. **Environment:** installed Groundworks version and source (registry, tag or local build; commit when known), agent/runtime and version, model when known, OS, Node/npm when relevant. Read the installed package, not a guessed global version. Include relevant selected skills and whether this was init, adoption or upgrade; record both upgrade versions.
3. **Reproduction:** starting conditions, numbered actions or exact commands, smallest synthetic input/configuration and relevant sanitized instruction excerpt. State frequency, what was actually rerun and its result. For instruction failures include the user's request and the agent's relevant response. No private application access should be necessary; otherwise name what prevents public reproduction.
4. **Expected and observed:** observable expectation with its source, actual behavior, exact relevant error/exit code or safe screenshot. Use package-relative paths; say whether a skill adapter differs from its source. Hypotheses and suspected package files are leads, not established causes.
5. **Impact and attempts:** observed lost time, recurrence or blocked work if known; attempted workarounds and results. Never estimate savings as measured outcomes.
6. **Repair evidence:** observable resolution criteria, smallest rerun or counterexample, and remaining unknowns. Suggestions describe desired behavior; helpful experiences identify the mechanism and evidence without inventing a defect.

Read relevant files and read-only diagnostics within scope. Obtain authority before reproduction that changes application state, accesses live data or incurs spend. Issues are public. Describe Groundworks' behavior, not the application: never name the project, its product, customers or colleagues. Do not upload whole transcripts, repositories, environment dumps, secrets, customer data, personal identifiers, private paths or private URLs. Use synthetic inputs; disclose evidence limits when sanitization removes reproducibility.

## Submit once to the right repository

The fixed destination is `gstangl/groundworks`, never the application's remote. Search open and closed issues using the symptom, command and version. Return a matching issue unchanged; a comment or reopen needs its own request.

For a bare feedback invocation, show the destination, the title and the summary, and where the sanitized draft is. Explicit submission already authorizes that report. With a GitHub connector, set the repository explicitly. With `gh`, verify `gh repo view gstangl/groundworks --json nameWithOwner`, then use `gh issue create --repo gstangl/groundworks --title ... --body-file ...` with a safely created temporary UTF-8 file. Do not interpolate report text as shell code. Labels and priority belong to maintainer triage; creation must work without label permission.

After a timeout, search for the attempted title/body and, if necessary, inspect recent issues once. Search indexing can lag: do not repeat creation while delivery remains uncertain; retain the draft and report the uncertainty. Missing authentication or repository access yields a sanitized draft and `https://github.com/gstangl/groundworks/issues/new`, never a project issue. Short sanitized drafts can use GitHub's `title` and `body` URL parameters; long reports use copy/paste. Opening a form is not submission.

## Close the loop

On request, retain the upstream URL in the existing local lesson; otherwise return it in chat. Feedback intake itself requires no local write. Lessons from application work follow the existing lessons convention; repeated incidents extend one entry.

During an authorized update, check linked feedback's decision and fix version. Offer to rerun its original case; run only with appropriate project authority. Record `framework-fixed, project-unconfirmed`, `confirmed` or `still-occurs`, with version and evidence. Issue closure alone never confirms the project. Maintainers triage reports, link fixes and release versions, and ask reporters to confirm.
