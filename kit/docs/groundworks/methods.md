# Executable methods

A method binding connects a readable definition to a project-owned calculation, algorithm, policy or reference model. Use it when reproducing an exact method matters. Ordinary product behavior does not need an executable model. Groundworks introduces no formula language, compiler or scientific runtime.

## One authority

The feature specification owns purpose, promised behavior and the choice of method. The method definition names the authoritative algorithm, applicability, units, assumptions, limitations and sources. Executable code, expressions or a pinned library implement that method. A separate reference model may instead define the expected behavior of another implementation; name that relationship in the definition and test it explicitly.

Do not copy a formula into independent sources. Derive readable tables or formula views where tooling supports it; keep the explanation and business decision human-readable. Expected cases need independent provenance: a reviewed hand calculation, published case or independently produced reference. Passing the same code's output back to itself proves nothing.

## Optional bindings

Create `groundworks/methods.json` only when useful:

```json
{
  "schema_version": 1,
  "methods": [{
    "id": "heating.source-power",
    "version": "2026-10",
    "definition": "docs/methods/source-power.md",
    "implementation": {
      "kind": "module",
      "entrypoint": "src/source-power.ts",
      "export": "sourcePower",
      "artifacts": ["src/units.ts"]
    },
    "runtime": {
      "name": "node",
      "version": "22.23.3",
      "artifacts": ["package-lock.json"]
    },
    "configuration": ["config/calculation.json"],
    "datasets": [],
    "reference_checks": ["source-power-reference"],
    "reference_expectations": [{
      "source": "tests/fixtures/source-power.json",
      "provenance": "docs/methods/source-power.md#reference-cases"
    }]
  }]
}
```

Supported kinds are `module`, `library`, `expression` and `reference-model`. They describe bindings; Groundworks does not import modules, evaluate expressions or verify an optional export name. All artifact paths are repository-local files. Definition and reference expectations may name Markdown headings. References reject missing targets and symlinks. Manifest version and method version are separate: the first identifies the binding format; the second identifies the project's method revision.

Declare consuming features with `methods: ["heating.source-power"]` in `groundworks/specs.json`. Reference-check IDs resolve to the existing check or contract register; an ordinary test needs no hard contract. `method list`, `method show <id>` and `method validate` support `--json`. Inspection never runs a calculation. Execute registered harnesses through the normal verification workflow. Optional explicit adapters support `method test <id>` and `method compare <id> --results <file>`; see [reference testing](testing.md#method-adapters) for the case protocol. Inspection remains inert.

## Change and proof

Context selects consuming features and their dependencies when a bound artifact changes. Method sources, expectations and reference checks join the selected context; content limits name omitted documents. Every declared source contributes to method identity and execution evidence. Changed sources invalidate old context and proof, even when a person forgets to increase the method version.

Bindings cover declared files, not an automatically discovered import graph. Include supporting source, lockfiles, solver settings, initial conditions, timestep and dataset provenance where relevant. A runtime declaration describes the intended toolchain; it does not attest the interpreter actually used. Harnesses must record relevant external runtimes and library versions when Node execution metadata is insufficient.

Missing reference checks or expectations remain visible gaps. Valid references do not prove independent expectations, correct physical assumptions, standards compliance or expert acceptance. Tests cover their stated cases and tolerances. Human acceptance remains a separate decision. Method metadata never creates a release blocker by itself; [declared gates](verification.md) determine consequences using actual evidence.
