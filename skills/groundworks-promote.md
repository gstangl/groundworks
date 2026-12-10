---
name: groundworks-promote
description: Lead integration of a chosen prototype into the product with a durable handoff. Not for releasing.
---

Lead the prototype integration. Use `groundworks-spec` within the same task and handoff when intended behavior is missing or must change. Reuse authorized decisions and sufficient specs; promotion alone needs no new inventory or duplicate specification.

Use `groundworks-portless` to prepare or resume the implementation environment. Integrate the selected behavior, replacing production-inappropriate mocks and adding relevant checks. Use [feature work](docs/groundworks/issues.md#feature-work), [handoff](docs/groundworks/issues.md#handoff-issue) and [continuation](docs/groundworks/issues.md#cold-reader-rule) only as needed.

Carry authorized decisions from conversation and project records with their sources. Code and previews suggest behavior; they cannot authorize product commitments. Before consequential questions, follow [owner input](AGENTS.md#owner-input) and invoke the permitted structured tool. Preserve known decisions and record answers before dependent changes.

Reuse a sufficient existing spec, ticket, status or experiment record for the handoff; link the chosen prototype, decisions, checks and next action. Create a ticket only when requested or needed to coordinate remaining work. Tracker access is not a prerequisite for promotion.

Preserve essential behavior, reassess sandbox exceptions and wire appropriate checks into existing CI. Keep results and remaining work in the handoff. Independent review depends on risk; any subsequent release follows `groundworks-release` and existing gates.
