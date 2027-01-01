// `groundworks sandbox mcp`: one sandbox round as a card in the chat (MCP Apps, io.modelcontextprotocol/ui).
// A dependency-free stdio server: one JSON-RPC message per line on stdin and stdout, nothing else on stdout.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { PACKAGE_DIR } from '../paths.mjs';
import { collectCheckout, collectSandbox, readable } from '../sandbox.mjs';
import { canWithdraw, isSubmissionId, nudgeBridge } from '../sandbox-orders.mjs';
import { roundOf, roundsOf, sandboxId, validateSession } from '../../kit/groundworks/sandbox/session.mjs';
import { icon } from '../../kit/groundworks/sandbox/icons.mjs';
import { previewWatchCommand } from '../../nudge/agent/preview-hosts.mjs';
import { createDraftTools, DRAFT_TEMPLATE, DRAFT_TOOLS, DRAFT_TYPE, DRAFT_URI } from '../draft-editor/server.mjs';

const HERE = join(PACKAGE_DIR, 'lib/sandbox-card');
const FONTS = join(PACKAGE_DIR, 'kit/groundworks/sandbox/fonts');
export const CARD_URI = 'ui://groundworks/sandbox-round.html';
/** What the card reads. Chats read a resource without asking the person; a tool they may confirm on every call. */
const READ_URI = 'ui://groundworks/sandbox-round/';
const CARD_TYPE = 'text/html;profile=mcp-app';
const MAX_THUMBNAIL = 400_000;
const MAX_COMMENT = 4000; // the bridge's limit for the words of one order
const MAX_CHOICE = 12; // the bridge keeps no more units in one order
const VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];

class InputError extends Error {}
/** The bridge took too long or broke off: an order may exist all the same. */
class UncertainError extends Error {}
const refuse = (message, detail) => { throw Object.assign(new InputError(message), { detail }); };

/** The whole card in one document: chats show it without network access, so fonts, icons, style and script are inside. */
export function cardHtml() {
  const font = (file, family, weight) =>
    `@font-face{font-family:'${family}';src:url('data:font/woff2;base64,${readFileSync(join(FONTS, file)).toString('base64')}') format('woff2');font-weight:${weight};font-display:swap}`;
  const icons = Object.fromEntries(['check', 'chevron-down', 'plug', 'unplug'].map((name) => [name, icon(name)]));
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Sandbox round</title><style>
${font('rn-sans.woff2', 'Groundworks Nudge Sans', '100 700')}
${font('rn-mono.woff2', 'Groundworks Nudge Mono', '400')}
${readFileSync(join(HERE, 'card.css'), 'utf8')}</style></head><body><main id="card"></main><p id="live" class="sr" role="status"></p><script>
const ICONS = ${JSON.stringify(icons)};
${readFileSync(join(HERE, 'card.js'), 'utf8')}</script></body></html>
`;
}

const isObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
/**
 * The part of a session the card shows. A project with its own sandbox kit keeps its own capture state, notes and
 * history there; those stay out of the check, everything the card shows or opens is checked as strictly as ever.
 */
export function shownSession(input) {
  if (!isObject(input) || !Array.isArray(input.variants)) return validateSession(input);
  const shown = ({ key, name, description, round, href, page, param, verdict }) => ({ key, name, description, round, href, page, param, verdict });
  const rounds = new Set(input.variants.filter(isObject).map(roundOf));
  const session = validateSession({
    schemaVersion: input.schemaVersion === 1 ? undefined : input.schemaVersion,
    id: input.id, title: input.title, param: input.param,
    variants: input.variants.map((v) => (isObject(v) ? shown(v) : v)),
    ready: isObject(input.ready) ? Object.fromEntries(Object.entries(input.ready).filter(([round]) => rounds.has(Number(round)))) : input.ready,
  });
  return { ...session, history: Array.isArray(input.history) ? input.history.filter(isObject) : [] };
}

/** The ID a session that cannot be shown records, to name the reason under that ID too. */
function recordedId(root, name) {
  try { return JSON.parse(readFileSync(readable(join(root, 'sandbox', name), 'session.json'), 'utf8'))?.id; } catch { return undefined; }
}

function readRound(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) refuse('arguments must name project, sandbox and round');
  const { project } = input;
  if (typeof project !== 'string' || !isAbsolute(project) || !existsSync(project)) refuse('project must be the absolute path of an existing checkout');
  const root = resolve(project);
  if (typeof input.sandbox !== 'string' || !/^(?:sbx:)?[a-z0-9-]+$/.test(input.sandbox)) refuse('sandbox must name the session, such as first-idea');
  if (!Number.isSafeInteger(input.round) || input.round < 1) refuse('round must be a positive integer');
  safeLink(input.link);
  // A session answers to its recorded ID; its folder name counts only when no ID matches.
  const wanted = input.sandbox.replace(/^sbx:/, ''), { sessions, errors } = collectCheckout(root, { validate: shownSession });
  const byId = sessions.filter((s) => s.sandbox === wanted), found = byId.length ? byId : sessions.filter((s) => s.name === wanted);
  const broken = found.length ? null : errors.find((e) => recordedId(root, e.name) === wanted) ?? errors.find((e) => e.name === wanted);
  if (broken) refuse(`sandbox/${broken.name}/session.json cannot be shown: ${broken.error}`);
  if (found.length !== 1) refuse(found.length ? `${sandboxId(wanted)} is ambiguous: ${found.map((s) => `sandbox/${s.name}`).join(', ')}` : `sandbox/ in ${root} holds no session ${wanted}`);
  const [session] = found, { sandbox, name } = session;
  const variants = session.variants.filter((v) => roundOf(v) === input.round);
  if (!variants.length) refuse(`${sandboxId(sandbox)} has no round ${input.round}`);
  return { root, session, sandbox, name, round: input.round, variants, link: input.link };
}

/** The page of a variant below the session's folder; the bar opens it on exactly this variant. */
const pageOf = (session, v) => v.href ?? `${v.page ?? 'index.html'}?${v.param ?? session.param ?? 'variante'}=${v.key}`;

/** The preview the round is open on: the one recorded for this checkout, else a local address the agent passed. */
function previewOf({ root, name, link }) {
  let origin = collectSandbox(root, { scope: 'local', validate: shownSession }).sessions.find((s) => s.name === name)?.preview;
  if (!origin && link) {
    const url = new URL(link);
    if (/^(?:localhost|127\.0\.0\.1|(?:[a-z0-9-]+\.)+localhost)$/.test(url.hostname) && url.pathname.startsWith(`/sandbox/${name}/`)) origin = url.origin;
  }
  // Nudge knows 127.0.0.1 as localhost.
  return origin ? { host: new URL(origin).host.replace(/^127\.0\.0\.1(?=:|$)/, 'localhost'), experiment: `${origin}/sandbox/${name}/` } : null;
}

function thumbnail({ root, name }, v, images) {
  try {
    const file = readable(join(root, 'sandbox', name), `public/variants/${v.key}.webp`);
    const { size, mtimeMs } = statSync(file);
    if (size > MAX_THUMBNAIL) return {};
    return { version: `${size}-${Math.round(mtimeMs)}`, ...(images ? { image: `data:image/webp;base64,${readFileSync(file).toString('base64')}` } : {}) };
  } catch { return {}; }
}

const inRound = (at) => {
  const ids = new Set(at.variants.map((v) => sandboxId(at.sandbox, v.key)));
  return (unit) => ids.has(unit.id);
};
/** The orders that touch this round. */
const ordersOf = async (at, preview, bridge) => (await bridge.orders(preview.experiment, { anyPage: true })).filter((o) => o.units.some(inRound(at)));
/** An order across rounds is one choice; only the browser shows all of it, so only there it is taken back. */
const revocable = (at, orders, id) => canWithdraw(orders.filter((o) => o.units.every(inRound(at))), id);
const isChoice = (o) => o.intent.id !== 'reject';

/** Whom a choice reaches right now, and the orders this round already has; null when nobody could tell. */
async function reach(at, preview, bridge) {
  if (!preview) return { connection: { plug: 'out', reason: 'no-preview' }, orders: null };
  try {
    const [{ agent, emptyClaim }, orders] = await Promise.all([bridge.previewConnection(preview.host), ordersOf(at, preview, bridge)]);
    return {
      connection: agent ? { plug: 'in', agent: String(agent.label), wake: agent.wake === 'pull' ? 'pull' : 'push' } : { plug: 'out', reason: 'no-agent' },
      orders,
      unclaimedPreview: !agent && emptyClaim ? preview.experiment : null,
    };
  } catch { return { connection: { plug: 'out', reason: 'no-bridge' }, orders: null }; }
}

async function roundState(at, bridge, { images = false } = {}) {
  const { session, sandbox, round, variants } = at, preview = previewOf(at);
  const { connection, orders: known, unclaimedPreview } = await reach(at, preview, bridge), orders = known ?? [];
  const newest = roundsOf(session.variants).at(-1), final = variants.filter((v) => v.verdict === 'final').map((v) => v.key);
  const readyAt = session.ready?.[round];
  // A finished order from before the round was reopened no longer closes it.
  // An open one counts before a finished one, and a rejection is no choice.
  const latest = orders.filter((o) => isChoice(o)).filter((o) => o.status === 'open' || !readyAt || Date.parse(o.createdAt) >= Date.parse(readyAt))
    .sort((a, b) => (a.status === 'open') - (b.status === 'open') || Date.parse(a.createdAt) - Date.parse(b.createdAt)).at(-1);
  const keyOf = (unit) => unit.id.slice(unit.id.lastIndexOf('/') + 1);
  const order = latest && {
    id: latest.id, intent: latest.intent.id, keys: latest.units.map(keyOf), createdAt: latest.createdAt, comment: typeof latest.text === 'string' ? latest.text : '',
    // The bridge's list may leave out the pick-up; then the order stays "sent" until it is finished.
    state: latest.status === 'resolved' ? 'done' : latest.pickedUpAt ? 'picked-up' : 'sent',
    open: latest.status === 'open', withdrawable: revocable(at, [latest], latest.id),
  };
  const events = [
    { at: session.history?.find((h) => h.round === round)?.createdAt, kind: 'created' },
    { at: readyAt, kind: 'ready' },
    ...orders.slice(-3).flatMap((o) => [
      { at: o.createdAt, kind: o.intent.id, keys: o.units.map(keyOf) },
      { at: o.pickedUpAt, kind: 'picked-up' },
      { at: o.resolvedAt, kind: 'done' },
    ]),
  ].filter((e) => typeof e.at === 'string' && Number.isFinite(Date.parse(e.at))).sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, 6);
  const state = {
    sandbox, title: session.title, round,
    // A session without a readiness map predates it; its rounds count as ready.
    status: newest > round ? 'superseded' : final.length ? 'decided' : session.ready && !readyAt ? 'building' : 'ready',
    newest, final, connection, order: order ?? null, ordersKnown: known !== null, openOrders: orders.filter((o) => o.status === 'open').map((o) => o.id), events,
    link: preview ? preview.experiment + pageOf(session, variants[0]) : null,
    options: variants.map((v) => ({ key: v.key, id: sandboxId(sandbox, v.key), name: v.name, description: v.description, ...thumbnail(at, v, images) })),
  };
  return { state, unclaimedPreview };
}

function safeLink(link) {
  if (link === undefined) return;
  let url;
  try { url = new URL(link); } catch { refuse('link must be a full http(s) address'); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || link.length > 2048) refuse('link must be an http(s) address without credentials');
}

function show(at, input, bridge) {
  if (input.language !== undefined && !['de', 'en'].includes(input.language)) refuse('language must be de or en');
  return roundState(at, bridge).then(({ state, unclaimedPreview }) => {
    const lines = state.options.map((o) => `${o.key.toUpperCase()} · ${o.name} (${o.id}): ${o.description}`);
    const next = {
      ready: unclaimedPreview
        ? 'If this session should receive the choice, verify that it owns the preview after restarting the watcher. Then end your turn and wait for the choice.'
        : 'The person chooses in the card, in the browser or in words. End your turn now and do not ask again.',
      building: 'This round is still being built; run `groundworks sandbox ready` once its previews are captured.',
      decided: `Already decided: ${state.final.map((k) => k.toUpperCase()).join(', ')} is final.`,
      superseded: `Round ${state.newest} is newer; show that one instead.`,
    }[state.status];
    if (unclaimedPreview) {
      lines.push(`A live Nudge watcher claims no preview. To bind this preview, restart your session's watcher with \`${previewWatchCommand(unclaimedPreview)}\` using its existing label and wake mode.`);
    }
    const words = [`${state.title} · Round ${state.round}`, ...lines, ...(input.link ?? state.link ? [`Browser: ${input.link ?? state.link}`] : []), next];
    return { text: words.join('\n'), structured: state };
  });
}

function chosen(at, keys) {
  if (!Array.isArray(keys) || !keys.length || new Set(keys).size !== keys.length) refuse('keys must name at least one variant, each once');
  if (keys.length > MAX_CHOICE) refuse(`One order holds at most ${MAX_CHOICE} variants`);
  return keys.map((key) => at.variants.find((v) => v.key === key) ?? refuse(`Round ${at.round} has no variant ${key}`));
}

/** The order each confirmed submission became. */
const confirmed = new Map();
async function send(at, input, bridge) {
  const picked = chosen(at, input.keys);
  if (!['round', 'final'].includes(input.intent)) refuse('intent must be round or final');
  if (input.intent === 'final' && picked.length !== 1) refuse('Exactly one variant can be final');
  const { comment = '' } = input;
  if (typeof comment !== 'string' || comment.length > MAX_COMMENT) refuse(`comment must be text of at most ${MAX_COMMENT} characters`);
  if (!isSubmissionId(input.submissionId) || !Number.isFinite(Date.parse(input.submissionCreatedAt))) refuse('submissionId and submissionCreatedAt are required');
  const { state: { status } } = await roundState({ ...at, link: undefined }, { previewConnection: async () => ({ agent: null }), orders: async () => [] });
  if (status !== 'ready') refuse(`Round ${at.round} is not open for a choice (${status})`);
  const preview = previewOf(at);
  // Only the agent that watches this exact preview may receive the choice; a default agent never does.
  const agent = preview && await bridge.agent(preview.host).catch(() => null);
  if (!agent) refuse('Not sent: no agent watches this preview');
  const units = picked.map((v) => ({ kind: 'sandbox-variant', id: sandboxId(at.sandbox, v.key), label: `${v.key.toUpperCase()} · ${v.name} · Round ${at.round}`.slice(0, 200) }));
  // Someone may have chosen in the browser while the person confirmed here. Only the order this very submission is
  // known to have become is no obstacle. After a lost answer that is unknown; the refused card reads the order itself.
  const open = (await ordersOf(at, preview, bridge).catch(() => refuse('Not sent: the Nudge bridge does not answer'))).filter((o) => isChoice(o) && o.status === 'open');
  if (open.some((o) => o.id !== confirmed.get(input.submissionId))) refuse('Not sent: this round already has an open order');
  const url = new URL(pageOf(at.session, picked[0]), preview.experiment);
  const result = await bridge.submit({ url: url.href, text: comment.trim(), submissionId: input.submissionId, submissionCreatedAt: input.submissionCreatedAt, units, context: [], intent: input.intent })
    .catch(() => { throw new UncertainError('The Nudge bridge did not confirm the order; it may exist. Read the state before sending again.'); });
  if (!result.id || result.withdrawn) refuse('Not sent: this order was already withdrawn', { withdrawn: true });
  confirmed.set(input.submissionId, result.id);
  return { text: `Sent to ${agent.label} as ${result.id}`, structured: { id: result.id, agent: String(agent.label) } };
}

async function withdraw(at, input, bridge) {
  const preview = previewOf(at);
  const orders = preview ? await ordersOf(at, preview, bridge).catch(() => refuse('The Nudge bridge does not answer')) : [];
  if (!revocable(at, orders, input.id)) refuse('This order cannot be taken back here');
  const result = await bridge.withdraw(input.id).catch(() => { throw new UncertainError('The Nudge bridge did not confirm the withdrawal; the order may be gone. Read the state again.'); });
  if (!result.ok) refuse('The order could not be withdrawn');
  return { text: `Withdrew ${input.id}`, structured: { id: input.id } };
}

/** One reading for the card: the round's state, or one picture, so that no answer outgrows a chat's limit. */
async function readForCard(uri, bridge) {
  const url = new URL(uri), kind = url.href.slice(READ_URI.length).split('?')[0];
  let input;
  try { input = JSON.parse(url.searchParams.get('input')); } catch { refuse('input must be JSON'); }
  const at = readRound(input);
  if (kind === 'state') return (await roundState(at, bridge)).state;
  if (kind === 'image') return thumbnail(at, chosen(at, [input.key])[0], true);
  return refuse(`Unknown resource: ${uri}`);
}

const link = { type: 'string', description: 'Address the card opens in the browser, such as a verified private link to this round. Defaults to the local preview.' };
const where = {
  sandbox: { type: 'string', description: 'The session: its ID or folder name in sandbox/, such as first-idea' },
  round: { type: 'integer', minimum: 1, description: 'The round to choose from' },
  project: { type: 'string', description: 'Absolute path of the checkout or task worktree you work in; it holds the session in sandbox/' },
};
const tool = (name, title, description, properties, required, { readOnly, card }) => ({
  name, title, description,
  inputSchema: { type: 'object', properties: { ...where, ...properties }, required: ['project', 'sandbox', 'round', ...required], additionalProperties: false },
  annotations: { title, readOnlyHint: readOnly, ...(readOnly ? {} : { destructiveHint: name === 'withdraw_sandbox_choice', idempotentHint: true }), openWorldHint: false },
  _meta: { ui: card ? { visibility: ['app'] } : { resourceUri: CARD_URI, visibility: ['model', 'app'] }, ...(card ? {} : { 'ui/resourceUri': CARD_URI }) },
});
const TOOLS = [
  [tool('show_sandbox_round', 'Show a sandbox round', 'Shows one finished sandbox round as a card in the chat, so the person can choose a variant right there. Call it once per round, after `groundworks sandbox ready`. Follow any connection guidance in its reply, then end your turn. The choice arrives as a Nudge order or as a chat message.', {
    link,
    language: { type: 'string', enum: ['de', 'en'], description: 'The language of this conversation. Defaults to the language of the chat app.' },
  }, [], { readOnly: true }), show],
  [tool('sandbox_round_state', 'Read a sandbox round', 'For the card, in chats that offer no resources: the current state of its round.', {
    link, images: { type: 'boolean', description: 'Include the captured previews' },
  }, [], { readOnly: true, card: true }), async (at, input, bridge) => ({ text: 'Current state of the round', structured: (await roundState(at, bridge, { images: input.images === true })).state })],
  [tool('send_sandbox_choice', 'Send the choice to the agent', 'For the card: sends the chosen variants as a Nudge order.', {
    link, keys: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: MAX_CHOICE }, intent: { type: 'string', enum: ['round', 'final'] },
    comment: { type: 'string', maxLength: MAX_COMMENT, description: 'What the person wants changed, in their words' },
    submissionId: { type: 'string' }, submissionCreatedAt: { type: 'string' },
  }, ['keys', 'intent', 'submissionId', 'submissionCreatedAt'], { readOnly: false, card: true }), send],
  [tool('withdraw_sandbox_choice', 'Take the choice back', 'For the card: withdraws an open Nudge order of this round.', {
    link, id: { type: 'string' },
  }, ['id'], { readOnly: false, card: true }), withdraw],
];

/** Answers one JSON-RPC message; notifications give undefined. */
export function createCardServer({ bridge = nudgeBridge(), draftDirectory } = {}) {
  const drafts = createDraftTools(draftDirectory);
  const methods = {
    initialize: ({ protocolVersion }) => ({
      protocolVersion: VERSIONS.includes(protocolVersion) ? protocolVersion : VERSIONS[0],
      capabilities: { tools: {}, resources: {} },
      serverInfo: { name: 'groundworks', title: 'Groundworks Sandbox', version: JSON.parse(readFileSync(join(PACKAGE_DIR, 'package.json'), 'utf8')).version },
    }),
    ping: () => ({}),
    'tools/list': () => ({ tools: [...TOOLS.map(([definition]) => definition), ...DRAFT_TOOLS] }),
    'tools/call': async ({ name, arguments: input }) => {
      if (drafts.has(name)) return drafts.call(name, input);
      const [, run] = TOOLS.find(([definition]) => definition.name === name) ?? [];
      if (!run) throw Object.assign(new Error(`Unknown tool: ${name}`), { code: -32602 });
      try {
        const { text, structured } = await run(readRound(input), input, bridge);
        return { content: [{ type: 'text', text }], structuredContent: structured };
      } catch (error) {
        // A refusal changed nothing for certain; any other failure leaves that open.
        const uncertain = error instanceof UncertainError, refused = error instanceof InputError;
        return { content: [{ type: 'text', text: uncertain || refused ? error.message : `Groundworks failed: ${error.message}` }], ...(uncertain || refused ? { structuredContent: uncertain ? { uncertain } : { refused, ...error.detail } } : {}), isError: true };
      }
    },
    'resources/list': () => ({ resources: [
      { uri: CARD_URI, name: 'sandbox-round', title: 'Sandbox round', mimeType: CARD_TYPE },
      { uri: DRAFT_URI, name: 'draft', title: 'Groundworks TipTap', mimeType: DRAFT_TYPE },
    ] }),
    'resources/templates/list': () => ({ resourceTemplates: [
      ...['state', 'image'].map((kind) => ({ uriTemplate: `${READ_URI}${kind}{?input}`, name: `sandbox-round-${kind}`, title: `Sandbox round: ${kind}`, mimeType: 'application/json' })),
      DRAFT_TEMPLATE,
    ] }),
    'resources/read': async ({ uri }) => {
      const draftResource = drafts.resource(uri);
      if (draftResource) return draftResource;
      if (typeof uri === 'string' && uri.startsWith(READ_URI)) {
        const read = await readForCard(uri, bridge).catch((error) => { throw Object.assign(error, { code: error instanceof InputError ? -32002 : -32603 }); });
        return { contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(read) }] };
      }
      if (uri !== CARD_URI) throw Object.assign(new Error(`Unknown resource: ${uri}`), { code: -32002 });
      return { contents: [{ uri, mimeType: CARD_TYPE, text: cardHtml(), _meta: { ui: { prefersBorder: false } } }] };
    },
  };
  const answer = async (message) => {
    const id = message?.id;
    if (message?.jsonrpc !== '2.0' || typeof message.method !== 'string') return id === undefined || message?.method === undefined && ('result' in message || 'error' in message) ? undefined : { jsonrpc: '2.0', id, error: { code: -32600, message: 'Invalid request' } };
    if (id === undefined) return;
    if (!Object.hasOwn(methods, message.method)) return { jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${message.method}` } };
    try { return { jsonrpc: '2.0', id, result: await methods[message.method](message.params ?? {}) }; }
    catch (error) { return { jsonrpc: '2.0', id, error: { code: error.code ?? -32603, message: error.message } }; }
  };
  // Protocol versions up to 2025-03-26 may send several messages as one array.
  return async (message) => {
    if (!Array.isArray(message)) return answer(message);
    if (!message.length) return { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid request' } };
    const replies = (await Promise.all(message.map(answer))).filter(Boolean);
    return replies.length ? replies : undefined;
  };
}

/** Serves until the client closes stdin. */
export async function serveCard({ input = process.stdin, output = process.stdout } = {}) {
  const answer = createCardServer(), pending = new Set();
  const write = (reply) => { if (reply) output.write(`${JSON.stringify(reply)}\n`); };
  for await (const line of createInterface({ input, crlfDelay: Infinity })) {
    if (!line.trim()) continue;
    let message;
    try { message = JSON.parse(line); } catch { write({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Invalid JSON' } }); continue; }
    const work = answer(message).then(write).finally(() => pending.delete(work));
    pending.add(work);
  }
  await Promise.all(pending);
}
