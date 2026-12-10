// Repository-local references. Never follow a symlink while reading or writing
// an artifact: a project-relative name must identify a project-owned file.
import { lstatSync, readFileSync } from 'node:fs';
import { isAbsolute, resolve, relative, sep } from 'node:path';
import { finding } from './report.mjs';

export function confinedPath(root, value, { mustExist = false, allowDirectory = false } = {}) {
  if (typeof value !== 'string' || !value || value.includes('\\') || value.includes('\0') || isAbsolute(value) || /^[a-z]+:/i.test(value)) {
    throw new Error('path must be a repository-relative path');
  }
  const parts = value.split('/');
  if (parts.some((part) => !part || part === '.' || part === '..')) throw new Error(`unsafe repository path: ${value}`);
  const base = resolve(root);
  const target = resolve(base, value);
  if (relative(base, target).startsWith(`..${sep}`)) throw new Error(`path escapes the repository: ${value}`);
  let cursor = base;
  for (let index = 0; index < parts.length; index += 1) {
    cursor = resolve(cursor, parts[index]);
    let stat;
    try { stat = lstatSync(cursor); }
    catch (error) {
      if (error.code !== 'ENOENT') throw error;
      if (mustExist) throw new Error(`path does not exist: ${value}`);
      return target;
    }
    if (stat.isSymbolicLink()) throw new Error(`symlink is not a supported artifact path: ${value}`);
    if (index < parts.length - 1 && !stat.isDirectory()) throw new Error(`path parent is not a directory: ${value}`);
    if (index === parts.length - 1 && !(stat.isFile() || (allowDirectory && stat.isDirectory()))) {
      throw new Error(`path is not a file: ${value}`);
    }
  }
  return target;
}

export function headingSlug(value) {
  return value.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]*>/g, '').replace(/&amp;/g, '&')
    .toLowerCase().replace(/[^\p{L}\p{N}\p{M}_\-\s]/gu, '').replace(/\s/g, '-');
}

// GitHub-style heading anchors, duplicate suffixes, and explicit HTML anchors.
// Fenced examples do not define document headings.
export function markdownAnchors(text) {
  const anchors = new Map();
  const counts = new Map();
  const lines = text.split(/\r?\n/);
  const frontmatterEnd = lines[0] === '---' ? lines.indexOf('---', 1) : -1;
  let fence = null;
  for (let index = 0; index < lines.length; index += 1) {
    if (index <= frontmatterEnd) continue;
    const line = lines[index];
    const boundary = line.match(/^ {0,3}(`{3,}|~{3,})/);
    if (boundary) {
      if (!fence) fence = boundary[1];
      else if (boundary[1][0] === fence[0] && boundary[1].length >= fence.length) fence = null;
      continue;
    }
    if (fence) continue;
    for (const anchor of line.matchAll(/<(?:a|[a-z][a-z0-9]*)\b[^>]*\b(?:id|name)=["']([^"']+)["'][^>]*>/gi)) anchors.set(anchor[1], index + 1);
    const heading = line.match(/^ {0,3}#{1,6}\s+(.+?)\s*#*\s*$/);
    const setext = index > 0 && /^ {0,3}(?:=+|-+)\s*$/.test(line) && lines[index - 1].trim();
    if (!heading && !setext) continue;
    const title = heading ? heading[1] : lines[index - 1].trim();
    const slug = headingSlug(title);
    const count = counts.get(slug) ?? 0;
    const id = count ? `${slug}-${count}` : slug;
    counts.set(slug, count + 1);
    anchors.set(id, heading ? index + 1 : index);
  }
  return anchors;
}

export function resolveReference(root, reference) {
  if (typeof reference !== 'string' || !reference.trim()) throw new Error('reference must name a file or file#heading');
  const hash = reference.indexOf('#');
  const path = hash < 0 ? reference : reference.slice(0, hash);
  const fragment = hash < 0 ? null : decodeURIComponent(reference.slice(hash + 1));
  const target = confinedPath(root, path, { mustExist: true });
  if (fragment === '') throw new Error(`reference has an empty fragment: ${reference}`);
  let line = null;
  if (fragment !== null) {
    if (!/\.md$/i.test(path)) throw new Error(`heading references require a Markdown file: ${reference}`);
    line = markdownAnchors(readFileSync(target, 'utf8')).get(fragment);
    if (!line) throw new Error(`heading #${fragment} does not exist in ${path}`);
  }
  return { path, fragment, line };
}

export function checkReference(root, reference, { area = 'references' } = {}) {
  try { resolveReference(root, reference); return []; }
  catch (error) { return [finding('fail', area, error.message, { file: typeof reference === 'string' ? reference.split('#')[0] : undefined })]; }
}
