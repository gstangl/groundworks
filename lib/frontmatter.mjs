// A minimal frontmatter reader for the skill files: a block between a first
// line `---` and the next `---` line, one `key: value` per line, values
// optionally wrapped in single or double quotes, no nesting.

export function parseFrontmatter(text) {
  const lines = text.split('\n');
  if (lines[0] !== '---') return { data: {}, body: text };
  const close = lines.indexOf('---', 1);
  if (close === -1) return { data: {}, body: text };

  const data = {};
  for (const line of lines.slice(1, close)) {
    const colon = line.indexOf(':');
    if (colon === -1) continue;
    const key = line.slice(0, colon).trim();
    if (!key) continue;
    data[key] = unquote(line.slice(colon + 1).trim());
  }

  const rest = lines.slice(close + 1).join('\n');
  return { data, body: rest };
}

function unquote(value) {
  if (value.length >= 2) {
    const first = value[0];
    const last = value[value.length - 1];
    if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
      return value.slice(1, -1);
    }
  }
  return value;
}
