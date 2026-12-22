#!/bin/bash
# Keep the watcher attached to the invoking session, including after an upgrade.
set -euo pipefail
TARGET="$(readlink "$0" || printf '%s' "$0")"
HERE="$(cd "$(dirname "$TARGET")" && pwd)"
STATE="$HOME/.local/state/groundworks-nudge/setup/installation.json"
if [ "${1:-}" = watch ] && [ -f "$STATE" ] && grep -Fq '"source":"homebrew"' "$STATE" && command -v groundworks >/dev/null; then
  exec groundworks nudge "$@"
fi
exec node "$HERE/groundworks-nudge.mjs" "$@"
