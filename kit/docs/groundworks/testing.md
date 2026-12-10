# Test plans, reference cases and portable evidence

## Plan and execute

`groundworks test plan --feature <id> --target <target> --write` explains the selected checks and saves a plan under `.groundworks/evidence/plans/`. Feature selection is optional; a target adds all its declared conditions. Without selectors or a target, all registered checks are selected. Manual decisions are listed but never synthesized. Planning executes no check.

`groundworks test run --plan-file <id|file>` rejects changed source, selection, commands or policy before executing. Plans bind the Git revision and working-file contents, including untracked files; a clean commit is required for current gate evidence. Keep plans under the ignored evidence directory. `test explain <id|file>` inspects freshness. `test run --target <target>` plans and runs immediately.

Commands have a default five-minute timeout. `--timeout-ms <milliseconds>` changes the limit; a harness can set a shorter `timeout_ms`. `--retries <0..10>` preserves every attempt, including failures before a pass. `--jobs <1..8>` runs only adjacent harnesses explicitly declaring `independent: true` together; other harnesses remain serial barriers. Independence is a project declaration, not automatic isolation. Timeouts terminate the command process group; Windows uses process-tree termination.

Full stdout and stderr logs, timings, signals and attempts remain under `.groundworks/evidence/`; result summaries retain tails. Target runs collect failures and then apply the shared gate policy. Advisory failure remains failed but need not block that target. Without a target, any failed executed check exits 1. A hanging required command cannot pass.

## Readable verification ladders

Prefer local verification tiers ordered by scope under one prefix (`verify:commit` to `verify:full`); keep reviews (`review:*`) separate. Owner choices name exact commands, coverage and known time/cost. Retain aliases until workflows/Harnesses migrate; exact-argv evidence does not transfer.

## Method adapters

Add an optional adapter to an existing [method binding](methods.md):

```json
"adapter": {
  "command": ["node", "tests/reference-adapter.mjs"],
  "sources": [],
  "timeout_ms": 300000
}
```

The adapter entrypoint and additional sources join the method identity. Supported interpreter commands are `node`, `python`, `python3` and `ruby`; other runtimes retain ordinary registered command checks. Node uses Groundworks' exact executable. Runtime declarations accept an exact version or `>=major`. Each adapter must match the declared runtime. Interpreter version output and adapter-reported runtime are recorded separately and must agree. This does not authenticate dependencies or scientific assumptions.

The existing `reference_expectations` source names a JSON fixture; its provenance names readable independent reasoning:

```json
{
  "schema_version": 1,
  "cases": [{
    "id": "reviewed-example",
    "input": {"area": 10},
    "expected": {"value": 100, "unit": "W"},
    "tolerance": {"absolute": 1, "relative": 0}
  }]
}
```

`GROUNDWORKS_METHOD_INPUT` names a local JSON file containing the method ID and cases with IDs and inputs, without expected outputs. The adapter writes one JSON value to stdout:

```json
{"schema_version":1,"runtime":{"name":"node","version":"22.23.3"},"cases":[{"id":"reviewed-example","value":100,"unit":"W"}]}
```

`method test <id>` executes the adapter. `method compare <id> --results <file>` compares supplied output without claiming observed execution. Missing, duplicate or unexpected cases fail. Units must match exactly. Numeric allowance is the greater of absolute tolerance and `abs(expected) × relative tolerance`; omitted tolerances mean exact equality. Reference fixtures are never rewritten to match actual output. Passing cases do not prove universal equivalence, business correctness or independence. A registered harness invoking `method test` connects this result to gates.

## Exchange and repeat

`evidence show <run|file>` inspects a record. `evidence export <run> --output <file>` bundles its complete logs and content digests. `evidence verify <file>` checks bundle integrity and present source identity. Digests are not signatures; a rewritten manifest cannot establish authenticated origin.

`evidence import <bundle>` stores a separate unauthenticated record and preserves claimed origin without promoting it to local or CI proof. It never replaces the latest run.

`evidence replay <run|file>` prepares a repeat without executing commands. Add `--execute` only to run again. Exact clean revision, source bindings and supported runtime prerequisites must match. Project services, credentials and external dependencies remain explicit environmental limitations. Replay creates a new record; it never edits the historical result.

A plan without selectors includes all registered checks. A declared target such as project-owned `overnight` selects that target's coverage even on unchanged main; keep browser suites in that target and expose on-request load tests as omitted. `coverage` names selected, omitted and non-executable checks. A large count is not complete application coverage. Scheduling and host-load locks stay with the project; report occupied locks and avoid redundant queues. Reuse source-bound local evidence only under [verification](verification.md); fresh release qualification follows existing policy.
