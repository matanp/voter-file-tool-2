# Shared by the smoke tests: checks the database they were given, makes a temporary folder for everything they write, and
# reports results. Source it; don't run it.
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
source "$HERE/lib.sh"

case ${1:-} in -h | --help) show_help; exit 0 ;; esac
[[ ${POSTGRES_PRISMA_URL:-} =~ /[A-Za-z0-9_]+_test$ && -n ${LOCAL_PG_CONTAINER:-} ]] ||
  die "Set LOCAL_PG_CONTAINER, and POSTGRES_PRISMA_URL to a database whose name ends in _test."

WORK=$(cd "$(mktemp -d)" && pwd -P)
SLEEPERS=()
cleanup() {
  [[ ${#SLEEPERS[@]} -eq 0 ]] || kill "${SLEEPERS[@]}" 2>/dev/null || true
  rm -rf "$WORK"
}
trap cleanup EXIT
unset LOCAL_BACKUP_DIR LOCAL_FILES_DIR LOCAL_APP_PORT LOCAL_REPORT_PORT LOCAL_STORAGE_PORT
export XDG_STATE_HOME=$WORK/locks
export LOCAL_DATA_DIR="$WORK/Some data" LOCAL_STATE_DIR=$WORK/state LOCAL_SETTINGS_FILE=$WORK/settings.env
: >"$LOCAL_SETTINGS_FILE"
load_settings
load_database
ensure_postgres

OUTPUT=$WORK/output
: >"$OUTPUT"
CASE=
begin() { CASE=$1; echo "- $1"; }
fail() { echo "FAILED: $CASE: $*" >&2; echo "--- output so far" >&2; tail -n 20 "$OUTPUT" >&2; exit 1; }
# run CODE COMMAND...: run a command from HERE, expecting that exit code. Its output goes in LAST.
run() {
  local want=$1 got=0
  shift
  LAST=$("$HERE/$1" "${@:2}" 2>&1) || got=$?
  printf '%s\n' "$LAST" >>"$OUTPUT"
  [[ $got == "$want" ]] || fail "$1 exited with $got instead of $want"
}
equal() { [[ $1 == "$2" ]] || fail "$3: got '$1', expected '$2'"; }
says() { [[ $LAST == *"$1"* ]] || fail "the output doesn't say '$1'"; }
count() { list_backups "${1:-}" | wc -l | tr -d ' '; }
newest() { list_backups "${1:-}" | head -n 1; }
