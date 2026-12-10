// Host adapters provide actual browser inventory and navigation. No shell opener.
export function selectTaskTab(app, tabs) {
  const url = new URL(app.preview.url);
  const suitable = tab => {
    try { return new URL(tab.url).origin === url.origin && (!app.browser?.browser || tab.browser === app.browser.browser); } catch { return false; }
  };
  return tabs.find(tab => suitable(tab) && app.browser?.tab === String(tab.id)) ?? tabs.find(suitable) ?? null;
}
export async function handoffTaskBrowser(app, host) {
  if (!app.preview?.url || app.preview.state !== 'verified') throw new Error('Verify the owned preview before browser handoff.');
  if (!host?.listBrowsers || !host.listTabs || !host.openTab || !host.observeTab) return { state: 'unavailable', url: app.preview.url, reason: 'No browser host adapter is available.' };
  const browser = host.browser ?? app.browser?.browser;
  const connection = (await host.listBrowsers()).find(item => String(item.id) === browser);
  if (!connection || connection.type !== 'extension') return { state: 'unavailable', url: app.preview.url, reason: 'The selected owner browser/profile extension connection is unavailable; no replacement profile was opened.' };
  const selected = { ...app, browser: { ...app.browser, browser } };
  const existing = selectTaskTab(selected, await host.listTabs({ browser }));
  const target = new URL(app.route ?? '/', app.preview.url).href;
  if (new URL(target).origin !== new URL(app.preview.url).origin) throw new Error('App route leaves its preview origin.');
  const tab = existing ? existing : await host.openTab(target, { browser });
  if (existing && new URL(existing.url).href !== target) {
    if (!host.navigateTab) throw new Error('Browser adapter cannot navigate the existing task tab.');
    await host.navigateTab(tab.id, target);
  }
  const observed = await host.observeTab(tab.id);
  if (observed.browser !== browser) throw new Error('Observed tab belongs to another browser/profile connection.');
  if (new URL(observed.url).origin !== new URL(target).origin) throw new Error('Observed browser belongs to another preview.');
  if (host.focusTab) await host.focusTab(tab.id);
  return { state: 'observed', reused: Boolean(existing), browser: observed.browser, tab: String(observed.id), url: observed.url };
}
