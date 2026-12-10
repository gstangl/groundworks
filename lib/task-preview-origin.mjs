import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export function previewOrigin(directory, task = undefined) {
  function git(args) {
    try {
      return execFileSync('git', args, {
        cwd: directory, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'],
      }).trimEnd();
    } catch { return ''; }
  }
  const [gitDir, commonDir] = git(['rev-parse', '--path-format=absolute', '--git-dir', '--git-common-dir']).split('\n');
  if (!gitDir || !commonDir) return null;
  const branch = git(['symbolic-ref', '--quiet', '--short', 'HEAD']) || null;
  const name = branch ?? git(['rev-parse', '--short', 'HEAD']);
  if (gitDir !== commonDir) return { kind: 'worktree', branch, label: `Worktree ${task || name}` };
  const defaultBranch = git(['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD']).replace(/^origin\//, '') || 'main';
  if (branch === defaultBranch) return { kind: 'main', branch, label: branch };
  return { kind: 'branch', branch, label: branch ? `Branch ${branch}` : `Detached ${name}` };
}

export function previewOriginScript(origin) {
  const { kind, label } = origin;
  const data = JSON.stringify({ kind, prefix: `[${label}]` }).replace(/</g, '\\u003c');
  return `{
    const { kind, prefix } = ${data};
    function markOrigin() {
      document.documentElement.dataset.groundworksPreviewOrigin = kind;
      const title = document.title;
      if (title !== prefix && !title.startsWith(prefix + ' ')) {
        document.title = title ? prefix + ' ' + title : prefix;
      }
    }
    markOrigin();
    new MutationObserver(markOrigin).observe(document.head, {
      childList: true, subtree: true, characterData: true
    });
    document.addEventListener('astro:after-swap', markOrigin);
  }`;
}

export function astroPreviewOrigin() {
  return {
    name: 'groundworks:preview-origin',
    hooks: {
      'astro:config:setup'({ command, config, injectScript }) {
        if (command !== 'dev') return;
        const origin = previewOrigin(fileURLToPath(config.root), process.env.GROUNDWORKS_TASK_ID);
        if (origin) injectScript('page', previewOriginScript(origin));
      },
    },
  };
}
