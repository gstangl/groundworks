import { randomUUID } from 'node:crypto';
import { closeSync, existsSync, fsyncSync, linkSync, mkdirSync, openSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { cleanHtml, toMarkdown } from './format.bundle.mjs';

export const ID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const revisionName = /^([1-9]\d*)\.json$/;

function publish(directory, draft) {
  const temp = join(directory, '.' + randomUUID());
  try {
    const file = openSync(temp, 'wx', 0o600);
    try { writeFileSync(file, JSON.stringify(draft)); fsyncSync(file); }
    finally { closeSync(file); }
    // Linking a complete file reserves the revision atomically across stdio processes.
    linkSync(temp, join(directory, draft.revision + '.json'));
    return draft;
  } finally { if (existsSync(temp)) unlinkSync(temp); }
}

export function draftStore(directory = process.env.GROUNDWORKS_DRAFT_DIRECTORY || join(homedir(), '.groundworks', 'drafts')) {
  if (!isAbsolute(directory)) throw new TypeError('The drafts directory must be absolute.');
  const folder = (id) => {
    if (typeof id !== 'string' || !ID.test(id)) throw new TypeError('Use the recorded draft ID.');
    return join(directory, id);
  };
  const get = (id) => {
    const path = folder(id);
    if (!existsSync(path)) return null;
    const revisions = readdirSync(path).map((name) => Number(revisionName.exec(name)?.[1]) || 0);
    const latest = revisions.reduce((highest, current) => Math.max(highest, current), 0);
    return latest ? JSON.parse(readFileSync(join(path, latest + '.json'), 'utf8')) : null;
  };
  return {
    create(title, html) {
      const id = randomUUID(), draft = { id, title, html: cleanHtml(html), revision: 1, updated: new Date().toISOString() };
      mkdirSync(folder(id), { recursive: true, mode: 0o700 });
      return publish(folder(id), draft);
    },
    get,
    list() {
      if (!existsSync(directory)) return [];
      return readdirSync(directory).filter((id) => ID.test(id)).map(get).filter(Boolean)
        .sort((a, b) => b.updated.localeCompare(a.updated)).slice(0, 50)
        .map(({ id, title, revision, updated }) => ({ id, title, revision, updated }));
    },
    save({ id, revision, title, html }) {
      const current = get(id);
      if (!current) return { status: 'missing' };
      if (current.revision !== revision) return { status: 'conflict', draft: current };
      const next = { ...current, title: title ?? current.title, html: html === undefined ? current.html : cleanHtml(html) };
      if (next.title === current.title && next.html === current.html) return { status: 'saved', draft: current };
      try {
        return { status: 'saved', draft: publish(folder(id), { ...next, revision: revision + 1, updated: new Date().toISOString() }) };
      } catch (error) {
        if (error.code === 'EEXIST') return { status: 'conflict', draft: get(id) };
        throw error;
      }
    },
    export(id) {
      const draft = get(id);
      return draft ? { ...draft, markdown: toMarkdown(draft.html) } : null;
    },
  };
}
