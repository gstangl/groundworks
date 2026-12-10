import { readFileSync } from 'node:fs';

// Named *.localhost hosts are the Portless destinations. The raw development
// server can appear in diagnostic commands, but must not be offered as a URL.
const loopback = /(?<![\w.\[\]-])(?:localhost|127(?:\.\d{1,3}){3}|0\.0\.0\.0|\[::1\]):\d+(?![\w-])/i;
const addressOnly = /^(?:https?:\/\/)?(?:localhost|127(?:\.\d{1,3}){3}|0\.0\.0\.0|\[::1\]):\d+\S*$/i;

function offersBareLoopback(markdown) {
  let fence;
  for (const line of markdown.split(/\r?\n/)) {
    const marker = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
    if (fence) {
      if (marker && marker[1][0] === fence[0] && marker[1].length >= fence.length && !marker[2].trim()) fence = undefined;
      continue;
    }
    if (marker && !(marker[1][0] === '`' && marker[2].includes('`'))) {
      fence = marker[1];
      continue;
    }
    const prose = line.replace(/(`+)(.*?)\1/g, (code, _ticks, contents) => addressOnly.test(contents.trim()) ? code : ' ');
    if (loopback.test(prose)) return true;
  }
  return false;
}

if (offersBareLoopback(readFileSync(0, 'utf8'))) {
  console.error('Preview handoff contains a bare loopback port. Report the failed Portless route or give its verified named URL.');
  process.exitCode = 2;
}
