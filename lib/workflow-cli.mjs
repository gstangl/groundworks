import { readFileSync, writeFileSync } from 'node:fs';
import { loadRegister } from './contracts.mjs';
import { prepareContext } from './context.mjs';
import { saveSelection } from './evidence.mjs';
import { confinedPath } from './references.mjs';

const failCount = result => (result.findings ?? []).filter(item => item.level === 'fail').length;
const list = value => value === undefined ? [] : Array.isArray(value) ? value : [value];
const print = (result, json, text) => console.log(json ? JSON.stringify(result, null, 2) : text);

export async function contextResult(root, flags) {
  const { contracts, error } = await loadRegister(root);
  if (error) throw new Error(error);
  return prepareContext(root, { feature: flags.feature, changedFrom: flags['changed-from'], files: flags.file, later: flags.later, effects: flags.effect, resume: flags.resume, maxBytes: flags['max-bytes'] === undefined ? undefined : Number(flags['max-bytes']), contracts });
}

function planningLines(plan) {
  if (!plan) return [];
  const lines = [`First action (${plan.effect}) · ${plan.action}`];
  if (plan.unavailable) lines.push(`Comparison unavailable. ${plan.unavailable}`);
  if (plan.shared) {
    const count = (values, noun) => `${values.length} ${noun}${values.length === 1 ? '' : 's'}`;
    for (const [label, part] of [['First', plan.first], ['Later', plan.later], ['Shared', plan.shared]]) {
      lines.push(`${label} · ${count(part.features, 'feature')}, ${count(part.check_ids, 'check')}, ${count(part.contract_ids, 'contract')}`);
    }
    lines.push('The selection covers both scopes. Shared checks do not imply reusable results.');
  }
  return lines;
}

export async function commandWorkflow(root, command, sub, id, flags) {
  const allowed = {
    context: ['json', 'feature', 'changed-from', 'file', 'later', 'effect', 'resume', 'max-bytes', 'write'],
    gate: ['json', 'write', 'evidence'],
    spec: sub === 'new' ? ['json', 'write', 'title', 'file', 'depends-on', 'contract', 'check', 'method'] : ['json'],
    ticket: sub === 'new' ? ['json', 'write', 'title', 'type', 'feature', 'language'] : ['publish', 'update', 'readback', 'finish'].includes(sub) ? ['json', 'repo', 'completion'] : ['json'],
  }[command];
  if (Object.keys(flags).some(flag => !allowed?.includes(flag))) {
    console.error(`groundworks ${command}: unsupported option; see --help`); return 2;
  }
  try {
    if (command === 'context') {
      const result = await contextResult(root, flags);
      if (flags.write && !failCount(result)) {
        const { planning, ...combined } = result;
        result.file = saveSelection(root, combined);
      }
      print(result, flags.json, [
        ...planningLines(result.planning),
        `Selection: ${result.selection_id}${result.complete ? '' : ' (incomplete)'}`,
        `Features: ${result.features.join(', ') || '(none)'}`,
        ...Object.entries(result.reasons).map(([feature, reasons]) => `  ${feature}: ${reasons.join('; ')}`),
        `Contracts: ${result.contract_ids.join(', ') || '(none)'}; ${result.check_scope}`,
        `Checks: ${result.check_ids.join(', ') || '(none)'}`,
        `Methods: ${result.methods.map(method => method.id).join(', ') || '(none)'}`,
        ...result.findings.map(item => `${item.level.toUpperCase()}: ${item.message}`),
        ...(result.file ? [`Saved ${result.file}`] : []),
        ...result.contents.map(item => `\n--- ${item.path} (${item.kind}) ---\n${item.content}`),
      ].join('\n'));
      return failCount(result) ? 1 : 0;
    }
    if (command === 'gate') {
      if (!sub) throw new Error('gate needs a declared target');
      const { evaluateGate } = await import('./gates.mjs');
      const result = await evaluateGate(root, sub, { evidence: flags.evidence, write: Boolean(flags.write) });
      print(result, flags.json, [`${sub}: ${result.verdict}`, ...result.conditions.map(item => `  ${item.state}: ${item.id}${item.disposition ? ` (${item.disposition})` : ''} — ${item.reason}`), result.meaning].join('\n'));
      return result.verdict === 'eligible' ? 0 : 1;
    }
    if (command === 'spec') {
      const { createSpec, listSpecs, showSpec, checkSpecs } = await import('./specs.mjs');
      let result;
      if (sub === 'list') result = listSpecs(root);
      else if (sub === 'show' && id) result = showSpec(root, id);
      else if (sub === 'new' && id) {
        const { contracts, error } = await loadRegister(root);
        if (error) throw new Error(error);
        for (const name of list(flags.contract)) if (!contracts.some(entry => entry.id === name && entry.register_kind !== 'check')) throw new Error(`unknown contract: ${name}`);
        for (const name of list(flags.check)) if (!contracts.some(entry => entry.id === name && entry.register_kind === 'check')) throw new Error(`unknown check: ${name}`);
        result = createSpec(root, { id, title: flags.title, ...Object.fromEntries([['files', flags.file], ['depends_on', flags['depends-on']], ['contracts', flags.contract], ['checks', flags.check], ['methods', flags.method]].filter(([, value]) => value !== undefined).map(([key, value]) => [key, list(value)])), dryRun: !flags.write });
      } else if (sub === 'validate') {
        const { contracts, error } = await loadRegister(root);
        if (error) throw new Error(error);
        result = { schema_version: 1, findings: checkSpecs(root, contracts) };
      } else { console.error('Use spec list, show <id>, new <id>, or validate'); return 2; }
      print(result, flags.json, result.content ?? result.feature?.content ?? (result.features ? result.features.map(item => `${item.id} (${item.status}): ${item.spec}`).join('\n') : result.created ? `Created ${result.spec}; review and accept the intent before binding contracts` : result.findings.map(item => `${item.level}: ${item.message}`).join('\n') || 'Specification references are valid'));
      return failCount(result) ? 1 : 0;
    }
    if (command === 'ticket') {
      const { draftTicket, loadTicket, checkTicket, githubTicket } = await import('./tickets.mjs');
      if (!id) { console.error('ticket needs an operation and a local ticket ID'); return 2; }
      let result;
      if (sub === 'new') result = draftTicket(root, { id, title: flags.title, type: flags.type, features: list(flags.feature), language: flags.language, write: Boolean(flags.write) });
      else if (sub === 'show') result = loadTicket(root, id);
      else if (sub === 'check') result = checkTicket(root, id);
      else if (['publish', 'update', 'readback', 'finish'].includes(sub)) {
        if (flags.completion && sub !== 'finish') throw new Error('--completion belongs to ticket finish');
        const completion = flags.completion ? JSON.parse(readFileSync(confinedPath(root, flags.completion, { mustExist: true }), 'utf8')) : undefined;
        result = await githubTicket(root, id, { operation: sub, repo: flags.repo, completion });
      } else { console.error('Use ticket new, show, check, publish, update, readback or finish <id>'); return 2; }
      print(result, flags.json, result.content ?? result.source ?? (result.findings?.length ? result.findings.map(item => `${item.level}: ${item.message}`).join('\n') : result.ticket?.source ?? JSON.stringify(result, null, 2)));
      return result.ok === false || failCount(result) ? 1 : 0;
    }
  } catch (error) {
    if (flags.json) console.log(JSON.stringify({ schema_version: 1, error: error.message }));
    else console.error(`groundworks ${command}: ${error.message}`);
    return 1;
  }
}

export async function commandReconcile(root, flags) {
  const { planUpdate, planMergedUpdate, applyUpdate, rollbackUpdate } = await import('./reconcile.mjs');
  if ([flags.plan, flags.apply, flags.rollback].filter(Boolean).length !== 1 || flags.channel || (flags.output && !flags.plan)) {
    console.error('Use update --plan [--output <new local file>], --apply <local plan>, or --rollback <journal ID>'); return 2;
  }
  try {
    let result, previews;
    if (flags.plan) {
      if (flags['merge-from']) ({ plan: result, previews } = planMergedUpdate(root, flags['merge-from']));
      else result = planUpdate(root);
      if (flags.output) writeFileSync(confinedPath(root, flags.output), `${JSON.stringify(result, null, 2)}\n`, { flag: 'wx' });
    } else if (flags.apply) result = applyUpdate(root, JSON.parse(readFileSync(confinedPath(root, flags.apply, { mustExist: true }), 'utf8')));
    else result = rollbackUpdate(root, flags.rollback);
    const text = flags.plan ? [
      `Plan ${result.id}`,
      ...result.files.map(item => `${item.action}: ${item.file}${item.reason ? ` — ${item.reason}` : ''}`),
      ...(previews ?? []).flatMap(({ file, text }) => ['', `Proposed merged text for ${file}`, text]),
      flags.output ? `Saved ${flags.output}` : 'Save with --output to apply this exact plan.',
    ].join('\n') : JSON.stringify(result, null, 2);
    print(previews ? { plan: result, merge_previews: previews } : result, flags.json, text);
    return result.files?.some(item => item.action === 'conflict') ? 1 : 0;
  } catch (error) {
    if (flags.json) console.log(JSON.stringify({ schema_version: 1, error: error.message }));
    else console.error(`groundworks update: ${error.message}`);
    return 1;
  }
}
