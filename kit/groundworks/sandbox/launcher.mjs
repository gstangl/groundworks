import { escapeHtml as esc, roundOf, roundsOf, sandboxId } from './session.mjs';
import { variantHref } from './variant-picker.mjs';
const app = document.getElementById('app');
const params = new URLSearchParams(location.search);
const date = value => value ? new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : 'Date not recorded';
const detail = s => `/sandbox/?session=${encodeURIComponent(s.name)}${s.worktree ? `&worktree=${encodeURIComponent(s.worktree)}` : ''}`;
const address = (s, v) => { const base = new URL(s.base, location.origin); return new URL(variantHref(v, s.param ?? 'variante', base.href, '', [], s.variants), base.origin).href; };
const letters = variants => variants.length === 1 ? variants[0].key.toUpperCase() : `${variants[0].key.toUpperCase()}–${variants.at(-1).key.toUpperCase()}`;
const stamp = (s, r) => s.history?.find(h => h.round === r);
const thumb = (s, v) => `<span class="thumb">${s.base && s.thumbs.includes(v.key) ? `<img src="${esc(s.base)}public/variants/${v.key}.webp" alt="Preview of ${esc(v.name)}" loading="lazy">` : esc(v.key.toUpperCase())}</span>`;
const available = (s, v) => !!s.base && s.available.includes(v.key);
function tile(s, v) {
  const content = `${thumb(s, v)}<span class="tile-caption"><b>${v.key.toUpperCase()}</b><span>${esc(v.name)}</span></span>`;
  return available(s, v) ? `<a class="tile" href="${esc(address(s, v))}" title="${esc(v.description)}">${content}</a>` : `<span class="tile" title="Preview not served by this local server">${content}</span>`;
}
function card(s) {
  const rounds = roundsOf(s.variants), latest = rounds.at(-1);
  return `<article class="card"><div class="card-head"><div class="card-title"><h2><a href="${detail(s)}">${esc(s.title)}</a></h2><span class="badge">R${latest}</span></div><p>${esc(s.summary)}</p><p class="meta"><code class="sandbox-id" title="Sandbox ID: paste it to an agent">${esc(sandboxId(s.sandbox))}</code> · ${esc(s.worktreeLabel ?? "Local workspace")}${!s.base ? " · Preview address unknown" : ""}</p></div>
    <div class="card-body"><select aria-label="Round for ${esc(s.title)}" data-session="${esc(s.name)}">${[...rounds].reverse().map(r => `<option value="${r}">Round ${r} · ${letters(s.variants.filter(v => roundOf(v) === r))}${r === latest ? ' · latest' : ''}</option>`).join('')}</select>
    ${rounds.map(r => `<div data-round="${r}"${r === latest ? '' : ' hidden'}><p>${esc(s.rounds?.[r] ?? `Round ${r}`)}</p><div class="tiles">${s.variants.filter(v => roundOf(v) === r).map(v => tile(s, v)).join('')}</div></div>`).join('')}</div>
    <footer><span class="meta">${rounds.length} rounds · ${s.variants.length} variants<br><time>${esc(date(stamp(s, latest)?.createdAt))}</time></span><a href="${detail(s)}">View history</a></footer></article>`;
}
function overview(data) {
  app.innerHTML = `<header class="intro"><div><h1>Sandbox</h1><p class="lede">A place for every idea. Explore a direction, keep each attempt, and return to any round.</p></div><span class="count">${data.sessions.length} sessions · ${data.sessions.reduce((n, s) => n + s.variants.length, 0)} variants</span></header>
    ${data.errors.map(e => `<p class="warning"><b>${esc(e.name)}</b>: ${esc(e.error)}</p>`).join('')}
    ${data.sessions.length ? `<div class="grid">${data.sessions.map(card).join('')}</div>` : `<div class="empty"><h2>Your first experiment</h2><p>Ask your agent to use <code>groundworks-sandbox</code> with a title and the idea you want to explore. Or start a session from the terminal:</p><pre><code>npx groundworks sandbox new --name first-idea \
  --title "First idea" --question "What should we try?"</code></pre><p>Each new round keeps the earlier variants available here.</p></div>`}
    ${data.others.length ? `<section class="others"><h2>Earlier experiments</h2><p class="meta">These folders have no session record yet. Their dates and rounds are not inferred.</p><ul>${data.others.map(s => `<li><span>${esc(s.title || s.name)}</span>${s.available && s.base ? `<a href="${esc(s.base)}">Open</a>` : '<span class="meta">No static preview</span>'}</li>`).join('')}</ul></section>` : ''}`;
  app.querySelectorAll('select').forEach(select => select.addEventListener('change', () => select.parentElement.querySelectorAll('[data-round]').forEach(panel => { panel.hidden = panel.dataset.round !== select.value; })));
}
function session(s) {
  const rounds = roundsOf(s.variants), asked = Number(params.get('round')), selected = rounds.includes(asked) ? asked : rounds.at(-1);
  document.title = `${s.title} · Sandbox · Groundworks`;
  app.innerHTML = `<a class="back" href="/sandbox/">‹ All sessions</a><header class="intro"><div><h1>${esc(s.title)}</h1><p class="lede">${esc(s.summary)}</p><p class="meta"><code class="sandbox-id" title="Sandbox ID: paste it to an agent">${esc(sandboxId(s.sandbox))}</code> · ${esc(s.worktreeLabel ?? "Local workspace")}</p></div><span class="count">${s.variants.length} variants across ${rounds.length} rounds</span></header>
    <div class="rounds" role="tablist" aria-label="Rounds">${rounds.map(r => `<button type="button" role="tab" id="round-tab-${r}" aria-controls="round-${r}" aria-selected="${r === selected}" tabindex="${r === selected ? 0 : -1}" data-round="${r}">Round ${r}<small>${letters(s.variants.filter(v => roundOf(v) === r))}</small></button>`).join('')}</div>
    ${rounds.map(r => { const h = stamp(s, r); return `<section id="round-${r}" role="tabpanel" aria-labelledby="round-tab-${r}"${r === selected ? '' : ' hidden'}><div class="question"><h2>${esc(s.rounds?.[r] ?? `Round ${r}`)}</h2><p><time>${esc(date(h?.createdAt))}</time></p>${h?.observations ? `<p>${esc(h.observations)}</p>` : ''}${h?.decision ? `<p><b>Decision:</b> ${esc(h.decision)}</p>` : ''}</div><div class="grid">${s.variants.filter(v => roundOf(v) === r).map(v => `<article class="card variant">${thumb(s, v)}<div class="card-head"><div class="card-title"><h2>${esc(v.name)}</h2><span class="badge">${v.key.toUpperCase()}</span></div><p>${esc(v.description)}</p></div><footer><span class="meta">Round ${r} · <code class="sandbox-id">${esc(sandboxId(s.sandbox, v.key))}</code></span>${available(s, v) ? `<a href="${esc(address(s, v))}">Open variant</a>` : '<span class="meta">Preview not served here</span>'}</footer></article>`).join('')}</div></section>`; }).join('')}`;
  const choose = r => {
    app.querySelectorAll('[role=tab]').forEach(t => { const on = Number(t.dataset.round) === r; t.setAttribute('aria-selected', on); t.tabIndex = on ? 0 : -1; });
    rounds.forEach(n => { document.getElementById(`round-${n}`).hidden = n !== r; });
    const u = new URL(location.href); u.searchParams.set('round', r); history.replaceState(null, '', u);
  };
  app.querySelectorAll('[role=tab]').forEach(t => {
    t.addEventListener('click', () => choose(Number(t.dataset.round)));
    t.addEventListener('keydown', e => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
      e.preventDefault(); const i = rounds.indexOf(Number(t.dataset.round));
      const n = e.key === 'Home' ? 0 : e.key === 'End' ? rounds.length - 1 : Math.max(0, Math.min(rounds.length - 1, i + (e.key === 'ArrowRight' ? 1 : -1)));
      choose(rounds[n]); document.getElementById(`round-tab-${rounds[n]}`).focus();
    });
  });
}
try {
  // A direct link to a local session needs only this checkout, not every worktree.
  const response = await fetch(`/groundworks/sandbox/sessions.json${params.get('session') && !params.get('worktree') ? '?scope=local' : ''}`);
  if (!response.ok) throw new Error(`Session list returned ${response.status}`);
  const data = await response.json();
  const name = params.get('session'), chosen = data.sessions.find(s => s.name === name && (!params.get('worktree') ? s.local : s.worktree === params.get('worktree')));
  if (chosen) session(chosen);
  else if (name) app.innerHTML = `<a class="back" href="/sandbox/">‹ All sessions</a><div class="empty"><h1>Session unavailable</h1><p>${esc(data.errors.find(e => e.name === name)?.error ?? `No session named ${name}.`)}</p></div>`;
  else overview(data);
  app.querySelectorAll('img').forEach(img => img.addEventListener('error', () => { img.parentElement.textContent = 'No preview'; }));
} catch (error) {
  app.innerHTML = `<div class="empty"><h1>Sessions could not be loaded</h1><p>${esc(error.message)}</p><button onclick="location.reload()">Try again</button></div>`;
}
