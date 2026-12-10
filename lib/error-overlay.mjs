// Self-contained browser controller, emitted as a Vite virtual module independently of the app bundle.
export function mountErrorController(config, hot, bindCopy) {
  window.__groundworksErrorController?.destroy();
  let dialog, previous, cleanupCopy, stopped = false, updateFailed = false, epoch = 0;
  const style = document.createElement('style'); style.nonce = document.querySelector('style[nonce]')?.nonce ?? ''; style.textContent = config.css; document.head.append(style);
  const close = () => {
    epoch++;
    if (!dialog) return;
    cleanupCopy?.(); dialog.close(); dialog.remove(); dialog = undefined;
    if (previous?.isConnected) previous.focus({ preventScroll: true });
  };
  const describe = error => typeof error === 'string' ? error : Object.entries(error ?? {}).filter(([, value]) => value !== null && value !== undefined && value !== '').map(([key, value]) => `${key}: ${typeof value === 'object' ? JSON.stringify(value, null, 2) : value}`).join('\n\n');
  const show = error => {
    if (stopped || !error) return;
    // A standalone error already owns this document; do not add a second terminal.
    const standalone = document.querySelector('[data-gw-error-page]');
    if (standalone) { standalone.querySelector('[data-gw-error-text]').textContent = describe(error); return; }
    if (!dialog) {
      previous = document.activeElement;
      dialog = document.createElement('dialog'); dialog.className = 'gw-error-modal'; dialog.setAttribute('aria-label', `${config.source} compiler error`);
      dialog.innerHTML = config.markup;
      document.body.append(dialog); cleanupCopy = bindCopy(dialog);
      dialog.querySelector('[data-gw-error-close]').addEventListener('click', close);
      dialog.addEventListener('cancel', event => { event.preventDefault(); close(); });
      dialog.showModal();
    }
    dialog.querySelector('[data-gw-error-text]').textContent = describe(error);
  };
  const onError = payload => { epoch++; updateFailed = true; show(payload.err ?? payload); };
  const beforeUpdate = () => { epoch++; updateFailed = false; };
  const afterUpdate = () => { if (!updateFailed) close(); };
  const readState = async () => {
    const observed = epoch;
    try { const response = await fetch(config.stateUrl, { cache: 'no-store' }); if (response.ok) { const state = await response.json(); if (!stopped && observed === epoch && state.error) { updateFailed = true; show(state.error); } } } catch { /* normal reconnect owns transport failure */ }
  };
  hot?.on('vite:error', onError);
  hot?.on('vite:beforeUpdate', beforeUpdate);
  hot?.on('vite:afterUpdate', afterUpdate);
  hot?.on('vite:ws:connect', readState);
  void readState();
  const self = { destroy() { stopped = true; close(); style.remove(); hot?.off('vite:error', onError); hot?.off('vite:beforeUpdate', beforeUpdate); hot?.off('vite:afterUpdate', afterUpdate); hot?.off('vite:ws:connect', readState); if (window.__groundworksErrorController === self) delete window.__groundworksErrorController; } };
  window.__groundworksErrorController = self;
  return self;
}
