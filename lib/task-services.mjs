import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import { confinedPath } from './references.mjs';

const ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const local = host => ['localhost', '127.0.0.1', '[::1]'].includes(host) || host.endsWith('.localhost');
export function serviceBindings(root, app, task) {
  const file = confinedPath(root, 'groundworks/development.json');
  const profile = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
  const declared = profile.apps?.find(candidate => candidate.path === app.path);
  const ids = declared?.services ?? [];
  if (!Array.isArray(ids) || new Set(ids).size !== ids.length || ids.some(id => typeof id !== 'string' || !ID.test(id))) throw new Error('App services must be distinct service IDs.');
  const services = ids.map(id => {
    const matches = (profile.services ?? []).filter(service => service.id === id);
    if (matches.length !== 1) throw new Error('Declare exactly one backend service ' + id);
    const service = matches[0];
    if (typeof service.url !== 'string') throw new Error('Backend ' + id + ' needs a string URL.');
    const url = new URL(service.url.replaceAll('{task}', task));
    if (!['http:', 'https:'].includes(url.protocol) || !local(url.hostname) || url.username || url.password || url.search || url.hash) throw new Error('Backend ' + id + ' must name an explicit local HTTP origin without credentials.');
    if (!['task', 'shared'].includes(service.scope)) throw new Error('Backend ' + id + ' needs explicit task or shared scope.');
    const path = service.health_path ?? '/health';
    const health = new URL(path, url);
    if (typeof path !== 'string' || !path.startsWith('/') || path.startsWith('//') || health.origin !== url.origin) throw new Error('Backend health must remain on its declared local origin.');
    if (service.env !== undefined && (typeof service.env !== 'string' || !/^[A-Z_][A-Z0-9_]*$/.test(service.env) || /^(?:GROUNDWORKS_|PORTLESS_|NODE_OPTIONS$|PATH$|HOME$|SHELL$|PORT$)/.test(service.env))) throw new Error('Use a task-specific backend environment variable.');
    return { id, url: url.href.replace(/\/$/, ''), health_url: health.href, scope: service.scope,
      ...(service.env ? { env: service.env } : {}), ...(service.scope === 'task' ? { expected_task: task } : {}) };
  });
  if (new Set(services.filter(service => service.env).map(service => service.env)).size !== services.filter(service => service.env).length) throw new Error('Backend environment variables must be distinct.');
  return services;
}

export function serviceEnvironment(services) {
  return Object.fromEntries(services.filter(service => service.env).map(service => [service.env, service.url]));
}

export async function checkServices(services, { ca } = {}) {
  return Promise.all(services.map(service => new Promise((done, reject) => {
    const url = new URL(service.health_url), tls = url.protocol === 'https:';
    const request = (tls ? https : http).get({ host: url.hostname === '[::1]' ? '::1' : '127.0.0.1',
      port: Number(url.port || (tls ? 443 : 80)), servername: url.hostname, path: url.pathname + url.search,
      headers: { Host: url.host }, ...(tls && ca ? { ca } : {}), timeout: 2000 }, response => {
      let body = '';
      response.on('data', chunk => { body += chunk; if (Buffer.byteLength(body) > 65536) request.destroy(new Error('Backend health response is too large.')); });
      response.on('error', reject);
      response.on('end', () => {
        try {
          if (response.statusCode < 200 || response.statusCode >= 300) throw new Error('Backend ' + service.id + ' is not healthy (' + response.statusCode + ').');
          if (service.scope === 'task' && JSON.parse(body).task !== service.expected_task) throw new Error('Backend ' + service.id + ' belongs to another task.');
          done({ id: service.id, scope: service.scope, state: 'healthy', ...(service.expected_task ? { task: service.expected_task } : {}) });
        } catch (error) { reject(new Error('Backend ' + service.id + ': ' + error.message)); }
      });
    });
    request.on('error', error => reject(new Error('Backend ' + service.id + ' unavailable: ' + error.message)));
    request.on('timeout', () => request.destroy(new Error('Backend health timed out.')));
  })));
}
