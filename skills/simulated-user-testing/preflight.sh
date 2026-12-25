#!/bin/bash
# Check a session can run personas, in its first minute. Stops at the first failure.
# Usage: skills/simulated-user-testing/preflight.sh [run-id ...]
#   run-ids: the batch planned for this session (us01-sonnet-d us01-sonnet-m ...). Used only to say whether DevTools
#   has to be docked (any -m run) and to check each story has its frozen prep.
# Checks, in order:
#   1. PostHog query access: this Claude session was started with the PostHog plugin on (`claude-with ph ch`),
#      and Claude in Chrome, which the persona needs
#   2. ux-persona is defined (.claude/agents/ux-persona.md)
#   3. :3003 answers /api/auth/session with null, from a production build whose stamp matches its checkout
#      and vft_ust has every migration of that checkout
#   4. :3003's next-server RSS is under $RSS_MAX_MB (default 3000)
#   5. :8081 (report server) answers HTTP
#   6. rclone on :9100 serves :3003's origin, so the stack was started with --local-storage
#   7. each story in the batch has prep/US-NN/expert.md with the frozen fields
# The PostHog check reads the session's command line. It can't see the tool list, so also confirm the PostHog
# `execute-sql` tool loads (ToolSearch "execute-sql") before the first run.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
RSS_MAX_MB=${RSS_MAX_MB:-3000}
fail() { echo "preflight: FAIL: $*" >&2; exit 1; }
ok() { echo "preflight: ok: $*"; }

M=
STORIES=()
for r in "$@"; do
  parse_run_id "$r"
  [[ $VIEW == m ]] && M=1
  [[ " ${STORIES[*]-} " == *" $STORY "* ]] || STORIES+=("$STORY")
done

echo "Session prerequisites:"
echo "  - started with \`claude-with ph ch\` (PostHog and Chrome on), from the repo root"
if [[ -n $M ]]; then
  echo "  - DevTools docked in the persona tab: YES, before the first M run (the batch has M runs). Do every D run"
  echo "    first, then dock once and do every M run."
else
  echo "  - DevTools docked: no (no M runs in this batch)"
fi
echo

# 1. PostHog plugin: on or off in the session's --settings, else in the settings files, where the later one wins.
p=$PPID found= chrome=
for f in "$HOME/.claude/settings.json" "$UST_ROOT/.claude/settings.json" "$UST_ROOT/.claude/settings.local.json"; do
  [[ -f $f ]] || continue
  v=$(jq -r '[.enabledPlugins // {} | to_entries[] | select(.key | startswith("posthog@")) | .value == true]
    | if length == 0 then "" else any end' "$f" 2>/dev/null || true)
  [[ -z $v ]] || found=$v
done
for _ in 1 2 3 4 5 6 7 8; do
  line=$(ps -ww -o ppid=,command= -p "$p" 2>/dev/null) || break
  cmd=${line#*[0-9] }
  if [[ $cmd =~ (^|/)claude( |$) ]]; then
    if [[ $cmd =~ \"posthog@[^\"]*\"[[:space:]]*:[[:space:]]*(true|false) ]]; then found=${BASH_REMATCH[1]}; fi
    [[ " $cmd " == *" --chrome "* ]] && chrome=1
    break
  fi
  p=$(awk '{print $1}' <<<"$line")
  [[ $p -gt 1 ]] || break
done
[[ $found == true ]] || fail "this session wasn't started with the PostHog plugin. Quit and start it with \`claude-with ph ch\`
  (run files' PostHog rows need its execute-sql)."
ok "PostHog plugin on for this session (confirm with ToolSearch \"execute-sql\")"

# /chrome turns Chrome on mid-session, which the command line doesn't show, so this one only warns.
if [[ -n $chrome ]]; then ok "Chrome on for this session"
else echo "preflight: WARN: session not started with --chrome. Run /chrome, and check the claude-in-chrome tools load."; fi

# 2. Persona agent.
[[ -f $UST_ROOT/.claude/agents/ux-persona.md ]] || fail "no .claude/agents/ux-persona.md in $UST_ROOT"
ok "ux-persona defined (the session must have started after it existed, from this checkout)"

# 3. Frontend on :3003, prod build, current.
pid=$(lsof -tiTCP:3003 -sTCP:LISTEN 2>/dev/null | head -1 || true)
[[ -n $pid ]] || fail "nothing listens on :3003. Start the stack (SKILL.md §0):
  apps/frontend/.claude/skills/run-frontend/serve.sh --prod --db vft_ust --port 3003 --host ust.localhost --with-report-server --local-storage"
body=$(curl -s --max-time 15 "$UST_API/api/auth/session" || true)
[[ $body == null ]] || fail ":3003 /api/auth/session returned '${body:0:80}', expected null (wrong server, or a stale cookie session?)"
cwd=$(lsof -a -p "$pid" -d cwd -Fn 2>/dev/null | sed -n 's/^n//p' | head -1)
[[ -n $cwd ]] || fail "can't find the :3003 server's directory (pid $pid)"
have=$(served_build "$cwd") ||
  fail ":3003 (pid $pid, $cwd) isn't serving a serve.sh --prod build. If it's yours, stop it (kill $pid) and start the stack with --prod."
want=$("$cwd/.claude/skills/run-frontend/build-stamp.sh")
[[ $have == "$want" ]] || fail "stale build: :3003 serves $have but $cwd is at $want. Restart the stack (serve.sh --prod rebuilds)."
ok ":3003 prod build $have matches $cwd"

# The served code and vft_ust must agree on the schema: every migration in the served checkout is applied.
applied=$(echo 'select migration_name from _prisma_migrations where finished_at is not null and rolled_back_at is null;' | q)
for m in "$cwd"/prisma/migrations/*/; do
  m=$(basename "$m")
  grep -qx "$m" <<<"$applied" || fail "vft_ust lacks migration $m. Run apps/frontend/.claude/skills/run-frontend/reset-ust-db.sh --rebuild-base from the served checkout."
done
ok "vft_ust has every migration in $cwd"

# 4. Memory.
rss=$(( $(ps -o rss= -p "$pid") / 1024 ))
(( rss < RSS_MAX_MB )) || fail ":3003 next-server RSS is ${rss} MB (limit ${RSS_MAX_MB}). Restart the stack."
ok ":3003 RSS ${rss} MB"

# 5. Report server: any HTTP answer means it's up (it has no health route; / is a 404).
code=$(curl -s -o /dev/null --max-time 10 -w '%{http_code}' http://127.0.0.1:8081/ || true)
[[ $code =~ ^[1-5][0-9][0-9]$ ]] || fail "report server :8081 doesn't answer (curl code '$code'); see \$TMPDIR/run-frontend-report-8081.log"
ok "report server :8081 answers"

# 6. Local storage: without it the runs' reports and letters go to the shared R2 dev bucket.
# Another stack's rclone can hold :9100, so check whose origin it allows. One left behind by a killed serve.sh has
# parent 1, and says nothing about the stack running now.
pid=$(lsof -a -c rclone -tiTCP:9100 -sTCP:LISTEN 2>/dev/null | head -1 || true)
[[ -n $pid && " $(ps -ww -o args= -p "$pid") " == *" --allow-origin $UST_BASE "* && $(ps -o ppid= -p "$pid") -ne 1 ]] ||
  fail "no rclone for $UST_BASE on :9100. Restart the stack with --local-storage (SKILL.md §0)."
ok "local storage :9100"

# 7. Frozen prep for each story.
for s in ${STORIES[@]+"${STORIES[@]}"}; do
  e="$UST_PREP/$s/expert.md"
  [[ -f $e ]] || fail "$s has no frozen prep ($e). Write it first (skills/simulated-user-testing/prep-template.md)."
  for k in expert_clicks goal_rule criteria fixture_checklist; do
    grep -q "^$k:" "$e" || fail "$e has no '$k:' in its front matter"
  done
  ok "$s prep present"
done
echo "preflight: all checks passed"
