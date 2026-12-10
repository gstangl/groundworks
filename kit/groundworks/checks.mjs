// Ordinary checks. Promote only an authorized material obligation to a hard
// contract; a check's existence does not create release policy.
export default [
  {
    id: 'entry-stays-within-budget',
    requirement: 'The instruction chain a session loads stays within Codex\'s 32 KiB default; growth of AGENTS.md, CLAUDE.md and {{status-file}} past the last freeze is reported.',
    defined_in: 'docs/groundworks/verification.md#instruction-budget',
    harness: { kind: 'command', run: 'npx groundworks check' },
    cadence: 'on_change',
  },
];
