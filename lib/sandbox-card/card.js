/* The card's own script; server.mjs puts it inline behind ICONS. It talks only to the chat (MCP Apps over
   postMessage) and loads nothing itself. */
(() => {
  const PROTOCOL = '2026-01-26';
  const POLL = 10_000, SLOW = 60_000;
  const ASKED = 3_000; // an answer that took longer probably waited for a person
  const root = document.getElementById('card'), live = document.getElementById('live');
  const text = {
    en: {
      round: (r) => `Round\u00a0${r}`, loading: 'Loading the round', variants: 'Variants', direct: 'Choose directly',
      ready: 'Choice open', building: 'In progress', superseded: 'Closed', decided: 'Decided', sent: 'Sent', 'picked-up': 'Picked up', done: 'Done', unknown: 'Unknown',
      count: (n) => n === 1 ? '1 variant is ready.' : `${n} variants are ready.`,
      buildingText: 'The agent is still building the variants.', supersededText: (r) => `Round\u00a0${r} is newer. Choose there.`,
      decidedText: (names) => `Final: ${names}`, failed: 'The round could not be loaded. Open it in the browser or write the letters in the chat.',
      choose: 'Choose a variant', comment: 'What should change? (optional)', next: (l) => `Continue with\u00a0${l}`, final: 'Choose as final', sending: 'Sending …',
      sentNext: (l) => `Continue with ${l}`, sentFinal: (l) => `Final: ${l}`, undo: 'Take back', again: 'Choose again',
      notSent: 'Not sent. Your choice is still here.', unsure: 'Not confirmed. Look in the browser before you send it again.', notUndone: 'Not taken back.', unsureUndo: 'Not confirmed. It may already be taken back.', history: 'History', browser: 'Open in browser',
      steps: ['Building', 'Choice', 'Handover'], step: (i, n, s) => `Step ${i} of ${n}: ${s}`, noStep: 'Step unknown', allSteps: 'All steps done',
      events: { created: (r) => `${text.en.round(r)} started`, ready: (r) => `${text.en.round(r)} ready to choose`, round: (_, l) => `Sent: continue with ${l}`, final: (_, l) => `Sent: ${l} is final`, reject: (_, l) => `Sent: ${l} rejected`, 'picked-up': () => 'Picked up by the agent', done: () => 'Done' },
      reach: { agent: (a) => `Agent: ${a}`, pull: (a) => `Agent: ${a} · next turn`, wait: 'Checking the connection', 'no-agent': 'No agent connected: sent as a chat message', 'no-bridge': 'Without Nudge: sent as a chat message', 'no-preview': 'No preview known: sent as a chat message', lost: 'Connection lost: sent as a chat message' },
      message: (intent, l, title, r, ids) => `${intent === 'final' ? `Final: ${l}` : `Continue with ${l}`} · ${title}, round ${r} (${ids})`,
    },
    de: {
      round: (r) => `Runde\u00a0${r}`, loading: 'Runde wird geladen', variants: 'Vorschläge', direct: 'Direkt wählen',
      ready: 'Auswahl offen', building: 'In Arbeit', superseded: 'Geschlossen', decided: 'Entschieden', sent: 'Übermittelt', 'picked-up': 'Abgeholt', done: 'Erledigt', unknown: 'Unbekannt',
      count: (n) => n === 1 ? '1 Vorschlag ist bereit.' : `${n} Vorschläge sind bereit.`,
      buildingText: 'Der Agent baut die Vorschläge noch.', supersededText: (r) => `Runde\u00a0${r} ist neuer. Wähl dort.`,
      decidedText: (names) => `Final: ${names}`, failed: 'Die Runde lässt sich nicht laden. Öffne sie im Browser oder schreib die Buchstaben in den Chat.',
      choose: 'Vorschlag wählen', comment: 'Was soll sich ändern? (optional)', next: (l) => `Weiter mit\u00a0${l}`, final: 'Als final wählen', sending: 'Wird gesendet …',
      sentNext: (l) => `Weiter mit ${l}`, sentFinal: (l) => `Final: ${l}`, undo: 'Zurückziehen', again: 'Neu wählen',
      notSent: 'Nicht gesendet. Deine Auswahl ist noch da.', unsure: 'Nicht bestätigt. Sieh im Browser nach, bevor du noch einmal sendest.', notUndone: 'Nicht zurückgezogen.', unsureUndo: 'Nicht bestätigt. Vielleicht ist die Auswahl schon zurückgezogen.', history: 'Verlauf', browser: 'Im Browser öffnen',
      steps: ['Erstellung', 'Auswahl', 'Übergabe'], step: (i, n, s) => `Schritt ${i} von ${n}: ${s}`, noStep: 'Schritt unbekannt', allSteps: 'Alle Schritte fertig',
      events: { created: (r) => `${text.de.round(r)} angelegt`, ready: (r) => `${text.de.round(r)} zur Auswahl freigegeben`, round: (_, l) => `Übermittelt: weiter mit ${l}`, final: (_, l) => `Übermittelt: ${l} ist final`, reject: (_, l) => `Übermittelt: ${l} abgelehnt`, 'picked-up': () => 'Vom Agenten abgeholt', done: () => 'Erledigt' },
      reach: { agent: (a) => `Agent: ${a}`, pull: (a) => `Agent: ${a} · beim nächsten Schritt`, wait: 'Verbindung wird geprüft', 'no-agent': 'Kein Agent verbunden: geht als Chat-Nachricht', 'no-bridge': 'Ohne Nudge: geht als Chat-Nachricht', 'no-preview': 'Keine Vorschau bekannt: geht als Chat-Nachricht', lost: 'Verbindung verloren: geht als Chat-Nachricht' },
      message: (intent, l, title, r, ids) => `${intent === 'final' ? `Final: ${l}` : `Weiter mit ${l}`} · ${title}, Runde ${r} (${ids})`,
    },
  };

  // The chat, as JSON-RPC over postMessage.
  let nextId = 1;
  const waiting = new Map();
  const post = (message) => parent.postMessage({ jsonrpc: '2.0', ...message }, '*');
  const notify = (method, params = {}) => post({ method, params });
  const request = (method, params = {}, timeout = 0) => new Promise((resolve, reject) => {
    const id = nextId++;
    const timer = timeout && setTimeout(() => { waiting.delete(id); reject(new Error('timeout')); }, timeout);
    waiting.set(id, (message) => { clearTimeout(timer); waiting.delete(id); if (message.error) reject(new Error(message.error.message)); else resolve(message.result ?? {}); });
    post({ id, method, params });
  });
  // A person may take their time to confirm; only the card's own reading gets a time limit.
  const callTool = async (name, input, timeout) => {
    const result = await request('tools/call', { name, arguments: input }, timeout);
    if (result.isError || !result.structuredContent) throw Object.assign(new Error(result.content?.[0]?.text ?? 'failed'), result.structuredContent);
    return result.structuredContent;
  };

  const model = { args: null, state: null, reach: { plug: 'wait' }, failed: false, picked: [], comment: '', busy: false, note: '', noteOn: '', message: null, left: new Set(), leftAt: 0, open: false, submission: null, undoing: null };
  let host = {}, stopped = false;
  const words = () => text[model.args?.language ?? (/^de\b/i.test(host.locale ?? '') ? 'de' : 'en')] ?? text.en;
  const lang = () => words() === text.de ? 'de' : 'en';
  const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const ic = (name) => ICONS[name].replace('<svg ', '<svg aria-hidden="true" ');
  const letters = (keys) => new Intl.ListFormat(lang()).format(keys.map((key) => key.toUpperCase()));
  const where = () => { const { project, sandbox, round, link } = model.args; return { project, sandbox, round, ...(link ? { link } : {}) }; };

  /** Finished orders the person put behind them: the one they left and every one before it. An open order always counts. */
  const isLeft = (order) => !order.open && (model.left.has(order.id) || Date.parse(order.createdAt) <= model.leftAt);
  /** Whether a reading proves that an order was taken back: a newer order beside it proves nothing. */
  const isGone = (state, id) => state.ordersKnown && !state.openOrders.includes(id) && state.order?.id !== id;
  /** What was sent for this round: the order the bridge knows, or the message this card wrote. */
  const sent = () => {
    if (model.message) return { ...model.message, state: 'sent' };
    const order = model.state?.order;
    return order && !isLeft(order) ? order : null;
  };
  const phase = () => {
    if (!model.state) return model.failed ? 'failed' : 'loading';
    if (model.state.status !== 'ready') return model.state.status;
    return sent() ? 'sent' : 'ready';
  };

  function view() {
    const t = words(), s = model.state, now = phase(), order = now === 'sent' ? sent() : null;
    const options = s?.options ?? [], picked = options.filter((o) => model.picked.includes(o.key));
    const cap = (o) => `<kbd>${esc(o.key.toUpperCase())}</kbd>`;
    const image = (o) => o.image ? `<img src="${esc(o.image)}" width="320" height="200" alt="" decoding="sync" draggable="false">` : `<b class="blank">${esc(o.key.toUpperCase())}</b>`;
    const pick = (o, kind) => `type="button" data-pick="${esc(o.key)}" data-key="${kind}-${esc(o.key)}" aria-pressed="${model.picked.includes(o.key)}"`;
    const label = { loading: t.loading, failed: t.unknown, sent: t[order?.state] }[now] ?? t[now];
    const step = { building: 0, ready: 1, sent: order?.state === 'done' ? 3 : 2, decided: 3, superseded: 3 }[now];
    const at = (i) => step === undefined ? 'unknown' : i < step ? 'done' : i === step ? 'current' : 'next';
    const gauge = `<span class="gauge" role="img" aria-label="${step === undefined ? t.noStep : step > 2 ? t.allSteps : t.step(step + 1, 3, t.steps[step])}">${[0, 1, 2].map((i) => `<i data-step="${at(i)}"></i>`).join('')}</span>`;
    const header = `<header><h1><b title="${esc(s?.title ?? '')}">${esc(s?.title ?? model.args?.sandbox ?? 'Sandbox')}</b> <span>${model.args ? t.round(esc(model.args.round)) : ''}</span></h1>${gauge}<span class="status"><i></i>${label}</span></header>`;

    const choice = now !== 'ready' ? '' : `<div class="choice" data-count="${options.length}">
      <ul class="strip" aria-label="${t.variants}">${options.map((o) => `<li><button class="tile" ${pick(o, 'pick')} title="${esc(o.description)}">
        <span class="frame">${image(o)}</span><span class="caption">${cap(o)}<span class="name">${esc(o.name)}</span>${ic('check')}</span></button></li>`).join('')}</ul>
      <div class="comment"><textarea data-comment data-key="comment" rows="1" maxlength="4000" aria-label="${t.comment}" placeholder="${t.comment}" ${model.busy ? 'readonly' : ''}></textarea></div>
      <div class="actions"><div class="index" role="group" aria-label="${t.direct}">${options.map((o) => `<button ${pick(o, 'index')} tabindex="-1" aria-label="${esc(o.key.toUpperCase())}, ${esc(o.name)}" title="${esc(o.name)}">${cap(o)}</button>`).join('')}</div>
        <p class="detail">${t.count(options.length)}</p>
        <button type="button" class="final" data-send="final" data-key="final" ${picked.length === 1 ? '' : 'disabled'} ${model.busy ? 'aria-disabled="true"' : ''}>${t.final}</button>
        <button type="button" class="send" data-send="round" data-key="send" ${picked.length ? '' : 'disabled'} ${model.busy ? 'aria-disabled="true"' : ''}>${model.busy ? t.sending : picked.length ? t.next(letters(picked.map((o) => o.key))) : t.choose}</button>
      </div></div>`;

    let line = '';
    if (now === 'sent' || now === 'decided') {
      const keys = order?.keys ?? s.final, shown = options.filter((o) => keys.includes(o.key));
      const names = shown.map((o) => o.name).join(', ');
      const head = now === 'decided' || order.intent === 'final' ? t.sentFinal(letters(keys)) : t.sentNext(letters(keys));
      const back = now === 'decided' || order.open && !order.withdrawable ? '' : `<button type="button" class="undo" data-${order.withdrawable ? 'undo' : 'again'} data-key="back" ${model.busy ? 'aria-disabled="true"' : ''}>${order.withdrawable ? t.undo : t.again}</button>`;
      line = `<div class="sent" data-count="${shown.length}"><span class="thumbs">${shown.slice(0, 3).map((o) => `<span class="frame">${image(o)}</span>`).join('')}</span><p><strong>${esc(head)}</strong><span title="${esc(names)}">${esc(names)}</span>${order?.comment ? `<q title="${esc(order.comment)}">${esc(order.comment)}</q>` : ''}</p>${back}</div>`;
    }
    const detail = { building: t.buildingText, superseded: t.supersededText(s?.newest), failed: t.failed }[now];
    const { plug, agent, wake, reason } = model.reach;
    const reachText = plug === 'in' ? (wake === 'pull' ? t.reach.pull : t.reach.agent)(agent) : plug === 'wait' ? t.reach.wait : t.reach[reason];
    const clock = (iso) => {
      const date = new Date(iso), zone = host.timeZone ? { timeZone: host.timeZone } : {}, day = { day: '2-digit', month: '2-digit', ...zone };
      return date.toLocaleDateString(lang(), day) === new Date().toLocaleDateString(lang(), day)
        ? date.toLocaleTimeString(lang() === 'de' ? 'de' : 'en-GB', { hour: '2-digit', minute: '2-digit', ...zone })
        : date.toLocaleDateString(lang() === 'de' ? 'de' : 'en-GB', day);
    };
    const events = s?.events ?? [], link = model.args?.link ?? s?.link;
    return `<article class="panel" tabindex="-1" data-phase="${now}" data-state="${order?.state ?? ''}" aria-label="${esc(s?.title ?? 'Sandbox')}">
      ${header}${choice}${line}${detail ? `<p class="detail">${detail}</p>` : ''}${model.note ? `<p class="note">${model.note}</p>` : ''}
      <footer>
        ${events.length ? `<button type="button" class="fold" data-fold data-key="fold" aria-expanded="${model.open}" aria-controls="log">${t.history}${ic('chevron-down')}</button>` : ''}
        <span class="reach" data-plug="${plug}" title="${esc(reachText)}">${ic(plug === 'in' ? 'plug' : 'unplug')}<span>${esc(reachText)}</span></span>
        ${link ? `<a href="${esc(link)}" data-link data-key="link" rel="noreferrer">${t.browser}</a>` : ''}
        ${events.length ? `<ol class="log" id="log" ${model.open ? '' : 'hidden'}>${events.map((e) => `<li><time datetime="${esc(e.at)}">${esc(clock(e.at))}</time><span>${esc(t.events[e.kind]?.(model.args.round, letters(e.keys ?? [])) ?? '')}</span></li>`).join('')}</ol>` : ''}
      </footer>
    </article>`;
  }

  let painted = '', said = '', composing = false;
  const field = () => root.querySelector('[data-comment]');
  function render(focus) {
    // A word being composed would break off; the card catches up right after it.
    if (composing && field()) return;
    const html = view();
    document.documentElement.lang = lang();
    document.documentElement.style.colorScheme = host.theme === 'dark' ? 'dark' : 'light';
    if (html !== painted) {
      const strip = root.querySelector('.strip')?.scrollLeft ?? 0;
      const key = root.contains(document.activeElement) ? document.activeElement.dataset.key : '';
      const { selectionStart, selectionEnd } = field() ?? {};
      root.innerHTML = painted = html;
      root.querySelector('.strip')?.scrollTo({ left: strip, behavior: 'instant' });
      if (field()) { field().value = model.comment; if (selectionStart !== undefined) field().setSelectionRange(selectionStart, selectionEnd); }
      // What had the focus may be gone, for instance after a choice in the browser; stay in the card then.
      if (key && !focus) (root.querySelector(`[data-key="${CSS.escape(key)}"]:not(:disabled)`) ?? root.querySelector('[data-key="back"]') ?? root.querySelector('.panel')).focus({ preventScroll: true });
    }
    // The words are no part of the markup, so typing repaints nothing; a sent or restored text still has to show.
    if (field() && field().value !== model.comment) field().value = model.comment;
    // Never take the keyboard from the chat: the person may be writing there by now.
    if (focus && document.hasFocus()) root.querySelector(focus)?.focus({ preventScroll: true });
    const status = [root.querySelector('.status').textContent, root.querySelector('.sent strong')?.textContent, model.note].filter(Boolean).join('. ');
    if (status !== said) live.textContent = said = status;
  }
  // Moves only the strip: a card must never scroll the chat around it.
  const reveal = (tile) => {
    const strip = tile?.closest('.strip');
    if (!strip) return;
    const a = strip.getBoundingClientRect(), b = tile.getBoundingClientRect(), edge = 9;
    if (b.left < a.left + edge) strip.scrollLeft -= a.left + edge - b.left;
    else if (b.right > a.right - edge) strip.scrollLeft += b.right - a.right + edge;
  };

  // Reading the round.
  let reading = null, timer = 0, failures = 0, inView = true;
  // Resources are read without a question to the person. A chat without them has only the tool, and it may ask about
  // every call: the first sign of that, a refusal or a slow answer, ends the card's own reading for good.
  let resources = false, unasked = true;
  const readResource = async (kind, more) => {
    const { contents } = await request('resources/read', { uri: `ui://groundworks/sandbox-round/${kind}?input=${encodeURIComponent(JSON.stringify({ ...where(), ...more }))}` }, 20_000);
    return JSON.parse(contents[0].text);
  };
  const versions = (options) => JSON.stringify(options.map((o) => [o.key, o.version]));
  async function readByTool(images) {
    const next = await callTool('sandbox_round_state', { ...where(), images }, 20_000);
    return !images && versions(next.options) !== versions(model.state?.options ?? []) ? callTool('sandbox_round_state', { ...where(), images: true }, 20_000) : next;
  }
  async function read() {
    const known = new Map((model.state?.options ?? []).map((o) => [o.key, o]));
    const next = resources ? await readResource('state') : await readByTool(!model.state?.options.some((o) => o.image));
    if (resources) {
      const missing = next.options.filter((o) => o.version && !(known.get(o.key)?.image && known.get(o.key).version === o.version));
      // A few at a time, chats limit what is in flight. A picture that fails is asked for again with the next reading.
      for (let i = 0; i < missing.length; i += 4) await Promise.all(missing.slice(i, i + 4).map(async (o) => { o.image = await readResource('image', { key: o.key }).then((r) => r.image, () => undefined); }));
    }
    next.options = next.options.map((o) => ({ ...o, image: o.image ?? known.get(o.key)?.image }));
    return next;
  }
  // A reading that began before a send or withdrawal ended knows less than the card; it is thrown away.
  const refreshNow = (needed) => { reading = null; return refresh(needed); };
  /** `needed`: the person's own click left something open that only a reading can settle. */
  function refresh(needed = false) {
    if (!model.args || stopped) return Promise.resolve();
    if (reading) return reading;
    if (!unasked && !needed) return Promise.resolve();
    const begun = Date.now(), slow = () => { if (!resources && Date.now() - begun > ASKED) unasked = false; };
    const mine = reading = read().then((next) => {
      slow();
      if (reading !== mine) return;
      failures = 0; model.failed = false; model.reach = next.connection;
      // Without an answer from the bridge, the order last seen still stands.
      if (!next.ordersKnown) next.order = model.state?.order ?? null;
      model.state = next;
      if (model.message && next.order && Date.parse(next.order.createdAt) > model.message.at) model.message = null;
      model.picked = model.picked.filter((key) => next.options.some((o) => o.key === key));
      if (next.status !== 'ready') model.message = null;
      if (next.order && !isLeft(next.order)) model.submission = null;
      // A withdrawal without an answer: this reading may show how it ended.
      if (model.undoing && next.ordersKnown) {
        const { id } = model.undoing;
        if (isGone(next, id)) chooseAgain(model.undoing);
        else if (!next.openOrders.includes(id)) { model.undoing = null; model.note = ''; }
        else if (model.note) say(words().notUndone);
      }
      // A note stands only as long as the view it was written for.
      if (model.note && phase() !== model.noteOn) model.note = '';
    }, () => { if (!resources) unasked = false; if (reading !== mine) return; failures += 1; model.failed = true; model.reach = { plug: 'out', reason: 'lost' }; }).finally(() => { if (reading !== mine) return; reading = null; if (!model.busy) render(); schedule(); });
    return mine;
  }
  const isClosed = () => ['superseded', 'decided'].includes(phase());
  function schedule() {
    clearTimeout(timer);
    const now = phase();
    // A closed round does not come back; its card in an old message stays quiet.
    if (stopped || !unasked || isClosed() || !inView || document.hidden) return;
    const pause = now === 'sent' && sent().state === 'done' ? SLOW : Math.min(POLL * 2 ** failures, SLOW);
    timer = setTimeout(refresh, pause);
  }
  const wake = () => { if (inView && (resources || !isClosed()) && !document.hidden && model.args && !reading && !model.busy) refresh(); else schedule(); };
  document.addEventListener('visibilitychange', wake);
  new IntersectionObserver(([entry]) => { const was = inView; inView = entry.isIntersecting; if (inView !== was) wake(); }).observe(root);

  const say = (note) => { model.note = note; model.noteOn = phase(); };
  /** Whether the last reading knew the round's orders. */
  const certain = () => !model.failed && model.state.ordersKnown;
  async function send(intent) {
    const keys = model.state.options.map((o) => o.key).filter((key) => model.picked.includes(key));
    const byOrder = model.reach.plug === 'in', comment = model.comment.trim();
    model.busy = true; model.note = ''; render();
    try {
      // The browser may have been quicker. The way named on the card stays: the person confirms exactly one.
      if (byOrder) {
        const { agent } = model.reach;
        await refresh();
        if (sent() || model.state.status !== 'ready') return;
        if (model.reach.agent !== agent) throw new Error('another recipient');
        const same = JSON.stringify([intent, keys, comment]);
        if (model.submission?.same !== same) model.submission = { same, submissionId: crypto.randomUUID?.() ?? uuid(), submissionCreatedAt: new Date().toISOString() };
        const attempt = model.submission, { submissionId, submissionCreatedAt } = attempt;
        const { id } = await callTool('send_sandbox_choice', { ...where(), keys, intent, ...(comment ? { comment } : {}), submissionId, submissionCreatedAt }).catch((error) => {
          // Only the server's own refusal proves that this attempt left no order.
          if (!error.refused) attempt.doubt = true;
          if (error.withdrawn) model.submission = null;
          throw error;
        });
        model.submission = null; model.picked = []; model.comment = '';
        model.state.order = { id, intent, keys, comment, createdAt: submissionCreatedAt, state: 'sent', open: true, withdrawable: true };
      } else {
        const ids = model.state.options.filter((o) => keys.includes(o.key)).map((o) => o.id).join(', ');
        const result = await request('ui/message', { role: 'user', content: [{ type: 'text', text: words().message(intent, letters(keys), model.state.title, model.args.round, ids) + (comment ? `\n\n${comment}` : '') }] });
        if (result.isError) throw new Error('declined');
        model.message = { intent, keys, comment, at: Date.now() }; model.picked = []; model.comment = '';
      }
    } catch {
      // An order may exist although the answer was lost, so look before saying anything.
      if (byOrder) await refreshNow(true);
      if (certain() && model.submission) model.submission.doubt = false;
      if (phase() === 'ready') say(byOrder && model.submission?.doubt ? words().unsure : words().notSent);
    } finally {
      model.busy = false;
      render(sent() ? '[data-key="back"]' : '');
      refreshNow();
    }
  }
  // A sandboxed frame without a secure origin has no randomUUID.
  function uuid() {
    const b = crypto.getRandomValues(new Uint8Array(16));
    b[6] = b[6] & 15 | 64; b[8] = b[8] & 63 | 128;
    return [...b].map((n, i) => ([4, 6, 8, 10].includes(i) ? '-' : '') + n.toString(16).padStart(2, '0')).join('');
  }
  async function takeBack() {
    const order = sent(), { id } = order;
    model.busy = true; model.note = ''; render();
    try {
      await callTool('withdraw_sandbox_choice', { ...where(), id });
      chooseAgain(order);
    } catch (error) {
      // The withdrawal may have worked although its answer was lost.
      await refreshNow(true);
      if (!model.failed && isGone(model.state, id)) chooseAgain(order);
      else {
        if (!error.refused) model.undoing = order;
        say(model.undoing && !certain() ? words().unsureUndo : words().notUndone);
      }
    }
    finally { model.busy = false; render(sent() ? '' : '[data-pick]'); refreshNow(); }
  }
  function chooseAgain({ id, keys, createdAt, comment, open }) {
    if (id) { if (model.state.order?.id === id && model.state.order.open) model.state.order = null; model.left.add(id); model.leftAt = Math.max(model.leftAt, Date.parse(createdAt)); } else model.message = null;
    model.picked = keys.filter((key) => model.state.options.some((o) => o.key === key));
    // What a finished order asked for is done; words of one taken back are still wanted.
    if (comment && open !== false) model.comment = comment;
    model.submission = model.undoing = null;
    model.note = '';
  }
  function toggle(key, focus) {
    model.picked = model.picked.includes(key) ? model.picked.filter((k) => k !== key) : [...model.picked, key].slice(-12); // one order holds twelve
    model.note = '';
    render(focus);
  }
  const tileOf = (key) => root.querySelector(`[data-key="pick-${CSS.escape(key)}"]`);

  root.addEventListener('click', (event) => {
    const link = event.target.closest('a[data-link]');
    if (link) { event.preventDefault(); request('ui/open-link', { url: link.href }).catch(() => {}); return; }
    const button = event.target.closest('button');
    if (!button) return;
    const { pick, send: intent, key } = button.dataset;
    if ('fold' in button.dataset) { model.open = !model.open; return render(); }
    if (model.busy) return;
    if (pick) { toggle(pick); if (key.startsWith('index-')) reveal(tileOf(pick)); return; }
    // The second half of a double click must not hit the button that just appeared.
    if (event.detail > 1) return;
    if (intent) send(intent);
    else if ('undo' in button.dataset) takeBack();
    else if ('again' in button.dataset) { chooseAgain(sent()); render('[data-pick]'); schedule(); }
  });
  root.addEventListener('input', (event) => { if (event.target === field()) model.comment = event.target.value; });
  root.addEventListener('compositionstart', () => { composing = true; });
  root.addEventListener('compositionend', () => { composing = false; render(); });
  root.addEventListener('keydown', (event) => {
    // In the comment, letters are words and choose nothing.
    if (event.target === field()) return;
    // A held Enter must not run on through sending and taking back.
    if (event.repeat && event.key === 'Enter' && event.target.closest('button')) return event.preventDefault();
    if (event.repeat || event.metaKey || event.ctrlKey || event.altKey || model.busy || phase() !== 'ready' || event.key.length !== 1) return;
    const key = event.key.toLowerCase(), tile = tileOf(key);
    if (!tile) return;
    event.preventDefault();
    toggle(key, `[data-key="pick-${CSS.escape(key)}"]`);
    reveal(tileOf(key));
  });
  root.addEventListener('focusin', (event) => { if (event.target.matches('.tile:focus-visible')) reveal(event.target); });

  addEventListener('message', (event) => {
    if (event.source !== parent || event.data?.jsonrpc !== '2.0') return;
    const { id, method, params = {} } = event.data;
    if (!method) return waiting.get(id)?.(event.data);
    if (method === 'ui/notifications/tool-input') { model.args = params.arguments ?? {}; render(); refresh(); }
    // Without its own reading the card still offers what the tool answered.
    else if (method === 'ui/notifications/tool-result') { if (!model.state && params.structuredContent?.options) { model.state = params.structuredContent; model.args ??= { sandbox: model.state.sandbox, round: model.state.round }; model.reach = model.failed ? model.reach : params.structuredContent.connection; render(); } else if (params.isError && !model.state) { model.failed = true; render(); } }
    else if (method === 'ui/notifications/host-context-changed') { Object.assign(host, params); render(); }
    else if (method === 'ui/resource-teardown') { stopped = true; clearTimeout(timer); post({ id, result: {} }); }
    else if (id !== undefined) post(method === 'ping' ? { id, result: {} } : { id, error: { code: -32601, message: 'Method not found' } });
  });
  let height = 0;
  new ResizeObserver(() => { const now = Math.ceil(root.getBoundingClientRect().height); if (now !== height) notify('ui/notifications/size-changed', { height: height = now }); }).observe(root);
  render();
  request('ui/initialize', { protocolVersion: PROTOCOL, appInfo: { name: 'groundworks-sandbox-round', version: '1' }, appCapabilities: {} })
    .then((result) => { host = { ...result.hostContext }; resources = Boolean(result.hostCapabilities?.serverResources); render(); notify('ui/notifications/initialized'); }, () => { model.failed = true; render(); });
})();
