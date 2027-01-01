import fs from 'node:fs';
import http from 'node:http';
import { confinedPath } from './references.mjs';

const idPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const privatePath = '/__groundworks/service-lifecycle';
const maxBytes = 8192;
const liveStates = new Set(['idle', 'busy', 'blocked', 'stopping']);

function validId(value) {
  return typeof value === 'string' && value.length <= 120 && idPattern.test(value);
}

export function previewLifecycleBindings(profile, app) {
  const declarations = profile.services ?? [];
  if (!Array.isArray(declarations)) throw new Error('Declare development services as an array.');
  const knownApps = new Set((profile.apps ?? []).map(item => item.id));
  const seen = new Set();
  return declarations.filter(service => service?.lifecycle !== undefined).map(service => {
    const apps = service.lifecycle?.apps;
    if (!validId(service.id) || declarations.filter(item => item?.id === service.id).length !== 1 || seen.has(service.id) ||
        service.scope !== 'task' || !Array.isArray(apps) || !apps.length ||
        new Set(apps).size !== apps.length || apps.some(id => !validId(id) || !knownApps.has(id))) {
      throw new Error('Preview lifecycle requires a unique task-scoped service and its declared app IDs.');
    }
    seen.add(service.id);
    return { id: service.id, apps };
  }).filter(service => !app || service.apps.includes(app));
}

function serviceRecord(task, service) {
  if (!validId(task.id) || !validId(service.id)) throw new Error('Invalid service identity.');
  const file = confinedPath(task.repository, `groundworks/service-lifecycle/${task.id}/${service.id}.json`);
  let fd;
  try { fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.nlink !== 1 || stat.uid !== process.getuid?.() || stat.mode & 0o077 ||
        stat.size <= 0 || stat.size > maxBytes) throw new Error('Expected a private service record.');
    const buffer = Buffer.alloc(maxBytes + 1);
    const count = fs.readSync(fd, buffer, 0, buffer.length, 0);
    if (count !== stat.size) throw new Error('Service record changed while reading.');
    const record = JSON.parse(buffer.subarray(0, count).toString('utf8'));
    if (record?.schema_version !== 1 || record.task !== task.id || record.service !== service.id ||
        record.checkout !== task.worktree || record.branch !== task.branch ||
        !Number.isSafeInteger(record.pid) || record.pid <= 1 || record.pid > 2147483647) {
      throw new Error('Service record names another launch.');
    }
    if (record.state === 'stopped' && record.token === undefined && record.port === undefined) return record;
    if (record.state !== undefined || !Number.isInteger(record.port) || record.port < 1024 || record.port > 65535 ||
        !/^(?:[a-f0-9]{48}|[a-f0-9]{64})$/.test(record.token ?? '')) throw new Error('Invalid local service endpoint.');
    return record;
  } finally { fs.closeSync(fd); }
}

function sameLaunch(a, b) {
  return ['schema_version', 'task', 'service', 'checkout', 'branch', 'pid'].every(key => a?.[key] === b?.[key]);
}

function sameRegistration(a, b) {
  return sameLaunch(a, b) && a?.port === b?.port && a?.token === b?.token && a?.state === b?.state;
}

function requestLifecycle(record, method) {
  return new Promise((resolve, reject) => {
    const request = http.request({ host: '127.0.0.1', port: record.port, method, path: privatePath,
      agent: false, headers: { 'x-groundworks-service-token': record.token, Connection: 'close' } }, response => {
      const chunks = [];
      let size = 0;
      response.on('data', chunk => {
        size += chunk.length;
        if (size > maxBytes) request.destroy(new Error('Service response too large.'));
        else chunks.push(chunk);
      });
      response.on('error', reject);
      response.on('end', () => {
        try {
          const value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          if (!sameLaunch(record, value)) throw new Error('Service response names another launch.');
          if (method === 'GET' && response.statusCode === 200 && liveStates.has(value.state)) resolve(value.state);
          else if (method === 'POST' && response.statusCode === 200 && value.state === 'stopped') resolve(value.state);
          else if (method === 'POST' && response.statusCode === 409 && ['busy', 'blocked', 'stopping'].includes(value.state)) resolve(value.state);
          else throw new Error('The service did not confirm the requested operation.');
        } catch (error) { reject(error); }
      });
    });
    const timer = setTimeout(() => request.destroy(new Error('Service request deadline expired.')), method === 'POST' ? 10000 : 2000);
    request.on('close', () => clearTimeout(timer));
    request.on('error', reject);
    request.end();
  });
}

export async function inspectPreviewService(task, service, { stop = false, canStop = () => true, expected, observe = () => {} } = {}) {
  const fact = { id: service.id, apps: service.apps };
  try {
    const record = serviceRecord(task, service);
    if (expected && !sameRegistration(record, expected)) {
      return { ...fact, state: 'unverified', reason: 'The service registration changed during inspection.' };
    }
    if (!record) return { ...fact, state: 'unregistered' };
    if (record.state === 'stopped') { observe(record); return { ...fact, state: 'stopped' }; }
    const state = await requestLifecycle(record, 'GET');
    observe(record);
    if (!stop || state !== 'idle') return { ...fact, state };
    const current = serviceRecord(task, service);
    if (!sameRegistration(current, record)) {
      return { ...fact, state: 'unverified', reason: 'The service registration changed during inspection.' };
    }
    if (!canStop()) return { ...fact, state: 'blocked', reason: 'Task activity changed during inspection.' };
    return { ...fact, state: await requestLifecycle(record, 'POST') };
  } catch {
    // Project response text, endpoint tokens and control paths never enter the status.
    return { ...fact, state: 'unverified', reason: 'The project could not authenticate or confirm the service.' };
  }
}
