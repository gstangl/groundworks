// A Groundworks package archive read in memory, without executing or extracting it.
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { PACKAGE_NAME } from './paths.mjs';

const hash = value => createHash('sha256').update(value).digest('hex');

export function readTarball(path, version) {
  const absolute = fs.realpathSync(path);
  if (fs.lstatSync(path).isSymbolicLink() || !fs.statSync(absolute).isFile()) throw new Error('Package tarball must be a regular file.');
  const bytes = fs.readFileSync(absolute);
  if (bytes.length > 64 * 1024 * 1024) throw new Error('Package tarball exceeds the 64 MiB inspection limit.');
  let archive;
  try { archive = gunzipSync(bytes, { maxOutputLength: 256 * 1024 * 1024 }); } catch { throw new Error('Package must be a readable gzip tarball.'); }
  let metadata = null;
  let extended = {};
  const names = new Set();
  const kit = new Map();
  const files = new Map();
  for (let offset = 0; offset + 512 <= archive.length;) {
    const header = archive.subarray(offset, offset + 512);
    if (header.every(byte => byte === 0)) break;
    const field = (start, end) => header.subarray(start, end).toString('utf8').replace(/\0.*$/s, '');
    const sizeText = field(124, 136).trim();
    if (!/^[0-7]+$/.test(sizeText)) throw new Error('Unsupported tar entry size.');
    const size = parseInt(sizeText, 8);
    const checksum = [...header].reduce((sum, byte, index) => sum + (index >= 148 && index < 156 ? 32 : byte), 0);
    if (checksum !== parseInt(field(148, 156).trim(), 8) || offset + 512 + size > archive.length) throw new Error('Invalid tar header or truncated entry.');
    const body = archive.subarray(offset + 512, offset + 512 + size);
    const type = field(156, 157) || '0';
    let name = `${field(345, 500) ? `${field(345, 500)}/` : ''}${field(0, 100)}`;
    if (type === 'x') {
      extended = {};
      for (let position = 0; position < body.length;) {
        const space = body.indexOf(32, position);
        const length = Number(body.subarray(position, space).toString());
        if (space < position || !Number.isInteger(length) || length <= space - position + 1 || position + length > body.length) throw new Error('Invalid tar extended header.');
        const record = body.subarray(space + 1, position + length - 1).toString('utf8');
        const equals = record.indexOf('=');
        extended[record.slice(0, equals)] = record.slice(equals + 1);
        position += length;
      }
    } else {
      name = extended.path ?? name;
      if (extended.size !== undefined && Number(extended.size) !== size) throw new Error('Unsupported extended tar size.');
      extended = {};
      const clean = name.endsWith('/') ? name.slice(0, -1) : name;
      if (!clean.startsWith('package/') && clean !== 'package' || clean.includes('\\') || clean.split('/').some(part => !part || part === '.' || part === '..') || !['0', '5'].includes(type)) throw new Error(`Unsafe or unsupported package archive entry: ${name}`);
      if (names.has(clean)) throw new Error(`Duplicate package archive entry: ${name}`);
      names.add(clean);
      if (name === 'package/package.json' && type === '0') metadata = JSON.parse(body.toString('utf8'));
      if (type === '0' && clean.startsWith('package/kit/')) kit.set(clean.slice('package/'.length), hash(body));
      if (type === '0') files.set(clean.slice('package/'.length), Buffer.from(body));
    }
    offset += 512 + Math.ceil(size / 512) * 512;
  }
  if (metadata?.name !== PACKAGE_NAME || typeof metadata.version !== 'string' || (version !== undefined && metadata.version !== version)) {
    throw new Error(`Tarball must contain ${PACKAGE_NAME}${version === undefined ? '' : '@' + version}.`);
  }
  if (!names.has('package/bin/groundworks.mjs')) throw new Error('Tarball has no Groundworks CLI entrypoint.');
  return { identity: { kind: 'tarball', path: absolute, hash: hash(bytes), name: metadata.name, version: metadata.version }, kit, files };
}
