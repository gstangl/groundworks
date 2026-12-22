import { readFileSync } from 'node:fs';
import { draftStore, ID } from './store.mjs';

export const DRAFT_URI = 'ui://groundworks/draft.html';
export const DRAFT_TYPE = 'text/html;profile=mcp-app';
const RECORD_URI = 'ui://groundworks/draft/';
const MAX_HTML = 250000;
const id = { type: 'string', pattern: ID.source };
const title = { type: 'string', minLength: 1, maxLength: 200 };
const html = { type: 'string', maxLength: MAX_HTML };
const revision = { type: 'integer', minimum: 1 };

const tool = (name, title, description, properties, required, { view = false, write = false } = {}) => ({
  name, title, description,
  inputSchema: { type: 'object', properties, required, additionalProperties: false },
  annotations: { readOnlyHint: !write, openWorldHint: false, ...(write ? { destructiveHint: name === 'save_draft' } : {}) },
  ...(view ? { _meta: { ui: { resourceUri: DRAFT_URI }, 'ui/resourceUri': DRAFT_URI } } : {}),
});

export const DRAFT_TOOLS = [
  tool('create_draft', 'Create a draft', 'Create a local draft and show its editable Groundworks TipTap card. Pass the subject as title and the message as simple HTML.', { title, html }, ['title', 'html'], { view: true, write: true }),
  tool('open_draft', 'Open a draft', 'Open an existing local draft as an editable Groundworks TipTap card by its recorded ID.', { id }, ['id'], { view: true }),
  tool('read_draft', 'Read a draft', 'Read the current draft. Read its revision before editing, or use export_draft for Markdown.', { id }, ['id']),
  tool('list_drafts', 'List drafts', 'List the most recently saved local draft IDs, subjects and revisions.', {}, []),
  tool('save_draft', 'Save the draft', 'Apply a subject or HTML change at the exact previously read revision. On a conflict, read the current draft and preserve changes from both versions.', { id, revision, title, html }, ['id', 'revision'], { write: true }),
  tool('export_draft', 'Export a draft', 'Return the subject, formatted HTML and Markdown of a saved draft for reuse such as creating an unsent Gmail draft. Does not access a mailbox.', { id }, ['id']),
];
const definitions = new Map(DRAFT_TOOLS.map((entry) => [entry.name, entry]));
const reply = (structuredContent) => ({ content: [{ type: 'text', text: JSON.stringify(structuredContent) }], structuredContent });
const refused = (message) => ({ isError: true, content: [{ type: 'text', text: message }] });
const unavailable = () => refused('This draft does not exist on this machine.');

function validate(schema, input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return false;
  if (Object.keys(input).some((key) => !Object.hasOwn(schema.properties, key))) return false;
  if (schema.required.some((name) => !Object.hasOwn(input, name))) return false;
  return Object.entries(input).every(([key, value]) => {
    if (key === 'id') return typeof value === 'string' && ID.test(value);
    if (key === 'revision') return Number.isSafeInteger(value) && value >= 1;
    if (key === 'title') return typeof value === 'string' && value.trim().length > 0 && value.length <= 200;
    return typeof value === 'string' && value.length <= MAX_HTML;
  });
}

export function createDraftTools(directory) {
  const store = draftStore(directory);
  return {
    has: (name) => definitions.has(name),
    call(name, input = {}) {
      const definition = definitions.get(name);
      if (!definition || !validate(definition.inputSchema, input)) return refused('Invalid draft arguments.');
      try {
        if (name === 'list_drafts') return reply({ drafts: store.list() });
        if (name === 'save_draft') {
          const result = store.save({ ...input, title: input.title?.trim() });
          return result.status === 'missing' ? unavailable() : reply(result);
        }
        const draft = name === 'create_draft' ? store.create(input.title.trim(), input.html)
          : name === 'export_draft' ? store.export(input.id) : store.get(input.id);
        return draft ? reply({ status: 'saved', draft }) : unavailable();
      } catch { return refused('Groundworks could not access the local drafts directory.'); }
    },
    resource(uri) {
      if (uri === DRAFT_URI) {
        const card = readFileSync(new URL('./card.html', import.meta.url), 'utf8');
        return { contents: [{ uri, mimeType: DRAFT_TYPE, text: card, _meta: { ui: { prefersBorder: false } } }] };
      }
      if (!uri?.startsWith?.(RECORD_URI)) return null;
      const id = uri.slice(RECORD_URI.length);
      const draft = ID.test(id) && store.get(id);
      if (!draft) throw Object.assign(new Error('This draft does not exist on this machine.'), { code: -32002 });
      return { contents: [{ uri, mimeType: 'application/json', text: JSON.stringify({ status: 'saved', draft }) }] };
    },
  };
}

export const DRAFT_TEMPLATE = { uriTemplate: RECORD_URI + '{id}', name: 'draft-state', mimeType: 'application/json' };
