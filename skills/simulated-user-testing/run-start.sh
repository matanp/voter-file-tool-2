#!/bin/bash
# Start one persona run: lock, reset vft_ust, apply the story's state, mint the persona's token, record the start,
# and print the sign-in JS (token and expected width filled in), the start URL and the filled brief.
# Usage: skills/simulated-user-testing/run-start.sh --set <set> <run-id> [--force]
#   --set     the run folder under .scratch/user-story-testing/runs/ (SKILL.md: <date>), e.g. 2026-12-01
#   --force   take the run lock even if another run holds it (only when you know that run is dead)
# Reads from .scratch/user-story-testing/prep/<US-NN>/ (frozen per-story prep, SKILL.md):
#   state.sh   optional: builds the story state after the reset; may print START_URL=<url> (US-13's invite)
#   brief.txt  optional: the brief with {screen}, {start_url}, {tab_id} and {day N} (the date N days ago)
#               left as placeholders
# Writes .scratch/user-story-testing/data/.runs/<run-id>.env, which run-finish.sh reads, and holds the run lock
# (data/.ust-run.lock) until run-finish.sh releases it.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

SET= RUN= FORCE=
while [[ $# -gt 0 ]]; do
  case $1 in
    --set) SET=${2:?--set needs a value}; shift 2 ;;
    --force) FORCE=1; shift ;;
    -h|--help) ust_help; exit 0 ;;
    -*) ust_die "unknown option $1" ;;
    *) [[ -z $RUN ]] || ust_die "one run-id only"; RUN=$1; shift ;;
  esac
done
[[ -n $SET && -n $RUN ]] || ust_die "usage: run-start.sh --set <set> <run-id> [--force]"
[[ $SET =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}(-[a-z0-9-]+)?$ ]] || ust_die "bad --set '$SET' (YYYY-MM-DD[-suffix])"
parse_run_id "$RUN"
PERSONA=$(story_field "$STORY" persona)
[[ -n $PERSONA ]] || ust_die "user-stories/$STORY.md has no persona"
PREP="$UST_PREP/$STORY"
mkdir -p "$UST_STATE" "$UST_TRACKER/runs/$SET"

# One run at a time on this machine: the reset ends every connection and deletes every session.
# noclobber makes taking the lock one step, so of two sessions starting together only one gets it.
lock_line="$RUN set=$SET started=$(date -u +%FT%TZ) pid=$$"
if [[ -n $FORCE ]]; then
  echo "$lock_line" >"$UST_LOCK"
elif ! (set -o noclobber; echo "$lock_line" >"$UST_LOCK") 2>/dev/null; then
  ust_die "another run holds the lock: $(cat "$UST_LOCK" 2>/dev/null || echo "can't read $UST_LOCK"). Finish it with run-finish.sh, or pass --force if it's dead."
fi
# On failure, release the lock only if it's still this one: a --force start may have taken it over.
trap 'rc=$?; if [[ $rc != 0 && $(cat "$UST_LOCK" 2>/dev/null) == "$lock_line" ]]; then
  rm -f "$UST_LOCK"; echo "run-start.sh: failed; lock released" >&2; fi' EXIT

n=$(docker exec vft-postgres-1 sh -c 'psql -U "$POSTGRES_USER" -d postgres -tAc "select count(*) from pg_stat_activity where datname = \$\$vft_ust\$\$ and application_name <> \$\$\$\$"' 2>/dev/null || echo "?")
[[ $n == 0 || $n == "?" ]] || echo "run-start.sh: note: $n non-server connection(s) to vft_ust (a psql somewhere?); the reset ends them" >&2

UST_RUN_LOCKED=1 "$UST_RF/reset-ust-db.sh" >&2

START_URL="$UST_BASE/?qa_agent=1&qa_run=$RUN"
if [[ -x $PREP/state.sh ]]; then
  echo "run-start.sh: applying $STORY state" >&2
  out=$(UST_LIB="$UST_SKILL/lib.sh" "$PREP/state.sh")
  u=$(sed -n 's/^START_URL=//p' <<<"$out" | tail -1)
  if [[ -n $u ]]; then
    [[ $u == "$UST_BASE"/* ]] || ust_die "state.sh START_URL '$u' isn't on $UST_BASE"
    sep='?'; [[ $u == *\?* ]] && sep='&'
    START_URL="$u${sep}qa_agent=1&qa_run=$RUN"
  fi
elif [[ -e $PREP/state.sh ]]; then
  ust_die "$PREP/state.sh isn't executable"
fi
ust_cleanup_sessions

case $PERSONA in
  Leader) TOK=$(tok_leader); WANT='{ privilegeLevel: "Leader", jurisdictions: ["ROCHESTER LD 17"] }' ;;
  Admin) TOK=$(tok_admin); WANT='{ privilegeLevel: "Admin", jurisdictions: [] }' ;;
  Invitee) TOK=$("$UST_RF/session.sh" --db vft_ust --user ust-invitee ReadAccess)
           WANT='{ privilegeLevel: "ReadAccess", jurisdictions: [] }' ;;
  *) ust_die "persona '$PERSONA' has no sign-in rule here" ;;
esac
WIDTH=1280 SCREEN="a laptop browser window, 1280×800"
[[ $VIEW == m ]] && WIDTH=390 SCREEN="a phone"

server_cwd=$(lsof -a -p "$(lsof -tiTCP:3003 -sTCP:LISTEN | head -1)" -d cwd -Fn 2>/dev/null | sed -n 's/^n//p' | head -1)
BUILD=$(served_build "$server_cwd" || echo dev)
SERVER=prod; [[ $BUILD == dev ]] && SERVER=dev
SKILL_COMMIT=$(git -C "$UST_ROOT" log -1 --format=%h -- skills/simulated-user-testing .claude/agents/ux-persona.md)
[[ -z $(git -C "$UST_ROOT" status --porcelain -- skills/simulated-user-testing .claude/agents/ux-persona.md) ]] ||
  SKILL_COMMIT="$SKILL_COMMIT+dirty"
cat >"$UST_STATE/$RUN.env" <<EOF
RUN=$RUN
SET=$SET
STORY=$STORY
MODEL=$MODEL
VIEW=$VIEW
PERSONA=$PERSONA
START=$(date -u +%FT%TZ)
START_URL=$(printf %q "$START_URL")
SERVER=$SERVER
BUILD=$BUILD
SKILL_COMMIT=$SKILL_COMMIT
EOF

cat <<EOF

== $RUN: $STORY, $PERSONA, $MODEL, $(tr dm DM <<<"$VIEW"). Server $SERVER ($BUILD), skill $SKILL_COMMIT.

== Sign in: javascript_tool in the persona tab, which must be on $UST_BASE (any page; a new tab's first URL gets
   ?qa_agent=1). Window first: D resize_window 1280 800; M resize_window 945 1017 with DevTools docked (adjust the
   width until innerWidth is 390). A wrong host or width changes nothing: fix it and run this again. Go on only on
   ok: true.

const TOK = "$TOK";
const want = $WANT;
const wantWidth = $WIDTH;
const session = () => fetch("/api/auth/session", { cache: "no-store" }).then(r => r.json());
let out;
// Host and width come before the cookie, so either can be fixed and this rerun with the same token.
if (location.host !== "ust.localhost:3003" || innerWidth !== wantWidth) {
  out = { ok: false, why: "wrong host or width, not signed in: fix it and run this again",
    host: location.host, innerWidth, wantWidth };
// The first call also lets Auth.js clear a stale cookie whose session the reset deleted.
} else if (await session() !== null) {
  out = { ok: false, why: "already signed in here: rerun run-start.sh --set $SET $RUN --force and use the JS it prints" };
} else {
  // What the last persona left behind, such as Record Search's saved mode. The start URL sets the qa tags again.
  localStorage.clear();
  sessionStorage.clear();
  document.cookie = \`authjs.session-token=\${TOK}; path=/; SameSite=Lax\`;
  const s = await session();
  // For a Leader: the (town, LD) pairs it can see in the active term.
  const r = s && want.privilegeLevel === "Leader" ? await fetch("/api/committee/roster?includeRows=false&limit=1") : null;
  const j = r && r.ok ? (await r.json()).filters.legDistricts : [];
  const got = { privilegeLevel: s?.privilegeLevel ?? null,
    jurisdictions: j.map(x => \`\${x.cityTown} LD \${x.legDistrict}\`).sort() };
  out = { ok: got.privilegeLevel === want.privilegeLevel &&
      JSON.stringify(got.jurisdictions) === JSON.stringify(want.jurisdictions),
    host: location.host, innerWidth, wantWidth, got };
}
out

== Start URL: $START_URL
EOF

if [[ -f $PREP/brief.txt ]]; then
  echo
  echo "== Brief (fill {tab_id}; send exactly this as the persona's prompt)"
  sed -e "s|{screen}|$SCREEN|g" -e "s|{start_url}|${START_URL//&/\\&}|g" "$PREP/brief.txt" | python3 -c '
import datetime, re, sys
def d(m):
    x = datetime.date.today() - datetime.timedelta(days=int(m.group(1)))
    return f"{x:%B} {x.day}, {x.year}"
print(re.sub(r"\{day (\d+)\}", d, sys.stdin.read()), end="")'
else
  echo
  echo "== No $PREP/brief.txt: write the brief from SKILL.md §2 (and freeze it there for the next run)."
fi
