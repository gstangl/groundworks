// Findings and their rendering. Every check returns an array of findings;
// the CLI renders them and derives the exit code.

export function finding(level, area, message, extra = {}) {
  if (!['fail', 'warn', 'info'].includes(level)) {
    throw new Error(`unknown finding level: ${level}`);
  }
  return { level, area, message, ...extra };
}

// One condition affecting many files is one finding with a count, not one
// finding per file: hundreds of repeated findings are text nobody can act
// on. Give a finding a
// `class` and a `summary` and the renderer collapses the run; findings that
// each say something different stay separate.
function collapse(findings) {
  const out = [];
  const groups = new Map();
  for (const item of findings) {
    if (!item.class) {
      out.push(item);
      continue;
    }
    const key = `${item.level}/${item.area}/${item.class}`;
    if (!groups.has(key)) {
      groups.set(key, { ...item, files: [] });
      out.push(groups.get(key));
    }
    if (item.file) groups.get(key).files.push(item.file);
  }
  return out.map((item) => {
    if (!item.files || item.files.length === 0) return item;
    // Name every file up to a handful: a short run is not noise, and hiding
    // one of four names costs more than the line it saves.
    const shown = item.files.slice(0, 5).join(', ');
    const rest = item.files.length > 5 ? `, and ${item.files.length - 5} more` : '';
    return {
      ...item,
      message: `${item.summary ?? item.message} (${item.files.length}: ${shown}${rest})`,
      file: undefined,
    };
  });
}

export function summarize(findings) {
  const summary = { fail: 0, warn: 0, info: 0 };
  for (const item of findings) summary[item.level] += 1;
  return summary;
}

export function exitCode(findings) {
  return findings.some((item) => item.level === 'fail') ? 1 : 0;
}

export function render(findings, { json = false, title = null } = {}) {
  if (json) {
    return JSON.stringify({ findings, summary: summarize(findings) }, null, 2);
  }
  const lines = [];
  if (title) lines.push(title);
  for (const item of collapse(findings)) {
    const location = item.file ? ` (${item.file}${item.line ? `:${item.line}` : ''})` : '';
    lines.push(`${item.level.toUpperCase().padEnd(4)} ${item.area}: ${item.message}${location}`);
  }
  const summary = summarize(findings);
  lines.push(
    findings.length === 0
      ? 'OK: no findings'
      : `${summary.fail} fail, ${summary.warn} warn, ${summary.info} info`,
  );
  return lines.join('\n');
}
