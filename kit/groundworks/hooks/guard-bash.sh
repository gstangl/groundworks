#!/usr/bin/env bash
# Blocks the shell forms of irreversible actions: the ones a later session
# cannot undo. This is a guard against a confused agent, not a
# security boundary: a determined agent can evade it (an encoded string, a
# script file, another tool), so it is built to catch the slip, not the intent.
#
# Deliberately allowed, because they cannot destroy someone else's work:
# `git push --force-with-lease` and `--force-if-includes`, which refuse when the
# remote moved, and `git clean -n`, which only prints what it would delete.
# `git branch -D` is allowed only when every unique commit has an equivalent
# on another branch, which is what a verified rebase looks like. Otherwise it
# stays blocked. `main` and `master` are never force-deleted here.
# Text handed to `echo`, `printf` or a heredoc is data, not a command.
#
# Claude Code runs it as a PreToolUse hook for the Bash tool (see
# .claude/settings.json): the tool call arrives as JSON on stdin, exit 2 blocks
# the command with the reason on stderr, exit 0 lets it run. Codex has no hook
# of this kind; its sandbox and approval modes cover the same ground.
#
# Where the product is an app on a device, two more slips are caught: a store
# upload, which publishes a build that cannot be taken back and belongs to the
# release step, and a simulator or device wipe, which destroys test state that
# may be a person's. Edit the rules in the `judge_*` functions; keep the reason
# next to each.

set -f # the segments are split into words by hand; no globbing while that runs

block() {
  echo "BLOCKED by groundworks/hooks/guard-bash.sh: $1" >&2
  exit 2
}

trim() {
  local s="$1"
  while [[ $s == [[:space:]]* ]]; do s="${s#?}"; done
  while [[ $s == *[[:space:]] ]]; do s="${s%?}"; done
  printf '%s' "$s"
}

unquote() {
  local s="$1" sq=\'
  s="${s#\"}"
  s="${s%\"}"
  s="${s#$sq}"
  s="${s%$sq}"
  printf '%s' "$s"
}

# A heredoc body and a here-string are text the shell feeds to a command.
strip_data() {
  awk '
    BEGIN { q = sprintf("%c", 39); start = "<<-?[ \t]*[\"" q "]?[A-Za-z_][A-Za-z0-9_]*" }
    {
      line = $0
      if (term != "") {
        t = line
        sub(/^[ \t]+/, "", t); sub(/[ \t]+$/, "", t)
        if (t == term) term = ""
        next
      }
      sub(/<<<.*$/, "", line)
      if (match(line, start)) {
        s = substr(line, RSTART, RLENGTH)
        sub(/^<<-?[ \t]*/, "", s)
        gsub("[\"" q "]", "", s)
        term = s
        sub(/<<.*$/, "", line)
      }
      print line
    }
  '
}

# One command per line: split on ; && || | & and newlines that stand outside
# quotes, so every segment is judged as the command it is.
split_segments() {
  awk '
    BEGIN { sq = sprintf("%c", 39); dq = sprintf("%c", 34); bs = sprintf("%c", 92) }
    { buf = buf $0 "\n" }
    END {
      n = length(buf); q = ""; seg = ""
      for (i = 1; i <= n; i++) {
        c = substr(buf, i, 1)
        if (q != "") {
          if (c == bs && q == dq) { seg = seg c substr(buf, ++i, 1); continue }
          seg = seg c
          if (c == q) q = ""
          continue
        }
        if (c == sq || c == dq) { q = c; seg = seg c; continue }
        if (c == bs) { seg = seg c substr(buf, ++i, 1); continue }
        if (c == ";" || c == "&" || c == "|" || c == "\n") {
          d = substr(buf, i + 1, 1)
          if ((c == "&" && d == "&") || (c == "|" && d == "|")) i++
          print seg; seg = ""; continue
        }
        seg = seg c
      }
      print seg
    }
  '
}

# 0 when every named branch is an unmerged, unprotected backup whose unique
# commits all have an equivalent patch on some other ref. Anything uncertain
# returns 1, and the caller keeps the block.
rebased_delete_ok() {
  command -v git >/dev/null 2>&1 || return 1
  git rev-parse --is-inside-work-tree >/dev/null 2>&1 || return 1
  local current name unique other lines found wt
  current=$(git symbolic-ref --short HEAD 2>/dev/null || true)
  wt=$(git worktree list --porcelain 2>/dev/null) || return 1
  for name in "$@"; do
    [ -n "$name" ] || return 1
    git show-ref --verify --quiet "refs/heads/$name" || return 1
    [ "$name" = "$current" ] && return 1
    case "$name" in
      main | master) return 1 ;;
    esac
    if printf '%s\n' "$wt" | grep -qx "branch refs/heads/${name}"; then
      return 1
    fi
    unique=$(git rev-list --count "$name" --not --exclude="$name" --branches --remotes 2>/dev/null) || return 1
    [ "$unique" -ge 1 ] && [ "$unique" -le 30 ] || return 1
    found=1
    while IFS= read -r other; do
      [ "$other" = "$name" ] && continue
      lines=$(git cherry "$other" "$name" 2>/dev/null) || continue
      [ -n "$lines" ] || continue
      if ! printf '%s\n' "$lines" | grep -q '^+'; then
        found=0
        break
      fi
    done < <(git for-each-ref --format='%(refname:short)' refs/heads refs/remotes)
    [ "$found" -eq 0 ] || return 1
  done
  return 0
}

judge_git() {
  local rest sub args token sq=\' force=0 dry=0
  [[ $1 =~ ^[^[:space:]]*git[[:space:]]+(.*)$ ]] || return 0
  rest=$(trim "${BASH_REMATCH[1]}")

  # git keeps being git behind its global options: -C <dir>, -c k=v,
  # --git-dir=<path> and the rest stand before the subcommand.
  local with_value="^(-C|-c|--git-dir|--work-tree|--namespace|--exec-path)[[:space:]]+(\"[^\"]*\"|$sq[^$sq]*$sq|[^[:space:]]+)[[:space:]]+(.*)\$"
  local flag_only='^(--[a-z-]+=[^[:space:]]*|--[a-z-]+|-p|-P)[[:space:]]+(.*)$'
  while true; do
    if [[ $rest =~ $with_value ]]; then
      rest=$(trim "${BASH_REMATCH[3]}")
    elif [[ $rest =~ $flag_only ]]; then
      rest=$(trim "${BASH_REMATCH[2]}")
    else
      break
    fi
  done

  [[ $rest =~ ^([^[:space:]]+)[[:space:]]*(.*)$ ]] || return 0
  sub="${BASH_REMATCH[1]}"
  args="${BASH_REMATCH[2]}"

  case "$sub" in
    # Force pushes rewrite history other people hold. --force-with-lease and
    # --force-if-includes refuse when the remote moved, so they stay allowed.
    push)
      for token in $args; do
        case "$token" in
          --force-with-lease | --force-with-lease=* | --force-if-includes) ;;
          --force | --force=*)
            block "force push rewrites history other people hold; push a new commit, or use --force-with-lease"
            ;;
          +*)
            block "a leading + in a refspec forces the push and rewrites history other people hold; push a new commit instead"
            ;;
          -[a-zA-Z]*)
            case "$token" in
              *f*) block "force push rewrites history other people hold; push a new commit, or use --force-with-lease" ;;
            esac
            ;;
        esac
      done
      ;;
    # Hard resets and whole-tree checkouts discard work that may not be yours.
    reset)
      for token in $args; do
        case "$token" in
          --hard) block "git reset --hard discards uncommitted work, possibly someone else's; commit or set it aside instead" ;;
        esac
      done
      ;;
    checkout)
      for token in $args; do
        case "$token" in
          . | ./) block "git checkout of the whole tree discards every uncommitted change; name the files you own" ;;
        esac
      done
      ;;
    # git clean deletes untracked files that may belong to another session, but
    # only once a -f is not held back by a -n.
    clean)
      for token in $args; do
        case "$token" in
          --dry-run) dry=1 ;;
          --force) force=1 ;;
          --*) ;;
          -*)
            case "$token" in *n*) dry=1 ;; esac
            case "$token" in *f*) force=1 ;; esac
            ;;
        esac
      done
      if [ "$force" -eq 1 ] && [ "$dry" -eq 0 ]; then
        block "git clean -f deletes untracked files that may belong to another session; -n first shows what would go"
      fi
      ;;
    branch)
      local token force_delete=0 saw_delete=0 saw_force=0
      local names=()
      for token in $args; do
        case "$token" in
          --delete) saw_delete=1 ;;
          --force) saw_force=1 ;;
          --*) ;;
          -[a-zA-Z]*)
            case "$token" in *D*) force_delete=1 ;; esac
            case "$token" in *d*) saw_delete=1 ;; esac
            case "$token" in *f*) saw_force=1 ;; esac
            ;;
          *) names+=("$(unquote "$token")") ;;
        esac
      done
      if [ "$saw_delete" -eq 1 ] && [ "$saw_force" -eq 1 ]; then force_delete=1; fi
      if [ "$force_delete" -eq 1 ]; then
        if [ "${#names[@]}" -eq 0 ] || ! rebased_delete_ok "${names[@]}"; then
          block "git branch -D deletes a branch that is not merged. It is allowed only when git cherry shows an equivalent commit on another branch for each unique commit. That was not shown; use -d when it is merged, and do not bypass the hook."
        fi
      fi
      ;;
  esac
  return 0
}

# Recursive deletion of a root, home or parent directory is unrecoverable.
judge_rm() {
  local args token target recursive=0
  [[ $1 =~ ^[^[:space:]]*rm[[:space:]]+(.*)$ ]] || return 0
  args="${BASH_REMATCH[1]}"

  for token in $args; do
    case "$token" in
      --recursive) recursive=1 ;;
      --*) ;;
      -*) case "$token" in *r* | *R*) recursive=1 ;; esac ;;
    esac
  done
  [ "$recursive" -eq 1 ] || return 0

  for token in $args; do
    case "$token" in -*) continue ;; esac
    target=$(unquote "$token")
    # The tilde is escaped because a case pattern is tilde-expanded otherwise.
    case "$target" in
      / | /\* | \~ | \~/ | \~/\* | .. | ../ | ../\*)
        block "rm -r of /, ~ or .. is unrecoverable; delete a named directory instead"
        ;;
    esac
  done
  return 0
}

# A simulator wipe destroys every app and its data on it, which may be another
# session's test state; removing one app is the targeted form and stays allowed.
judge_simctl() {
  local rest sub target
  [[ $1 =~ ^[^[:space:]]*simctl[[:space:]]+(.*)$ ]] || return 0
  rest=$(trim "${BASH_REMATCH[1]}")
  sub="${rest%%[[:space:]]*}"
  target=$(trim "${rest#"$sub"}")
  target="${target%%[[:space:]]*}"
  case "$sub" in
    erase) block "simctl erase wipes every app and its data on the simulator, possibly another session's test state; simctl uninstall removes one app" ;;
    delete)
      [ "$target" = "unavailable" ] || block "simctl delete removes the simulator with everything installed on it; only 'delete unavailable' loses nothing"
      ;;
  esac
  return 0
}

# A store upload publishes a build other people can install and cannot be taken
# back: it is a release step and runs through groundworks-release on the
# owner's yes, never as a side effect of a build command.
judge_altool() {
  local token
  [[ $1 =~ ^[^[:space:]]*altool[[:space:]]+(.*)$ ]] || return 0
  for token in ${BASH_REMATCH[1]}; do
    case "$token" in
      --upload-app | --upload-package)
        block "altool $token publishes a build to App Store Connect; a store upload is a release step that runs through groundworks-release on the owner's yes"
        ;;
    esac
  done
  return 0
}

judge_fastlane() {
  local rest sub next
  [[ $1 =~ ^[^[:space:]]*fastlane[[:space:]]+(.*)$ ]] || return 0
  rest=$(trim "${BASH_REMATCH[1]}")
  while [[ $rest == -* ]]; do rest=$(trim "${rest#*[[:space:]]}"); done
  sub="${rest%%[[:space:]]*}"
  next=$(trim "${rest#"$sub"}")
  next="${next%%[[:space:]]*}"
  case "$sub" in
    deliver | supply | upload_to_app_store | upload_to_testflight | upload_to_play_store)
      block "fastlane $sub publishes a build to a store; a store upload is a release step that runs through groundworks-release on the owner's yes"
      ;;
    pilot)
      case "$next" in
        upload | distribute) block "fastlane pilot $next publishes a build to TestFlight; a store upload is a release step that runs through groundworks-release on the owner's yes" ;;
      esac
      ;;
  esac
  return 0
}

# Removing an app from a device takes its data with it, which on a person's
# phone is their test state; `adb install -r` replaces the app and keeps it.
judge_adb() {
  local rest sub
  [[ $1 =~ ^[^[:space:]]*adb[[:space:]]+(.*)$ ]] || return 0
  rest=$(trim "${BASH_REMATCH[1]}")
  # Global options select the device; -s, -t, -H, -P and -L take a value.
  while [[ $rest == -* ]]; do
    case "${rest%%[[:space:]]*}" in
      -s | -t | -H | -P | -L) rest=$(trim "${rest#*[[:space:]]}") ;;
    esac
    rest=$(trim "${rest#*[[:space:]]}")
  done
  sub="${rest%%[[:space:]]*}"
  case "$sub" in
    uninstall) block "adb uninstall removes the app and its data from the device, possibly a person's test state; adb install -r replaces the app and keeps the data" ;;
    shell)
      if [[ $rest =~ (^|[[:space:]])pm[[:space:]]+(clear|uninstall)([[:space:]]|$) ]]; then
        block "adb shell pm ${BASH_REMATCH[2]} removes an app's data from the device, possibly a person's test state; adb install -r keeps it"
      fi
      ;;
  esac
  return 0
}

judge() {
  local seg first
  seg=$(trim "$1")
  [ -z "$seg" ] && return 0

  # Prefixes that do not change which command runs. `xcrun` and `bundle exec`
  # only locate the tool that follows.
  local prefix='^([{(!]|if|then|elif|else|do|while|until|sudo|command|nohup|time|exec|xcrun|[A-Za-z_][A-Za-z0-9_]*=[^[:space:]]*)[[:space:]]+(.*)$'
  local bundler='^bundle[[:space:]]+exec[[:space:]]+(.*)$'
  while true; do
    if [[ $seg =~ $prefix ]]; then seg=$(trim "${BASH_REMATCH[2]}")
    elif [[ $seg =~ $bundler ]]; then seg=$(trim "${BASH_REMATCH[1]}")
    else break
    fi
  done

  first="${seg%%[[:space:]]*}"
  case "${first##*/}" in
    echo | printf | :) return 0 ;; # their arguments are text, not commands
    git) judge_git "$seg" ;;
    rm) judge_rm "$seg" ;;
    simctl) judge_simctl "$seg" ;;
    altool) judge_altool "$seg" ;;
    fastlane) judge_fastlane "$seg" ;;
    adb) judge_adb "$seg" ;;
  esac
  return 0
}

INPUT=$(cat)
CMD=$(printf '%s' "$INPUT" | node -e 'let d="";process.stdin.on("data",c=>d+=c).on("end",()=>{try{process.stdout.write(JSON.parse(d).tool_input?.command??"")}catch{}})' 2>/dev/null) || exit 0
[ -z "$CMD" ] && exit 0

SEGMENTS=$(printf '%s\n' "$CMD" | strip_data | split_segments)
while IFS= read -r segment; do
  judge "$segment"
done <<EOF
$SEGMENTS
EOF

exit 0
