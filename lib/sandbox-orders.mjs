// Sandbox orders at the local Groundworks Nudge bridge. The private relay and the chat card share these rules:
// only the agent that watches this exact preview host counts, and only sandbox orders are visible.
export const BRIDGE = 'http://127.0.0.1:4700';
export const INTENTS = new Map([
  ['round', 'Develop further'],
  ['final', 'Final'],
  ['reject', 'Reject'],
]);
export const sandboxPath = /^\/sandbox\/[a-z0-9_-]+\/(?:rounds\/\d+\/[a-z0-9_-]+\.html)?$/i;
export const isSubmissionId = (id) => typeof id === 'string' && /^[a-f0-9-]{36}$/.test(id);

export function nudgeBridge(bridge = BRIDGE) {
  const call = async (path, method = 'GET', body) => {
    const response = await fetch(bridge + path, {
      method,
      redirect: 'error',
      signal: AbortSignal.timeout(3500),
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!response.ok) throw Error('Nudge unavailable');
    return response.json();
  };
  async function previewConnection(host) {
    const identity = await call('/.identity?host=' + encodeURIComponent(host));
    if (identity.app !== 'groundworks-nudge' || !identity.capabilities?.submissionIdempotency) return { agent: null, emptyClaim: false };
    const agents = identity.agents ?? [];
    const agent = agents.find((a) => a?.owner && a.session && a.hosts?.includes(host)) ?? null;
    return { agent, emptyClaim: agents.some((a) => a?.session && Array.isArray(a.hosts) && a.hosts.length === 0) };
  }
  return {
    previewConnection,
    /** The agent watching `host`, or null. Throws when the bridge does not answer. */
    async agent(host) { return (await previewConnection(host)).agent; },
    /** Sandbox orders whose page lies under `experiment`, an address ending in /sandbox/<name>/. The relay serves
        only starter pages; with `anyPage` orders from a session's own pages count too. */
    async orders(experiment, { anyPage = false } = {}) {
      const { origin } = new URL(experiment);
      return (await call('/comments')).filter(
        (p) =>
          p.url?.startsWith(experiment) &&
          (anyPage || sandboxPath.test(p.url.slice(origin.length).split(/[?#]/)[0])) &&
          p.units?.every((u) => u.kind === 'sandbox-variant') &&
          p.units.length &&
          INTENTS.has(p.intent?.id),
      );
    },
    /** Creates the order; the same submissionId never creates a second one. */
    submit: ({ intent, ...order }) =>
      call('/comments', 'POST', { ...order, intent: { id: intent, label: INTENTS.get(intent) } }),
    withdraw: (id) => call('/comments/' + id, 'DELETE'),
  };
}
export const canWithdraw = (orders, id) =>
  typeof id === 'string' && orders.some((p) => p.id === id && p.status === 'open' && /^nudge_\d+$/.test(p.id));
