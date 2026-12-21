// The caller supplies only a registered preview and the Serve-authenticated user.
const actions = new Map([
  ['round', 'Develop further'],
  ['final', 'Final'],
  ['reject', 'Reject'],
]);
const sandboxPath = /^\/sandbox\/[a-z0-9_-]+\/(?:rounds\/\d+\/[a-z0-9_-]+\.html)?$/i;
export async function nudge(req, res, login, target, bridge = 'http://127.0.0.1:4700') {
  res.setHeader('cache-control', 'no-store');
  const deny = (code) => res.writeHead(code).end();
  if (
    !login ||
    req.headers['tailscale-user-login'] !== login ||
    req.headers.origin !== 'https://' + req.headers.host
  )
    return deny(403);
  if (req.method !== 'POST' || req.headers['content-type'] !== 'application/json') return deny(403);
  let data = '',
    input;
  req.setEncoding('utf8');
  for await (const chunk of req) {
    data += chunk;
    if (data.length > 24000) return deny(413);
  }
  try {
    input = JSON.parse(data);
  } catch {
    return deny(400);
  }
  if (!sandboxPath.test(input?.path) || typeof input.path !== 'string') return deny(400);
  const host = target.hostname + ':' + target.port;
  const page = 'https://' + host + input.path;
  const experiment = 'https://' + host + '/sandbox/' + input.path.split('/')[2] + '/';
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
  const reply = (result) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(result));
  const identity = await call('/.identity?host=' + encodeURIComponent(host));
  const agent = identity.agents?.find((a) => a.owner && a.hosts?.includes(host));
  if (identity.app !== 'groundworks-nudge' || !identity.capabilities?.submissionIdempotency || !agent?.session)
    return deny(409);
  const route = { agent: agent.label, wake: agent.wake };
  if (input.action === 'send') {
    const { intent, text, units, context, submissionId, submissionCreatedAt } = input;
    const unit = (u) =>
      u?.kind === 'sandbox-variant' &&
      /^sbx:[\w.-]+\/[\w.-]+$/.test(u.id) &&
      typeof u.id === 'string' &&
      u.id.length <= 200 &&
      typeof u.label === 'string' &&
      u.label.length <= 200;
    if (
      !actions.has(intent) ||
      typeof text !== 'string' ||
      text.length > 4000 ||
      !Array.isArray(units) ||
      !units.length ||
      units.length > 12 ||
      !units.every(unit) ||
      typeof submissionId !== 'string' ||
      !/^[a-f0-9-]{36}$/.test(submissionId) ||
      typeof submissionCreatedAt !== 'string'
    )
      return deny(400);
    const clean = ({ kind, id, label }) => ({ kind, id, label });
    const url = new URL(page);
    for (const key of ['variante', 'gegen'])
      if (/^[\w.-]{1,60}$/.test(input[key] || '')) url.searchParams.set(key, input[key]);
    const result = await call('/comments', 'POST', {
      url: url.href,
      text,
      submissionId,
      submissionCreatedAt,
      units: units.map(clean),
      context: unit(context) ? [clean(context)] : [],
      intent: { id: intent, label: actions.get(intent) },
    });
    if (!result.id || result.withdrawn) return deny(409);
    return reply({ ...route, id: result.id, state: 'sent' });
  }
  if (!['withdraw', 'status'].includes(input.action)) return deny(400);
  const pins = (await call('/comments')).filter(
    (p) =>
      p.url?.startsWith(experiment) &&
      sandboxPath.test(p.url.slice(('https://' + host).length).split(/[?#]/)[0]) &&
      p.units?.every((u) => u.kind === 'sandbox-variant') &&
      p.units.length &&
      actions.has(p.intent?.id),
  );
  if (input.action === 'withdraw') {
    if (
      typeof input.id !== 'string' ||
      !pins.some((p) => p.id === input.id && p.status === 'open' && /^nudge_\d+$/.test(p.id))
    )
      return deny(409);
    const { ok, notified, agent } = await call('/comments/' + input.id, 'DELETE');
    return reply({ ok, notified, agent });
  }
  return reply({
    ...route,
    ready: true,
    bridge: true,
    source: 'ready',
    nudges: pins.slice(-20).map((p) => ({
      id: p.id,
      label: p.label,
      units: p.units,
      intent: p.intent,
      text: p.text,
      createdAt: p.createdAt,
      agent: p.owner,
      amendments: p.amendments?.length || 0,
      state:
        p.status === 'resolved'
          ? 'done'
          : p.owner !== agent.label
            ? 'waiting'
            : agent.wake === 'push'
              ? 'working'
              : 'received',
    })),
  });
}

export function sandboxClient() {
  if (window !== top || !/^\/sandbox\/[a-z0-9_-]+\/(?:rounds\/\d+\/[a-z0-9_-]+\.html)?$/i.test(location.pathname))
    return;
  if (window.__groundworksSandboxRelay) return;
  window.__groundworksSandboxRelay = true;
  const root = document.documentElement;
  const ready = 'data-nudge-send-ready';
  const emit = (node, name, payload) =>
    node.dispatchEvent(
      new CustomEvent('groundworks-nudge:' + name, { bubbles: true, detail: JSON.stringify(payload) }),
    );
  async function request(action, fields = {}) {
    const response = await fetch(location.origin + '/_sandbox-nudge', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      credentials: 'omit',
      redirect: 'error',
      signal: AbortSignal.timeout(9000),
      body: JSON.stringify({ action, path: location.pathname, ...fields }),
    });
    if (!response.ok) throw Error('Sandbox bridge unavailable');
    return response.json();
  }
  let busy = false,
    polling = false,
    active = false,
    last;
  async function refresh() {
    if (polling || busy || document.hidden || (!active && root.hasAttribute(ready))) return;
    polling = true;
    try {
      last = await request('status');
      active = true;
      root.setAttribute(ready, '');
      emit(document, 'status', last);
    } catch {
      if (active) root.removeAttribute(ready);
      active = false;
      last = null;
    } finally {
      polling = false;
    }
  }
  document.addEventListener('groundworks-nudge:status-request', () => {
    if (last) emit(document, 'status', last);
    else refresh();
  });
  document.addEventListener('visibilitychange', refresh);
  const unit = (el) =>
    el && { kind: el.dataset.nudgeUnit, id: el.dataset.nudgeUnitId, label: el.dataset.nudgeUnitLabel };
  window.addEventListener(
    'click',
    async (event) => {
      const button = event.target.closest?.('[data-nudge-send],[data-nudge-withdraw]');
      if (!active || !root.hasAttribute(ready) || !event.isTrusted || !button || button.disabled || busy) return;
      busy = true;
      const id = button.dataset.nudgeWithdraw;
      try {
        if (id) {
          const result = await request('withdraw', { id });
          emit(document, 'withdrawn', { id, ...result });
        } else {
          const query = new URLSearchParams(location.search);
          const fields = {
            intent: button.dataset.nudgeSend,
            variante: query.get('variante'),
            gegen: query.get('gegen'),
            units: Array.from(
              button.closest('[data-nudge-scope]').querySelectorAll('[data-nudge-unit-selected]'),
              unit,
            ),
            context: unit(document.querySelector('[data-nudge-unit-current]')),
            text: button.closest('[data-nudge-scope]').querySelector('[data-nudge-text]').value.trim(),
            submissionId: crypto.randomUUID(),
            submissionCreatedAt: new Date().toISOString(),
          };
          emit(button, 'sent', { state: 'sending' });
          const result = await request('send', fields).catch(() => request('send', fields));
          emit(button, 'sent', { ...result, recipient: result.agent, agent: true });
        }
      } catch {
        if (id) emit(document, 'withdrawn', { id, ok: false });
        else emit(button, 'sent', { state: 'failed', reason: 'bridge' });
      } finally {
        busy = false;
        refresh();
      }
    },
    true,
  );
  setInterval(refresh, 5000);
  refresh();
}
