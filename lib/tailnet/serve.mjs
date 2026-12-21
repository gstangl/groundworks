// Explicit, foreground sharing of one private Portless sandbox. No global proxy changes.
import { execFileSync, spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { readFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { forwardPreview, localLogin, upgradePreview } from './preview-transport.mjs';
import { nudge, sandboxClient } from './sandbox-nudge.mjs';

export function preview(input, dir) {
  const url = new URL(input);
  const read = (name) => readFileSync(join(dir, name), 'utf8');
  const port = Number(read('proxy.port'));
  if (
    !existsSync(join(dir, 'proxy.tls')) ||
    existsSync(join(dir, 'proxy.lan')) ||
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    localLogin(url) ||
    !/^(?:[a-z0-9-]+\.)+localhost$/.test(url.hostname) ||
    !url.hostname.split('.').includes('sandbox') ||
    Number(url.port || 443) !== port ||
    !url.pathname.startsWith('/sandbox/')
  )
    throw Error('Expected a private Portless sandbox URL');
  const route = JSON.parse(read('routes.json')).find((r) => r.hostname === url.hostname);
  for (const pid of [route?.pid, route?.childPgid ?? route?.pid]) {
    if (!Number.isSafeInteger(pid) || pid <= 0) throw Error('Missing sandbox process');
    process.kill(pid, 0);
  }
  return { hostname: url.hostname, port, ca: read('ca.pem'), identity: JSON.stringify([port, route]) };
}

function tailscale(...args) {
  return JSON.parse(execFileSync('tailscale', [...args, '--json'], { timeout: 5000, encoding: 'utf8' }));
}

// Browser storage and service workers survive the foreground process.
function reserve(hostname, busy) {
  const dir = join(homedir(), '.local/share/groundworks/sandbox-origins');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  for (let port = 32000; port <= 39999; port++) {
    if (busy.has(port)) continue;
    const file = join(dir, String(port));
    try {
      writeFileSync(file, hostname, { flag: 'wx', mode: 0o600 });
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      if (readFileSync(file, 'utf8') !== hostname) continue;
    }
    return port;
  }
  throw Error('No free sandbox origin');
}

export async function serve(input) {
  const dir = process.env.PORTLESS_STATE_DIR || join(homedir(), '.portless');
  const target = preview(input, dir);
  const state = tailscale('status');
  const login = state.User?.[state.Self.UserID]?.LoginName;
  const device = state.Self.DNSName.replace(/\.$/, '');
  if (!login || state.BackendState !== 'Running' || !/^[a-z0-9.-]+\.ts\.net$/.test(device))
    throw Error('Signed-in Tailscale device required');
  const configs = () => {
    const base = tailscale('serve', 'status');
    return [base, ...Object.values(base.Foreground ?? {})];
  };
  const port = reserve(
    target.hostname,
    new Set(
      configs().flatMap((c) => [
        ...Object.keys(c.TCP ?? {}).map(Number),
        ...Object.keys(c.AllowFunnel ?? {}).map((k) => Number(k.split(':').pop())),
      ]),
    ),
  );
  const authority = device + ':' + port;
  const options = { ...target, authority, client: '\n;(' + sandboxClient + ')();\n' };
  function allowed(req) {
    if (req.headers.host !== authority || req.headers['tailscale-user-login'] !== login) return false;
    try {
      return preview(input, dir).identity === target.identity;
    } catch {
      return false;
    }
  }
  const server = createServer((req, res) => {
    if (!allowed(req)) return res.writeHead(403).end();
    if (req.url === '/_sandbox-nudge') {
      return nudge(req, res, login, target).catch(() => res.writeHead(503).end());
    }
    if (!['GET', 'HEAD'].includes(req.method)) return res.writeHead(405).end();
    try {
      forwardPreview(req, res, options);
    } catch {
      res.writeHead(502).end();
    }
  });
  const sockets = new Set();
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
  });
  server.on('upgrade', (req, socket, head) => {
    if (!allowed(req)) return socket.destroy();
    try {
      upgradePreview(req, socket, head, options);
    } catch {
      socket.destroy();
    }
  });
  await new Promise((ok, fail) => server.once('error', fail).listen(0, '127.0.0.1', ok));
  const upstream = 'http://127.0.0.1:' + server.address().port;
  const proc = spawn('tailscale', ['serve', '--https=' + port, upstream], {
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  const stop = () => proc.kill('SIGINT');
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  const done = new Promise((resolve) => {
    proc.once('error', resolve);
    proc.once('exit', resolve);
  });
  try {
    for (let i = 0; i < 40 && proc.exitCode === null; i++) {
      await delay(150);
      const current = configs();
      if (current.some((c) => c.AllowFunnel?.[authority])) throw Error('Public forwarding refused');
      if (!current.slice(1).some((c) => c.Web?.[authority]?.Handlers?.['/']?.Proxy === upstream)) continue;
      const link = new URL(input);
      link.host = authority;
      const result = await fetch(link, { method: 'HEAD', redirect: 'manual', signal: AbortSignal.timeout(10000) });
      if (!result.ok) throw Error('Sandbox returned HTTP ' + result.status);
      console.log(link.href);
      await done;
      return;
    }
    throw Error('Private Serve registration failed');
  } finally {
    stop();
    server.close();
    for (const socket of sockets) socket.destroy();
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  serve(process.argv[2]).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
