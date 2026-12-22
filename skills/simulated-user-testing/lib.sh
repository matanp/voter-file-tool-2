# Shared helpers for simulated-user-testing scripts (bash only: it needs BASH_SOURCE). Source it; don't run it:
#   source "$(git rev-parse --show-toplevel)/skills/simulated-user-testing/lib.sh"
# Story state scripts (.scratch/user-story-testing/prep/US-NN/state.sh) and checks (check.sh) source it too.
# LOCAL DB ONLY: every query goes to vft_ust in vft-postgres-1.

UST_ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)
UST_SKILL="$UST_ROOT/skills/simulated-user-testing"
UST_RF="$UST_ROOT/apps/frontend/.claude/skills/run-frontend"
UST_TRACKER="$UST_ROOT/.scratch/user-story-testing"
UST_PREP="$UST_TRACKER/prep"
# Run state and the run lock live in the tracker's ignored data/ folder: every worktree shares .scratch, so the lock
# covers every session on this machine.
UST_STATE="$UST_TRACKER/data/.runs"
UST_LOCK="$UST_TRACKER/data/.ust-run.lock"
UST_API=http://127.0.0.1:3003          # curl: the server binds 127.0.0.1
UST_BASE=http://ust.localhost:3003     # the browser: never localhost (SKILL.md, Sign in)
UST_DB=vft_ust

ust_die() { echo "${0##*/}: $*" >&2; exit 1; }

# ust_help: print the running script's header comment, for --help.
ust_help() { awk 'NR > 1 { if (!/^#/) exit; sub(/^# ?/, ""); print }' "$0"; }

# q: run SQL from stdin on vft_ust, space-separated rows, no headers. q <<'SQL' ... SQL
q() { docker exec -i vft-postgres-1 sh -c 'psql -U "$POSTGRES_USER" -d vft_ust -X -q -tA -F " " -v ON_ERROR_STOP=1'; }

# post TOKEN PATH JSON: POST as that session; prints the body, fails on a non-2xx.
post() {
  local out code
  out=$(curl -s -w '\n%{http_code}' -X POST "$UST_API$2" -H 'content-type: application/json' \
    -H "cookie: authjs.session-token=$1" -d "$3")
  code=${out##*$'\n'}
  [[ $code == 2* ]] || ust_die "POST $2 -> $code: ${out%$'\n'*}"
  echo "POST $2 -> $code" >&2
  echo "${out%$'\n'*}"
}

# get TOKEN PATH: GET as that session; prints the body, fails on a non-2xx.
get() {
  local out code
  out=$(curl -s -w '\n%{http_code}' "$UST_API$2" -H "cookie: authjs.session-token=$1")
  code=${out##*$'\n'}
  [[ $code == 2* ]] || ust_die "GET $2 -> $code: ${out%$'\n'*}"
  echo "${out%$'\n'*}"
}

# served_build CWD: the stamp of the serve.sh --prod build that :3003 is serving from CWD (apps/frontend), or fail. Asks the
# server for a file under the build's own BUILD_ID, which `next dev` doesn't serve: a dev server has the same process
# title, and an old build's stamp stays on disk.
served_build() {
  local d id
  for d in "$1"/.next-*/; do
    [[ -f $d/BUILD_ID && -f $d/ust-build.txt ]] || continue
    id=$(cat "$d/BUILD_ID")
    if [[ $(curl -s -o /dev/null --max-time 15 -w '%{http_code}' "$UST_API/_next/static/$id/_buildManifest.js") == 200 ]]; then
      cat "$d/ust-build.txt"
      return 0
    fi
  done
  return 1
}

# active_term: id of the active CommitteeTerm.
active_term() { echo 'select id from "CommitteeTerm" where "isActive" limit 1;' | q; }

# mid VOTER_ID STATUS [CITY_TOWN] [LEG_DISTRICT]: the active term's membership id for that voter and status in that
# committee area (default ROCHESTER LD 17). Fails unless exactly one row matches.
mid() {
  local ids
  ids=$(q <<SQL
select m.id from "CommitteeMembership" m
  join "CommitteeList" cl on cl.id = m."committeeListId"
  join "CommitteeTerm" t on t.id = m."termId" and t."isActive"
  where cl."cityTown" = '${3:-ROCHESTER}' and cl."legDistrict" = ${4:-17}
    and m."voterRecordId" = '$1' and m.status = '$2';
SQL
  )
  [[ -n $ids && $ids != *$'\n'* ]] || ust_die "mid $1 $2: expected one active-term membership, got '${ids//$'\n'/ }'"
  echo "$ids"
}

# Tokens for the story personas' users (SKILL.md, Sign in). Each call mints a new session.
tok_leader() { "$UST_RF/session.sh" --db vft_ust --jurisdiction "ROCHESTER 17" Leader; }
tok_admin() { "$UST_RF/session.sh" --db vft_ust --user local-admin Admin; }
ust_cleanup_sessions() { "$UST_RF/session.sh" --db vft_ust --cleanup 2>/dev/null; }

# day N: the local date N days ago (YYYY-MM-DD). State scripts use it instead of fixed dates, so a story's "last night"
# or "this month" stays true whenever it runs.
day() { python3 -c 'import datetime,sys; print(datetime.date.today() - datetime.timedelta(days=int(sys.argv[1])))' "$1"; }

# parse_run_id RUN_ID: sets STORY (US-NN), MODEL, VIEW (d|m). Run-ids: us<NN>-<model>-<d|m>[-<tag>],
# e.g. us01-sonnet-m, us04-sonnet-d-assisted.
parse_run_id() {
  [[ $1 =~ ^us([0-9]{2})-(sonnet|opus|haiku)-(d|m)(-[a-z0-9]+)?$ ]] ||
    ust_die "bad run-id '$1' (us<NN>-<sonnet|opus|haiku>-<d|m>[-tag])"
  STORY="US-${BASH_REMATCH[1]}" MODEL=${BASH_REMATCH[2]} VIEW=${BASH_REMATCH[3]} TAG=${BASH_REMATCH[4]#-}
}

# story_field US-NN KEY: a value from the story file's front matter.
story_field() {
  awk -v k="$2" 'NR == 1 && $0 != "---" {exit} NR > 1 && $0 == "---" {exit}
    NR > 1 { i = index($0, ":"); if (substr($0, 1, i - 1) == k) { v = substr($0, i + 1); sub(/^ +/, "", v); print v } }' \
    "$UST_ROOT/user-stories/$1.md"
}
