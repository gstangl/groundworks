// Readable work records and an explicitly invoked GitHub adapter. No model calls.
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, posix } from 'node:path';
import { confinedPath, resolveReference } from './references.mjs';
import { loadSpecs, parseFrontmatter } from './specs.mjs';
import { finding } from './report.mjs';

const ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const CORE = ['Why', 'Expected result', 'Done when'];
const SECTIONS = new Set([...CORE, 'Source', 'Reproduction', 'Preserve', 'References', 'Open decisions', 'Implementation notes', 'Result']);
const PLACEHOLDER = /\b(?:TODO|TBD|FIXME)\b|<describe[^>]*>|\[describe[^\]]*\]|\b(?:fill in|replace this)\b/i;
const hash = (text) => createHash('sha256').update(text).digest('hex');
const fail = (message, file) => finding('fail', 'tickets', message, { file });

function draftSections(root, type, features) {
  const investigating = type === 'investigation';
  const mapped = features.length ? loadSpecs(root).features.filter(item => features.includes(item.id) && item.spec) : [];
  return {
    Why: investigating
      ? '<Describe the observed facts, impact and open question. Label suspected causes as hypotheses.>'
      : '<Describe the problem, who it affects and a concrete use case.>',
    Source: '<Describe the basis for each expectation. Link the accepted rule or summarize the request or decision with who and when. Distinguish observations and proposals.>',
    ...(type === 'bug' ? { Reproduction: [
      '- <Describe the version, starting state and smallest safe input.>',
      '- <Describe the steps or exact command and the observed result. If unavailable, record attempts and missing conditions.>',
    ].join('\n') } : {}),
    'Expected result': investigating
      ? '<Describe what the investigation should establish and what remains for the owner to decide.>'
      : '<Describe the observable outcome, scope and behavior to preserve.>',
    'Done when': investigating
      ? '- <Describe the evidence or documented limits that would answer the question.>'
      : '- Given <describe the starting state>, when <describe the action>, then <describe the exact result in each affected interface>.',
    ...(mapped.length ? { References: mapped.map(item => `- [${item.id}](${posix.relative('docs/tickets', item.spec)})`).join('\n') } : {}),
  };
}

export function draftTicket(root, { id, title, type = 'change', features = [], language = 'en', write = false, checkId, sections } = {}) {
  if (!ID.test(id ?? '')) throw new Error('ticket id must use lowercase letters, numbers and single hyphens');
  if (typeof title !== 'string' || !title.trim() || /[\r\n]/.test(title)) throw new Error('ticket title must be one nonempty line');
  if (!['change', 'bug', 'investigation'].includes(type)) throw new Error('ticket type must be change, bug or investigation');
  if (!Array.isArray(features) || features.some((id) => !ID.test(id))) throw new Error('features must be a list of feature ids');
  if (typeof language !== 'string' || !/^[a-z]{2}(?:-[A-Za-z]{2})?$/.test(language)) throw new Error('language must be a language code such as en or de');
  const file = `docs/tickets/${id}.md`;
  const path = confinedPath(root, file);
  if (checkId !== undefined && !ID.test(checkId)) throw new Error('invalid check id');
  const header = ['---', `id: ${id}`, 'ticket_format: 2', `type: ${type}`, 'status: proposed',
    `features: ${features.join(', ')}`, `language: ${language}`, ...(checkId ? [`check_id: ${checkId}`] : []), '---'];
  const body = Object.entries(sections ?? draftSections(root, type, features)).map(([heading, text]) => `## ${heading}\n${text}`);
  const content = [header.join('\n'), `# ${title.trim()}`, ...body].join('\n\n') + '\n';
  if (existsSync(path)) throw new Error(`${file} already exists; edit it instead of overwriting it`);
  if (write) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(confinedPath(root, file), content, { flag: 'wx' });
  }
  return { schema_version: 1, file, content, written: write };
}

export function loadTicket(root, idOrPath) {
  const file = ID.test(idOrPath ?? '') ? `docs/tickets/${idOrPath}.md` : idOrPath;
  if (typeof file !== 'string' || !/^docs\/tickets\/[a-z0-9]+(?:-[a-z0-9]+)*\.md$/.test(file)) throw new Error('ticket must be an id or docs/tickets/<id>.md');
  const source = readFileSync(confinedPath(root, file, { mustExist: true }), 'utf8');
  const { metadata: data, start, errors } = parseFrontmatter(source);
  const body = source.split(/\r?\n/).slice(start).join('\n');
  const prose = markdownText(body, 'headings', data.ticket_format === '2' ? errors : undefined);
  const visible = markdownText(body, 'visible');
  const headings = [...prose.matchAll(/^## (.+)$/gm)];
  const titles = [...prose.matchAll(/^# (.*)$/gm)];
  const title = titles[0]?.[1].trim() ?? '';
  if (!title || titles.length !== 1) errors.push('ticket needs one concrete title');
  const sections = Object.fromEntries(headings.map((match, index) => [match[1].trim(), visible.slice(match.index + match[0].length, headings[index + 1]?.index ?? body.length).trim()]));
  return {
    schema_version: 1, file, id: data.id, ticket_format: data.ticket_format ?? '1', type: data.type, status: data.status,
    language: data.language ?? 'en', features: (data.features ?? '').split(',').map((x) => x.trim()).filter(Boolean),
    title, body: body.trim(), source, sections, errors,
    headings: headings.map((match) => match[1].trim()),
    criteria: (sections['Done when'] ?? '').split('\n').filter((line) => /^\s*(?:[-*+]|\d+[.)])\s+/.test(line)).map((line) => line.replace(/^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s*)?/, '').trim()),
  };
}

export function checkTicket(root, idOrPath, { publish = false, existing = false } = {}) {
  let ticket;
  try { ticket = loadTicket(root, idOrPath); }
  catch (error) { return { schema_version: 1, ticket: null, findings: [fail(error.message, idOrPath)], ok: false }; }
  const findings = [];
  const bad = (message) => findings.push(fail(message, ticket.file));
  ticket.errors.forEach(bad);
  if (!ID.test(ticket.id ?? '') || ticket.file !== `docs/tickets/${ticket.id}.md`) bad('ticket id must match its filename');
  if (!['1', '2'].includes(ticket.ticket_format)) bad('unsupported ticket_format');
  if (!['change', 'bug', 'investigation'].includes(ticket.type)) bad('type must be change, bug or investigation');
  if (!['proposed', 'active', 'done'].includes(ticket.status)) bad('status must be proposed, active or done');
  if (!/^[a-z]{2}(?:-[A-Za-z]{2})?$/.test(ticket.language)) bad('language must be a language code');
  if (/groundworks-ticket:/.test(ticket.body)) bad('the GitHub identity marker is generated; do not add one to the local ticket');
  if (new Set(ticket.headings).size !== ticket.headings.length) bad('section headings must be unique');
  // Keep old work readable and finishable. First publication always uses the current rules.
  const required = ticket.ticket_format === '2' || (publish && !existing)
    ? ['Why', 'Source', ...(ticket.type === 'bug' ? ['Reproduction'] : []), 'Expected result', 'Done when']
    : CORE;
  const present = ticket.headings.filter(heading => required.includes(heading));
  if (required.some((heading, index) => present[index] !== heading)) bad(`required sections must be ${required.join(', ')}, in that order`);
  for (const heading of ticket.headings) {
    if (!SECTIONS.has(heading)) bad(`unsupported section: ${heading}`);
    const text = ticket.sections[heading].replace(/^\s*(?:[-*+]|\d+[.)])\s*(?:\[[ xX]\])?\s*$/gm, '').trim();
    if (!text) bad(`${heading} is empty; omit optional empty sections`);
  }
  if (!ticket.criteria.length || /^-\s*$/m.test(ticket.sections['Done when'] ?? '') || ticket.criteria.some((text) => !text || /^(?:done|complete|works|tests pass)[.!]?$/i.test(text))) bad('Done when needs concrete acceptance bullets');
  if ((ticket.sections['Done when'] ?? '').split('\n').some(line => line.trim() && !/^\s*(?:[-*+]|\d+[.)])\s+\S/.test(line))) bad('Each Done when criterion must be a nonempty Markdown list item on one line');
  if (new Set(ticket.criteria).size !== ticket.criteria.length) bad('acceptance criteria must be unique');
  if (PLACEHOLDER.test(ticket.body)) findings.push(finding(publish ? 'fail' : 'warn', 'tickets', 'replace draft placeholders before publication', { file: ticket.file }));
  if (ticket.features.length) {
    const index = loadSpecs(root);
    findings.push(...index.findings.filter((item) => item.level === 'fail'));
    for (const feature of ticket.features) if (!index.features.some((item) => item.id === feature)) bad(`unknown feature: ${feature}`);
    if (!ticket.sections.References) bad('mapped features require References to their canonical specifications');
    for (const feature of index.features.filter((item) => ticket.features.includes(item.id))) {
      const refs = markdownReferences(ticket.file, ticket.sections.References ?? '');
      if (feature.spec && !refs.some((ref) => ref.split('#')[0] === feature.spec)) bad(`References must link the canonical specification for ${feature.id}: ${feature.spec}`);
    }
  }
  for (const reference of markdownReferences(ticket.file, ticket.body)) {
    try { validateReference(root, reference); } catch (error) { bad(error.message); }
  }
  return { schema_version: 1, ticket, findings, ok: !findings.some((item) => item.level === 'fail') };
}

// Transport receives an argument array and stdin; ticket text never enters a shell.
export function defaultGithubTransport({ args, input, cwd }) {
  return spawnSync('gh', args, { cwd, input, encoding: 'utf8', timeout: 60000, maxBuffer: 20 * 1024 * 1024 });
}

export async function githubTicket(root, idOrPath, { operation = 'readback', repo, transport = defaultGithubTransport, completion } = {}) {
  if (!['publish', 'update', 'readback', 'finish'].includes(operation)) throw new Error('GitHub operation must be publish, update, readback or finish');
  const checked = checkTicket(root, idOrPath, { publish: operation !== 'readback', existing: operation !== 'publish' });
  if (!checked.ok) return { schema_version: 1, operation, ok: false, findings: checked.findings };
  const ticket = checked.ticket;
  const repository = githubRepository(root, repo);
  const stateFile = `.groundworks/evidence/tickets/${ticket.id}.json`;
  const lockFile = `.groundworks/evidence/tickets/${ticket.id}.lock`;
  const statePath = confinedPath(root, stateFile);
  const lockPath = confinedPath(root, lockFile, { allowDirectory: true });
  if (existsSync(confinedPath(root, `${stateFile}.tmp`))) throw new Error('unfinished tracking write exists; reconcile its temporary file before contacting GitHub');
  const { resultText, evidenceUrls } = operation === 'finish'
    ? completionResult(root, ticket, completion, repository)
    : { resultText: '', evidenceUrls: [] };
  if (operation === 'finish' && existsSync(confinedPath(root, `${ticket.file}.tmp`))) throw new Error('unfinished local ticket write exists; reconcile it before contacting GitHub');
  const marker = `<!-- groundworks-ticket:${ticket.id} -->`;
  const revision = spawnSync('git', ['rev-parse', '--verify', 'HEAD'], { cwd: root, encoding: 'utf8' }).stdout?.trim();
  const baseBody = operation === 'readback' ? ticket.body : mapMarkdownLinks(operation === 'finish' ? withoutResult(ticket.body) : ticket.body, (label, reference) => {
    if (/^https:\/\//.test(reference)) return `[${label}](${reference})`;
    return `[${label}](${committedLink(root, repository, revision, localReference(ticket.file, reference))})`;
  });
  const body = `${baseBody}\n\n${marker}\n`;
  const wantedBody = resultText ? `${body}\n${resultText}\n` : body;
  const linkedCommits = operation === 'readback' ? [] : [...new Set([...wantedBody.matchAll(/https:\/\/github\.com\/[^/]+\/[^/]+\/blob\/([a-f0-9]{40,64})\//g)].filter(([url]) => url.startsWith(`https://github.com/${repository}/blob/`)).map(([, commit]) => commit))];
  let previous = existsSync(statePath) ? JSON.parse(readFileSync(statePath, 'utf8')) : null;
  if (previous && (previous.id !== ticket.id || previous.repo !== repository)) throw new Error('ticket tracking belongs to another id or repository; reconcile it before writing');
  mkdirSync(dirname(lockPath), { recursive: true });
  try { mkdirSync(lockPath); }
  catch (error) {
    if (error.code === 'EEXIST') throw new Error(`ticket operation already locked: ${lockFile}; inspect the running operation before removing a stale lock`);
    throw error;
  }
  const request = async (args, input) => {
    const response = await transport({ args, input, cwd: root });
    if (response.status !== 0 || response.error) throw new Error(`GitHub command failed: ${response.error?.message ?? response.stderr ?? 'unknown result'}`);
    return response.stdout ?? '';
  };
  const discover = async () => {
    const pages = JSON.parse(await request(['api', '--paginate', '--slurp', `repos/${repository}/issues?state=all&per_page=100`]));
    if (!Array.isArray(pages)) throw new Error('GitHub returned an invalid issue list');
    const matches = pages.flat().filter((issue) => !issue.pull_request && (issue.body ?? '').includes(marker));
    if (matches.length > 1) throw new Error(`multiple issues carry ${ticket.id}; reconcile duplicates before writing`);
    return matches[0] ?? null;
  };
  const readback = async (issue) => JSON.parse(await request(['api', `repos/${repository}/issues/${issue.number}`]));
  const checkSources = async () => {
    const endpoints = new Set();
    // Check structured evidence independently of how the ticket renders it.
    const sources = [markdownText(wantedBody, 'links'), ...evidenceUrls].join('\n');
    const urls = /(?<![a-z0-9:/?=&%#.-])https:\/\/github\.com\/([\w-]+\/[\w.-]+)\/(issues|pull)\/(\d+)(?![a-z0-9])/gi;
    for (const match of sources.matchAll(urls)) {
      endpoints.add(`repos/${match[1]}/${match[2].toLowerCase() === 'pull' ? 'pulls' : 'issues'}/${match[3]}`);
    }
    for (const endpoint of endpoints) {
      try { await request(['api', endpoint]); }
      catch (error) { throw new Error(`Cannot verify linked GitHub source ${endpoint}: ${error.message}`); }
    }
  };
  const saveState = (next) => {
    confinedPath(root, stateFile);
    writeFileSync(confinedPath(root, `${stateFile}.tmp`), `${JSON.stringify(next, null, 2)}\n`, { flag: 'wx' });
    renameSync(confinedPath(root, `${stateFile}.tmp`), confinedPath(root, stateFile));
    previous = next;
  };
  const remember = (issue) => saveState({
    schema_version: 1, id: ticket.id, repo: repository, number: issue.number, title: issue.title,
    body_hash: hash(issue.body ?? ''), ticket_hash: hash(ticket.source), state: issue.state,
    url: issue.html_url, recorded_at: new Date().toISOString(), ...(resultText ? { result: resultText } : {}),
  });
  const response = (issue, changed, reconciled = false) => ({ schema_version: 1, operation, ok: true, repo: repository, id: ticket.id, number: issue.number, url: issue.html_url, state: issue.state, changed, reconciled });
  try {
    // Local commits may not have been pushed. Check reachability before placing
    // immutable source URLs in an external issue; never push on the caller's behalf.
    for (const commit of linkedCommits) await request(['api', `repos/${repository}/git/commits/${commit}`]);
    let issue = await discover();
    if (previous && (!issue || (previous.number && previous.number !== issue.number))) throw new Error('previously tracked or pending issue is missing or its marker moved; reconcile before writing');
    if (operation === 'readback') {
      if (!issue) return { schema_version: 1, operation, ok: false, repo: repository, id: ticket.id, findings: [fail('no matching GitHub issue found', ticket.file)] };
      issue = await readback(issue);
      return { ...response(issue, false), issue };
    }
    if (!issue && operation !== 'publish') throw new Error('no matching GitHub issue; publish the ticket first');
    if (!issue) {
      await checkSources();
      // Persist uncertainty before the first remote mutation. A later invocation
      // must reconcile this marker even when this process dies after delivery.
      saveState({ schema_version: 1, id: ticket.id, repo: repository, pending: 'publish', title: ticket.title, body_hash: hash(body), recorded_at: new Date().toISOString() });
      let uncertain = false;
      try { await request(['issue', 'create', '--repo', repository, '--title', ticket.title, '--body-file', '-'], body); }
      catch { uncertain = true; }
      // A create timeout may follow a successful write. Never blindly repeat it.
      issue = await discover();
      if (!issue) throw new Error('GitHub creation could not be confirmed; reconcile the marker before retrying');
      issue = await readback(issue);
      if (issue.body !== body || issue.title !== ticket.title) throw new Error('created issue differs from the intended content; inspect it before writing again');
      remember(issue);
      return response(issue, true, uncertain);
    }
    // A previous edit may have succeeded while the close failed.
    if (ticket.ticket_format === '2' && (operation === 'finish' || (operation === 'update' && issue.body !== wantedBody))) await checkSources();
    issue = await readback(issue);
    if (previous?.pending === 'update') {
      if (hash(issue.body ?? '') !== previous.body_hash || issue.title !== previous.title) throw new Error('pending update has not been confirmed; inspect delivery before any further write');
      // Reconcile exactly the previously requested content, even if the local
      // ticket has changed again. This invocation never repeats an uncertain write.
      saveState({ ...previous, pending: undefined, state: issue.state, recorded_at: new Date().toISOString() });
      if (issue.body !== wantedBody || issue.title !== ticket.title) throw new Error('pending update reconciled; local content changed meanwhile, review it before a new update');
    }
    if (operation === 'publish') {
      if (issue.body !== body || issue.title !== ticket.title) throw new Error('matching issue already exists with different content; use update after reconciling edits');
      remember(issue);
      return response(issue, false);
    }
    if (issue.state === 'closed' && operation !== 'finish') throw new Error('matching issue is closed; it will not be reopened or duplicated');
    const identical = issue.body === wantedBody && issue.title === ticket.title;
    if (!identical && (!previous || previous.body_hash !== hash(issue.body ?? '') || previous.title !== issue.title)) throw new Error('GitHub content changed outside Groundworks or has no baseline; preserve and reconcile human edits before updating');
    if (!identical) {
      saveState({ ...previous, schema_version: 1, id: ticket.id, repo: repository, number: issue.number, pending: 'update', title: ticket.title, body_hash: hash(wantedBody), recorded_at: new Date().toISOString() });
      try { await request(['issue', 'edit', String(issue.number), '--repo', repository, '--title', ticket.title, '--body-file', '-'], wantedBody); }
      catch { /* Reconcile one uncertain write through its readback. */ }
      issue = await readback(issue);
      if (issue.body !== wantedBody || issue.title !== ticket.title) throw new Error('GitHub update could not be confirmed; no retry was attempted');
      remember(issue);
    }
    if (operation === 'finish' && issue.state !== 'closed') {
      try { await request(['issue', 'close', String(issue.number), '--repo', repository]); }
      catch { /* Verify state even when the close response was lost. */ }
      issue = await readback(issue);
      if (issue.state !== 'closed' || issue.body !== wantedBody || issue.title !== ticket.title) throw new Error('GitHub completion could not be confirmed; keep the local ticket open and reconcile');
    }
    remember(issue);
    const result = response(issue, !identical || operation === 'finish');
    if (operation === 'finish') {
      const path = confinedPath(root, ticket.file, { mustExist: true });
      // A concurrent editor must not lose work after a successful remote close.
      if (readFileSync(path, 'utf8') !== ticket.source) {
        result.local_status = 'unchanged';
        result.findings = [finding('warn', 'tickets', 'GitHub is closed, but the local ticket changed during delivery; reconcile its status manually', { file: ticket.file })];
      } else {
        const local = ticket.source.replace(/^(status:[ \t]*)([^\r\n]*)(\r?)$/m, '$1done$3');
        writeFileSync(confinedPath(root, `${ticket.file}.tmp`), local, { flag: 'wx' });
        renameSync(confinedPath(root, `${ticket.file}.tmp`), path);
        result.local_status = 'done';
      }
    }
    return result;
  } finally { rmSync(lockPath, { recursive: true, force: true }); }
}

export function githubRepository(root, requested) {
  const result = spawnSync('git', ['remote', '-v'], { cwd: root, encoding: 'utf8' });
  if (result.status !== 0) throw new Error('GitHub operations require a local git repository');
  const remotes = [...new Set(result.stdout.split('\n').filter(Boolean).map((line) => {
    const [, url] = line.split(/\s+/);
    const match = url?.match(/^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/);
    return match?.[1];
  }).filter(Boolean))];
  if (requested && !remotes.includes(requested)) throw new Error('requested GitHub repository must match a configured github.com git remote');
  if (!requested && remotes.length !== 1) throw new Error('select --repo matching a configured GitHub remote; repository is missing or ambiguous');
  return requested ?? remotes[0];
}

function completionResult(root, ticket, supplied, repository) {
  const completion = typeof supplied === 'string' ? JSON.parse(readFileSync(confinedPath(root, supplied, { mustExist: true }), 'utf8')) : supplied;
  if (!completion || !/^[0-9a-f]{40,64}$/.test(completion.revision ?? '') || !Array.isArray(completion.criteria)) throw new Error('completion needs a full code revision and criterion-by-criterion results');
  const revision = spawnSync('git', ['rev-parse', '--verify', `${completion.revision}^{commit}`], { cwd: root, encoding: 'utf8' });
  if (revision.status !== 0 || revision.stdout.trim() !== completion.revision) throw new Error('completion revision must identify an existing local commit');
  if (completion.criteria.length !== ticket.criteria.length) throw new Error('completion must cover every acceptance criterion exactly once');
  const completed = new Set();
  for (const entry of completion.criteria) {
    if (!ticket.criteria.includes(entry.criterion) || completed.has(entry.criterion) || entry.result !== 'pass' || !Array.isArray(entry.evidence) || !entry.evidence.length) throw new Error('completion has missing, repeated, unmet or unknown criteria');
    completed.add(entry.criterion);
    for (const ref of entry.evidence) validateReference(root, ref);
  }
  if (completion.notes && (typeof completion.notes !== 'string' || PLACEHOLDER.test(completion.notes))) throw new Error('completion notes must be concrete text');
  const evidence = (reference) => {
    if (/^https:\/\//.test(reference)) return `[${reference}](${reference})`;
    try { return `[${reference}](${committedLink(root, repository, completion.revision, reference)})`; }
    catch {
      const path = reference.split('#')[0];
      return `local file \`${reference}\` (SHA-256: \`${hash(readFileSync(confinedPath(root, path, { mustExist: true })))}\`)`;
    }
  };
  const resultText = `## Result\n\nVerified revision: \`${completion.revision}\`.\n\n${completion.criteria.map((entry) => `- ${entry.criterion} — passed. Evidence: ${entry.evidence.map(evidence).join(', ')}.`).join('\n')}${completion.notes ? `\n\n${completion.notes}` : ''}`;
  const evidenceUrls = completion.criteria.flatMap(entry => entry.evidence).filter(ref => ref.startsWith('https://'));
  return { resultText, evidenceUrls };
}

function withoutResult(body) {
  const headings = [...markdownText(body, 'headings').matchAll(/^## (.+)$/gm)];
  const result = headings.findIndex(match => match[1].trim() === 'Result');
  if (result < 0) return body;
  const next = headings[result + 1]?.index ?? body.length;
  return `${body.slice(0, headings[result].index).trim()}\n\n${body.slice(next)}`.trim();
}

function validateReference(root, reference) {
  if (typeof reference !== 'string' || !reference.trim()) throw new Error('evidence reference must be nonempty');
  if (/^https:\/\//.test(reference)) {
    const url = new URL(reference);
    if (url.username || url.password || /[\r\n]/.test(reference)) throw new Error('evidence URL must not contain credentials or newlines');
    return;
  }
  resolveReference(root, reference);
}

function localReference(file, reference) {
  if (/^[a-z]+:/i.test(reference)) return reference;
  const [path, fragment] = reference.split('#');
  const target = path ? posix.normalize(posix.join(posix.dirname(file), path)) : file;
  return `${target}${fragment === undefined ? '' : `#${fragment}`}`;
}

function markdownReferences(file, text) {
  const refs = [];
  mapMarkdownLinks(text, (_label, reference) => { refs.push(localReference(file, reference)); return ''; });
  return refs;
}

// Markdown measures indentation at four-column tab stops. Use this only to
// recognize block boundaries so the ticket itself keeps its bytes and offsets.
function blockLine(line) {
  let added = 0;
  return line.replace(/\t/g, (_, index) => {
    const width = 4 - (index + added) % 4;
    added += width - 1;
    return ' '.repeat(width);
  });
}

// Mask comments and literal examples without shifting offsets. Code can be the
// reproduction itself or part of a link label, but cannot supply a heading or URL.
function markdownText(text, mode, errors) {
  let fence = null, comment = false;
  const masked = text.split('\n').map(line => {
    const block = line.includes('\t') ? blockLine(line) : line;
    // Outdenting ends the list item and its code block. Read that line again
    // as prose or as the opener of a new, outer block.
    if (fence && block.trim() && !block.startsWith(fence.indent)) fence = null;
    if (fence) {
      const closing = block.slice(fence.indent.length).match(/^ {0,3}(`{3,}|~{3,}) *$/);
      if (closing?.[1].startsWith(fence.marker)) fence = null;
      return mode === 'visible' ? line : ' '.repeat(line.length);
    }
    // A list marker adds its width to the allowed indentation of the closer.
    const opening = !comment && block.match(/^(?:( {0,3}(?:[-*+]|\d{1,9}[.)]) {1,4})| {0,3})(`{3,}|~{3,})(.*)$/);
    if (opening && !(opening[2][0] === '`' && opening[3].includes('`'))) {
      const [, prefix = '', marker] = opening;
      fence = { indent: ' '.repeat(prefix.length), marker };
      return mode === 'visible' ? line : ' '.repeat(line.length);
    }
    const token = /(`+).*?\1|<!--/g;
    let offset = 0, output = '';
    while (offset < line.length) {
      if (comment) {
        const end = line.indexOf('-->', offset);
        comment = end < 0;
        const next = comment ? line.length : end + 3;
        output += ' '.repeat(next - offset);
        offset = next;
        continue;
      }
      token.lastIndex = offset;
      const match = token.exec(line);
      if (!match) break;
      output += line.slice(offset, match.index);
      offset = match.index;
      if (match[0] === '<!--') comment = true;
      else {
        output += mode === 'links' ? ' '.repeat(match[0].length) : match[0];
        offset = token.lastIndex;
      }
    }
    return output + line.slice(offset);
  }).join('\n');
  if (fence || comment) errors?.push(`unclosed ${fence ? 'code fence' : 'HTML comment'} would hide the ticket result`);
  return masked;
}

function mapMarkdownLinks(text, replace) {
  const links = /\[([^\]\n]*)\]\([ \t]*(<[^>\n]+>|[^)\s]+)(?:[ \t]+(?:"[^"\n]*"|'[^'\n]*'|\([^)\n]*\)))?[ \t]*\)/g;
  let output = '', offset = 0;
  for (const match of markdownText(text, 'links').matchAll(links)) {
    const label = text.slice(match.index + 1, match.index + 1 + match[1].length);
    const ref = match[2];
    output += text.slice(offset, match.index) + replace(label, ref.startsWith('<') ? ref.slice(1, -1) : ref);
    offset = match.index + match[0].length;
  }
  return output + text.slice(offset);
}

function committedLink(root, repository, revision, reference) {
  const { path, fragment } = resolveReference(root, reference);
  const committed = spawnSync('git', ['show', `${revision}:${path}`], { cwd: root, maxBuffer: 20 * 1024 * 1024 });
  if (committed.status !== 0 || !committed.stdout.equals(readFileSync(confinedPath(root, path, { mustExist: true })))) {
    throw new Error(`reference ${reference} must match the committed revision ${revision ?? 'HEAD'} before publication`);
  }
  return `https://github.com/${repository}/blob/${revision}/${path.split('/').map(encodeURIComponent).join('/')}${fragment ? `#${encodeURIComponent(fragment)}` : ''}`;
}
