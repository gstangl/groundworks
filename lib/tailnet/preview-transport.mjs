// The caller resolves the registered route and Serve authority. Nothing from the
// request can select the upstream address, trust roots, TLS name or Host header.
import { createHash } from 'node:crypto';
import { STATUS_CODES } from 'node:http';
import https from 'node:https';

// Bound concurrent module fetches. The HTTPS pool separates routes by SNI and CA.
const pool = new https.Agent({ keepAlive: true, maxSockets: 10, maxFreeSockets: 3, maxTotalSockets: 48 });

// Browser cookies span ports. Do not copy headers in bulk in either direction.
const requestFields = [
  'accept',
  'accept-encoding',
  'accept-language',
  'user-agent',
  'cache-control',
  'pragma',
  'range',
  'if-range',
  'if-match',
  'if-none-match',
  'if-modified-since',
  'if-unmodified-since',
  'last-event-id',
  'sec-fetch-dest',
  'sec-fetch-mode',
  'sec-fetch-site',
  'sec-fetch-user',
  'purpose',
  'sec-purpose',
];
const responseFields = [
  'content-type',
  'content-encoding',
  'content-length',
  'content-language',
  'content-disposition',
  'content-range',
  'accept-ranges',
  'cache-control',
  'expires',
  'last-modified',
  'etag',
  'vary',
  'retry-after',
  'allow',
  'permissions-policy',
  'content-security-policy',
  'x-content-type-options',
  'x-frame-options',
  'cross-origin-embedder-policy',
  'cross-origin-opener-policy',
  'cross-origin-resource-policy',
];
const wsFields = ['sec-websocket-protocol', 'sec-websocket-extensions'];

function parseURL(value, base) {
  try {
    return new URL(value, base);
  } catch {
    return null;
  }
}

function select(headers, fields) {
  const hop = (headers.connection ?? '')
    .toLowerCase()
    .split(',')
    .map((name) => name.trim());
  return Object.fromEntries(
    fields
      .filter((name) => headers[name] !== undefined && !hop.includes(name))
      .map((name) => [name, headers[name]]),
  );
}

// The local runtime and Worker also accept identity overrides in a query.
export function localLogin(url) {
  // Match the runtime's URLSearchParams parsing of the raw query, including
  // a second leading question mark, as well as the Worker's URL parsing.
  return (
    new URLSearchParams(url.search.slice(1)).has('__local_login') ||
    url.searchParams.has('__local_login') ||
    url.searchParams.has('dev_email')
  );
}

function requestOptions(req, { hostname, port, authority, ca, appRequests = false }, websocket) {
  const h = req.headers;
  const external = `https://${authority}`;
  const host = `${hostname}:${port}`;
  const local = `https://${host}`;
  if (h.host !== authority || !ca?.length || !hostname.endsWith('.localhost')) return;
  if (!/^\/(?!\/)/.test(req.url) || /[\\#\x00-\x20\x7f]/.test(req.url) || localLogin(new URL(req.url, local)))
    return;
  const read = req.method === 'GET' || req.method === 'HEAD'
  if (!appRequests && (!read || h['transfer-encoding'] || (h['content-length'] && h['content-length'] !== '0'))) return
  if (!read && !['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'].includes(req.method)) return
  if (['origin', 'referer', 'host'].some((key) => req.headersDistinct[key]?.length > 1)) return
  if ((websocket || (!read && req.method !== 'OPTIONS') || h.origin !== undefined) && h.origin !== external) return

  const extra = ['content-length', 'content-type', 'content-encoding', 'idempotency-key',
    'x-picture-kind', 'x-picture-source', 'x-asset-title', 'x-asset-source', 'x-asset-source-ref',
    'x-asset-width', 'x-asset-height', 'x-preview-method', 'x-estimate-content-format']
  const headers = { ...select(h, appRequests ? [...requestFields, ...extra] : requestFields), host }
  if (appRequests && h['content-length'] !== headers['content-length']) return
  if (h['transfer-encoding']) {
    if (h['transfer-encoding'].toLowerCase() !== 'chunked') return
    headers['transfer-encoding'] = 'chunked'
  }
  if (h.origin) headers.origin = local;
  if (h.referer !== undefined) {
    const ref = parseURL(h.referer);
    if (!ref || !['https:', 'http:'].includes(ref.protocol) || ref.username || ref.password || localLogin(ref))
      return;
    // A link opened from another site may navigate here. Its Referer stays outside the preview.
    if (ref.origin === external) headers.referer = local + ref.pathname + ref.search;
    else if (!read || websocket || h['sec-fetch-mode'] !== 'navigate') return;
  }
  if (websocket) {
    if (
      req.method !== 'GET' ||
      h.upgrade?.toLowerCase() !== 'websocket' ||
      h['sec-websocket-version'] !== '13' ||
      !/^[A-Za-z0-9+/]{22}==$/.test(h['sec-websocket-key']) ||
      h['transfer-encoding'] ||
      (h['content-length'] && h['content-length'] !== '0')
    )
      return;
    delete headers['content-length'];
    Object.assign(headers, select(h, [...wsFields, 'sec-websocket-key', 'sec-websocket-version']), {
      connection: 'Upgrade',
      upgrade: 'websocket',
    });
  }
  return {
    host: '127.0.0.1',
    port,
    servername: hostname,
    ca,
    rejectUnauthorized: true,
    agent: websocket ? false : pool,
    headers,
    method: req.method,
    path: req.url,
  };
}

// Bound connection, TLS and response headers. A live stream or upgraded socket
// can then remain open, even when it has nothing to send for a while.
function connect(options) {
  const upstream = https.request(options);
  upstream.once('socket', () => {
    const deadline = setTimeout(() => upstream.destroy(new Error('Preview timeout')), 30_000).unref();
    const clear = () => clearTimeout(deadline);
    upstream.once('response', clear).once('upgrade', clear).once('close', clear);
  });
  return upstream;
}

function redirect(location, options, authority) {
  const local = `https://${options.headers.host}`;
  const external = `https://${authority}`;
  const url = parseURL(location, local + options.path);
  if (
    !url ||
    url.protocol !== 'https:' ||
    ![local, external].includes(url.origin) ||
    url.username ||
    url.password ||
    localLogin(url) ||
    /[\\\x00-\x1f\x7f]/.test(location)
  )
    return;
  // Keep the authority even for a path beginning with two slashes.
  return external + url.pathname + url.search + url.hash;
}

// Some projects fix Vite's WebSocket port to Portless. On a private origin only
// this module must use its own browser port. Preserve every other byte.
async function sandboxModule(reply, res, headers, port, client = '') {
  const chunks = [];
  let length = 0;
  for await (const chunk of reply) {
    length += chunk.length;
    if (length > 1024 * 1024) throw new Error('Oversized Vite client');
    chunks.push(chunk);
  }
  const source = Buffer.concat(chunks).toString('latin1');
  const output =
    source.replace(new RegExp(`^const hmrPort = ${port};$`, 'm'), 'const hmrPort = Number(importMetaUrl.port);') +
    client;
  if (output !== source) {
    delete headers.etag;
    delete headers['last-modified'];
    headers['cache-control'] = 'no-store';
    headers['content-length'] = output.length;
  }
  res.writeHead(200, headers).end(output, 'latin1');
}

export function forwardPreview(req, res, target) {
  const options = requestOptions(req, target, false);
  if (!options) return res.writeHead(403).end();
  const inject =
    req.method === 'GET' &&
    /\/(?:@vite\/client|groundworks\/sandbox\/variant-picker\.mjs)$/.test(req.url.split('?', 1)[0]);
  if (inject) {
    options.headers['accept-encoding'] = 'identity';
    delete options.headers['if-none-match'];
    delete options.headers['if-modified-since'];
  }
  const fail = () => {
    if (res.destroyed || res.writableEnded) return;
    if (res.headersSent) return res.destroy();
    res.writeHead(502, { 'cache-control': 'no-store' }).end();
  };
  const upstream = connect(options);
  upstream.on('upgrade', (_, socket) => {
    socket.destroy();
    fail();
  });
  upstream.on('response', (reply) => {
    const headers = select(reply.headers, responseFields);
    if (target.appRequests && target.cacheHeader && /^x-[a-z0-9-]+-plan-cache$/.test(target.cacheHeader))
      Object.assign(headers, select(reply.headers, [target.cacheHeader]));
    const locations = reply.headersDistinct.location;
    if (locations) {
      const location = locations.length === 1 && redirect(locations[0], options, target.authority);
      if (!location) {
        reply.destroy();
        return fail();
      }
      headers.location = location;
    }
    if (
      inject &&
      reply.statusCode === 200 &&
      (!headers['content-encoding'] || headers['content-encoding'] === 'identity') &&
      /^(text|application)\/javascript(?:;|$)/i.test(headers['content-type'])
    ) {
      return sandboxModule(reply, res, headers, target.port, target.client).catch(fail);
    }
    res.writeHead(reply.statusCode, headers);
    reply.on('error', fail);
    reply.pipe(res);
  });
  upstream.on('error', fail);
  req.on('error', () => upstream.destroy());
  res.on('close', () => {
    if (!res.writableFinished) upstream.destroy();
  });
  req.pipe(upstream);
}

export function upgradePreview(req, socket, head, target) {
  const reject = (code) => {
    if (!socket.destroyed && !socket.writableEnded) {
      socket.end(`HTTP/1.1 ${code} ${STATUS_CODES[code]}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
    }
  };
  socket.on('error', () => socket.destroy());
  const options = requestOptions(req, target, true);
  if (!options) return reject(403);
  const upstream = connect(options);
  socket.on('close', () => upstream.destroy());
  upstream.on('error', () => reject(502));
  upstream.on('response', (reply) => {
    reply.destroy();
    reject(reply.statusCode >= 400 && reply.statusCode < 600 ? reply.statusCode : 502);
  });
  upstream.on('upgrade', (reply, peer, peerHead) => {
    const expected = createHash('sha1')
      .update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11')
      .digest('base64');
    if (
      socket.destroyed ||
      reply.statusCode !== 101 ||
      reply.headers.upgrade?.toLowerCase() !== 'websocket' ||
      reply.headers['sec-websocket-accept'] !== expected
    ) {
      peer.destroy();
      return reject(502);
    }
    const fields = select(reply.headers, [...wsFields, 'sec-websocket-accept']);
    const lines = Object.entries(fields)
      .map(([name, value]) => `${name}: ${value}\r\n`)
      .join('');
    socket.on('close', () => peer.destroy());
    peer.on('error', () => socket.destroy());
    peer.on('close', () => socket.destroy());
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n${lines}\r\n`);
    if (peerHead.length) socket.write(peerHead);
    if (head.length) peer.write(head);
    socket.pipe(peer).pipe(socket);
  });
  upstream.end();
}
