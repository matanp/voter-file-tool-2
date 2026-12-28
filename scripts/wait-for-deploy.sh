#!/usr/bin/env bash
# Wait until production, or the report server, runs a commit or a later commit that contains it.
#
# Usage: scripts/wait-for-deploy.sh <sha> [--report-server] [--timeout SECONDS] [--interval SECONDS]
#   Run it from any checkout of this repo. Defaults: --timeout 1200, --interval 20.
#   A deploy usually takes 3-5 minutes. --timeout 0 checks once.
#
# The live commit is the sentry-release value in the home page's HTML, so this reports what production serves,
# not only what was built. The commit's Vercel status is read only to stop early when the build failed.
#
# With --report-server, the live commit is the one the report server's /version returns. That server is deployed by hand
# (pnpm deploy:report-server) and is down while it builds, so failed reads don't end the wait early, and there is no
# Vercel status to read.
#
# Prints progress when something changes, then two lines:
#   live_sha: <last full sha read, or "unknown">
#   result: live | build-failed | timed-out | unreadable
# Exit codes: 0 live, 2 bad arguments or unknown commit, 3 build failed (never with --report-server), 4 timed out,
#   5 live commit unreadable.
set -uo pipefail

URL=https://opensourcepolitics.online/
REPORT_SERVER_URL=https://reports.opensourcepolitics.online/version
REPO=matanp/voter-file-tool-2
MAX_UNREADABLE=5 # polls in a row

usage() { sed -n '2,/^set /p' "$0" | sed '$d; s/^# \{0,1\}//'; }
die() { echo "wait-for-deploy: $*" >&2; exit 2; }

sha="" timeout=1200 interval=20 report_server=""
while [ $# -gt 0 ]; do
  case $1 in
    -h|--help) usage; exit 0 ;;
    --timeout) timeout=${2-}; shift 2 || die "--timeout needs a value" ;;
    --interval) interval=${2-}; shift 2 || die "--interval needs a value" ;;
    --report-server) report_server=1; shift ;;
    -*) die "unknown option $1" ;;
    *) [ -z "$sha" ] || die "give one commit"; sha=$1; shift ;;
  esac
done
[ -n "$sha" ] || { usage >&2; exit 2; }
[[ $timeout =~ ^(0|[1-9][0-9]*)$ ]] || die "--timeout must be a whole number of seconds"
[[ $interval =~ ^[1-9][0-9]*$ ]] || die "--interval must be a positive whole number of seconds"

target=production url=$URL pattern='sentry-release=([0-9a-f]{40})'
if [ -n "$report_server" ]; then
  target="the report server" url=$REPORT_SERVER_URL pattern='"commit":"([0-9a-f]{40})"'
fi

fetch_main() { git fetch -q origin main || echo "warning: git fetch origin main failed; using what is already here"; }
is_ancestor() { git merge-base --is-ancestor "$1" "$2" 2>/dev/null; }

read_live_sha() {
  local body
  body=$(curl -fsSL --max-time 20 "$url" 2>/dev/null) || return 1
  [[ $body =~ $pattern ]] && echo "${BASH_REMATCH[1]}"
}

# success, pending, failure, error, none (no status yet) or unknown (GitHub did not answer).
vercel_state() {
  local state # captured, because gh prints an HTTP error's body to stdout
  state=$(gh api "repos/$REPO/commits/$1/status" \
    --jq '[.statuses[] | select(.context == "Vercel") | .state][0] // "none"' 2>/dev/null) || state=unknown
  echo "$state"
}
failed() { [ "$1" = failure ] || [ "$1" = error ]; }

# True when $sha's build failed and no later commit on main can still bring it live.
build_is_dead() {
  failed "$(vercel_state "$sha")" || return 1
  fetch_main
  is_ancestor "$sha" origin/main || return 0
  local tip later state
  tip=$(git rev-parse origin/main)
  for later in $(git rev-list --first-parent "$sha..$tip"); do
    is_ancestor "$sha" "$later" || continue
    state=$(vercel_state "$later")
    failed "$state" && continue
    # Only the last commit of a push gets a status, so "none" is a build still to come only at the tip.
    [ "$state" = none ] && [ "$later" != "$tip" ] && continue
    return 1
  done
  return 0
}

finish() { echo "live_sha: ${shown:-unknown}"; echo "result: $1"; exit "$2"; }

git rev-parse --git-dir > /dev/null 2>&1 || die "run this inside a checkout of $REPO"
fetch_main
full=$(git rev-parse --verify -q "$sha^{commit}") || die "commit $sha is not in this checkout, even after fetching main"
sha=$full
is_ancestor "$sha" origin/main ||
  echo "warning: $sha is not on origin/main, so $target will not run it until it is merged"

echo "waiting for $sha (up to ${timeout}s)"
shown="" unreadable=0
while :; do
  if live=$(read_live_sha); then
    unreadable=0
    [ "$live" = "$shown" ] || echo "[${SECONDS}s] $target runs $live"
    shown=$live
    git cat-file -e "$live^{commit}" 2>/dev/null || fetch_main
    is_ancestor "$sha" "$live" && finish live 0
  else
    unreadable=$((unreadable + 1))
    echo "[${SECONDS}s] could not read the live commit from $url ($unreadable in a row)"
    [ -n "$report_server" ] || [ "$unreadable" -lt "$MAX_UNREADABLE" ] || finish unreadable 5
  fi

  if [ -z "$report_server" ] && build_is_dead; then
    echo "The Vercel build of $sha failed, and no later commit on main is building."
    finish build-failed 3
  fi

  left=$((timeout - SECONDS))
  if [ "$left" -le 0 ]; then
    # Several failed reads in a row mean the server is down, which an older commit read earlier would hide.
    [ -n "$shown" ] && [ "$unreadable" -lt "$MAX_UNREADABLE" ] || finish unreadable 5
    if [ -n "$report_server" ]; then
      echo "The report server did not run $sha within ${timeout}s. Has it been deployed?"
    else
      echo "Production did not serve $sha within ${timeout}s. Vercel status of that commit: $(vercel_state "$sha")."
    fi
    finish timed-out 4
  fi
  sleep $((left < interval ? left : interval))
done
