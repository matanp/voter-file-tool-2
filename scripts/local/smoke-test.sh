#!/bin/bash
# Tests for scripts/local/, on made-up data. Writes to and restores over the database it's given.
#
#   POSTGRES_PRISMA_URL=postgresql://postgres:postgres@localhost:5432/scripts_local_test \
#     LOCAL_PG_CONTAINER=<container> scripts/local/smoke-test.sh
#
# The database's name must end in _test. It has to be new, with the app's migrations applied and nothing else.
# `start` isn't covered beyond what it refuses and a build that's cut off: building the app takes minutes.
set -euo pipefail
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
# run CODE COMMAND...: run a command from this folder, expecting that exit code. Its output goes in LAST.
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

begin "backup and restore bring back a changed row, a deleted one and the avi schema"
SURNAME=Zzyzxworth
query "insert into \"VoterRecord\" (\"VRCNUM\", \"lastName\", \"latestRecordEntryYear\", \"latestRecordEntryNumber\")
  values ('T1', '$SURNAME', 2026, 1), ('T2', '$SURNAME', 2026, 1)"
query "create schema avi; create table avi.note (id int primary key, body text); insert into avi.note values (1, 'before')"
STATE_SQL="select (select string_agg(\"VRCNUM\" || \"lastName\", ',' order by \"VRCNUM\") from \"VoterRecord\")
  || (select body from avi.note)"
BEFORE=$(query "$STATE_SQL")
MIGRATION=$(latest_migration)
run 0 backup --undo "Before the test's change"
UNDO=$(newest undo)
equal "$(backup_info "$UNDO" label)" "Before the test's change" label
equal "$(backup_info "$UNDO" commit)" "$(git -C "$ROOT" rev-parse HEAD)" commit
equal "$(backup_info "$UNDO" migration)" "$MIGRATION" migration
query "update \"VoterRecord\" set \"lastName\" = 'Changed' where \"VRCNUM\" = 'T1';
  delete from \"VoterRecord\" where \"VRCNUM\" = 'T2'; update avi.note set body = 'after';
  create table public.added_later (id int); create schema added_later"
run 2 restore "$UNDO"
says "Nothing has changed yet"
[[ $(query "$STATE_SQL") != "$BEFORE" ]] || fail "restore without --yes changed the database"
run 0 restore "$UNDO" --yes
equal "$(query "$STATE_SQL")" "$BEFORE" "rows after the restore"
equal "$(query "select count(*) from pg_namespace n left join pg_class c on c.relnamespace = n.oid
  where nspname = 'added_later' or relname = 'added_later'")" 0 "things added after the backup"

begin "a restored database backs up and restores again"
run 0 backup --undo "Second round"
run 0 restore "$(newest undo)" --yes
equal "$(query "$STATE_SQL")" "$BEFORE" "rows after the second restore"

begin "a restore that fails partway changes nothing"
BAD=2020-01-01T00-00-00Z-undo
mkdir "$LOCAL_BACKUP_DIR/$BAD"
sed 's/^taken: .*/taken: 1577836800/' "$LOCAL_BACKUP_DIR/$UNDO/info" >"$LOCAL_BACKUP_DIR/$BAD/info"
head -c 20000 "$LOCAL_BACKUP_DIR/$UNDO/database.dump" >"$LOCAL_BACKUP_DIR/$BAD/database.dump"
run 1 restore "$BAD" --yes
says "can't be read"
# This one reads fine, but putting it back fails after everything was dropped: it has a table and not its schema.
query "create schema bad; create table bad.t (id int); insert into bad.t values (1)"
docker exec "$LOCAL_PG_CONTAINER" bash -c 'pg_dump -Fc -U "$1" -d "$2" --table "bad.*"' _ "$PG_SUPERUSER" \
  "$DATABASE_NAME" >"$LOCAL_BACKUP_DIR/$BAD/database.dump"
query "drop table bad.t; drop schema bad"
run 1 restore "$BAD" --yes
says "still as it was"
equal "$(query "$STATE_SQL")" "$BEFORE" "rows after the failed restores"
rm -rf "${LOCAL_BACKUP_DIR:?}/$BAD"

begin "an error that quotes a voter's row stays out of the output, and only the owner can read the files"
query "create function avi.allowed(text) returns boolean language sql immutable as 'select true';
  create table avi.quoted (name text check (avi.allowed(name))); insert into avi.quoted values ('$SURNAME');
  create or replace function avi.allowed(text) returns boolean language plpgsql immutable as
    'begin raise exception ''quoted row: %'', \$1; end'"
run 0 backup --undo "Breaks a rule when it's put back"
QUOTED=$(newest undo)
run 1 restore "$QUOTED" --yes
[[ $LAST != *"$SURNAME"* ]] || fail "the output quotes the row"
says "still as it was"
grep -q quoted "$LOGS/restore.log" || fail "the restore failed for another reason"
equal "$(find "$LOCAL_STATE_DIR" "$LOCAL_BACKUP_DIR" -maxdepth 0 -perm 700 | wc -l | tr -d ' ')" 2 "private folders"
equal "$(find "$LOCAL_BACKUP_DIR" -type f ! -perm 600 | wc -l | tr -d ' ')" 0 "backup files others can read"
query "drop table avi.quoted; drop function avi.allowed(text)"
rm -rf "${LOCAL_BACKUP_DIR:?}/$QUOTED"

begin "a failed backup keeps the earlier ones and leaves nothing behind"
HAD=$(count)
mkdir "$LOCAL_BACKUP_DIR/.unfinished-from-a-killed-backup"
mkdir "$WORK/bin"
REAL_DOCKER=$(command -v docker)
printf '#!/bin/bash\n[[ "$*" != *pg_dump* ]] || { echo half; echo "%s" >&2; exit 1; }\nexec "%s" "$@"\n' \
  "$SURNAME" "$REAL_DOCKER" >"$WORK/bin/docker"
chmod +x "$WORK/bin/docker"
PATH=$WORK/bin:$PATH run 1 backup --undo "This one fails"
says "nothing was saved"
equal "$(count)" "$HAD" "number of backups"
[[ $LAST != *"$SURNAME"* ]] || fail "the output quotes the error"
equal "$(find "$LOCAL_BACKUP_DIR" -name '.unfinished-*' | wc -l | tr -d ' ')" 0 "unfinished backups"

begin "each kind keeps its own number, and neither pushes out the other"
FIRST_UNDO=$(list_backups undo | tail -n 1)
for i in 1 2 3 4; do run 0 backup --routine "Routine $i"; done
equal "$(count routine)" 3 "routine backups"
equal "$(backup_info "$(list_backups routine | tail -n 1)" label)" "Routine 2" "oldest routine backup"
[[ -d $LOCAL_BACKUP_DIR/$FIRST_UNDO ]] || fail "routine backups pushed out an undo backup"
FIRST_ROUTINE=$(list_backups routine | tail -n 1)
for ((i = $(count undo); i < 11; i++)); do run 0 backup --undo "Undo $i"; done
equal "$(count undo)" 10 "undo backups"
[[ ! -d $LOCAL_BACKUP_DIR/$FIRST_UNDO ]] || fail "the oldest undo backup is still there"
[[ -d $LOCAL_BACKUP_DIR/$FIRST_ROUTINE ]] || fail "undo backups pushed out a routine one"

begin "an old backup that can't be deleted doesn't make a saved one look failed"
STUCK=$(list_backups routine | tail -n 1)
chmod 500 "$LOCAL_BACKUP_DIR/$STUCK"
run 0 backup --routine "Saved all the same"
says "Backup saved"
says "couldn't delete the old backup $STUCK"
equal "$(count routine)" 3 "routine backups"
run 0 backup --routine "And the next one"
says "Backup saved"
says "couldn't delete the remains"
chmod 700 "$LOCAL_BACKUP_DIR/.unfinished-$STUCK"
run 0 backup --routine "Now it can be deleted"
equal "$(find "$LOCAL_BACKUP_DIR" -name '.unfinished-*' | wc -l | tr -d ' ')" 0 "unfinished backups"

begin "a routine backup is skipped when a recent one exists, also when two start at once"
run 0 backup --routine "Not needed" --if-older-than-hours 24
says "no new one was made"
for name in $(list_backups); do
  sed "s/^taken: .*/taken: $(($(date +%s) - 25 * 3600))/" "$LOCAL_BACKUP_DIR/$name/info" >"$WORK/info"
  cp "$WORK/info" "$LOCAL_BACKUP_DIR/$name/info"
done
"$HERE/backup" --routine "At once" --if-older-than-hours 24 >>"$OUTPUT" 2>&1 & one=$!
"$HERE/backup" --routine "At once" --if-older-than-hours 24 >>"$OUTPUT" 2>&1 & two=$!
wait "$one" && wait "$two" || fail "one of the two failed"
equal "$(for name in $(list_backups routine); do backup_info "$name" label; done | grep -c '^At once$')" 1 \
  "backups made by the two"

begin "a backup with a wrong or missing time doesn't stop routine ones"
for taken in "$(($(date +%s) + 9000000))" ""; do
  for name in $(list_backups); do printf 'taken: %s\nkind: x\nlabel: x\n' "$taken" >"$LOCAL_BACKUP_DIR/$name/info"; done
  run 0 backup --routine "Wrong clock" --if-older-than-hours 24
  says "Backup saved"
  run 0 backup --list
done
says "unknown time"

begin "a backup from another checkout doesn't disturb one that's being written"
printf '#!/bin/bash\n[[ "$*" != *pg_dump* ]] || sleep 3\nexec "%s" "$@"\n' "$REAL_DOCKER" >"$WORK/bin/docker"
PATH=$WORK/bin:$PATH "$HERE/backup" --undo "Slow" >>"$OUTPUT" 2>&1 & one=$!
sleep 1.5
ln -s "$LOCAL_BACKUP_DIR" "$WORK/same-folder"
LOCAL_STATE_DIR=$WORK/state-2 LOCAL_BACKUP_DIR=$WORK/same-folder/ run 0 backup --undo "From another checkout"
wait "$one" || fail "the slow backup failed"

begin "restore says when the database's migrations aren't this code's"
run 0 restore "$(newest undo)" --yes
[[ $LAST != *"Note:"* ]] || fail "it says so when they match"
query "alter table public._prisma_migrations rename to hidden_migrations"
run 0 backup --undo "No migrations"
run 0 restore "$(newest undo)" --yes
says "and has 0 that"
query "alter table public.hidden_migrations rename to _prisma_migrations"
# The earliest, for a name that sorts first, so the latest is the same in both.
query "update public._prisma_migrations set migration_name = '00000000000000_not_in_the_code'
  where migration_name = (select min(migration_name) from public._prisma_migrations)"
run 0 backup --undo "One is missing"
run 0 restore "$(newest undo)" --yes
says "It lacks 1 of the code's migrations, and has 1 that the code doesn't"

begin "start refuses an rclone that would refuse the browser's uploads"
printf '#!/bin/bash\necho "rclone v$FAKE_RCLONE"\n' >"$WORK/bin/rclone"
chmod +x "$WORK/bin/rclone"
ln -sf "$REAL_DOCKER" "$WORK/bin/docker"
FAKE_RCLONE=1.75.1 PATH=$WORK/bin:$PATH run 1 start
says "too old"

begin "start and restore refuse while a development server runs from this checkout"
(cd "$FRONTEND" && exec -a "next dev" perl -e 'sleep 300') &
DEV_SERVER=$!
disown "$DEV_SERVER"
SLEEPERS+=("$DEV_SERVER")
sleep 1
FAKE_RCLONE=1.76.0 PATH=$WORK/bin:$PATH run 1 start
says "A development server is running from this folder (process $DEV_SERVER)"
run 1 restore "$(newest undo)" --yes
says "A development server is running from this folder (process $DEV_SERVER)"
kill "$DEV_SERVER"

begin "stopping start in the middle of a build stops the build"
printf '#!/bin/bash\necho $$ >"%s"\nsleep 300\n' "$WORK/build-pid" >"$WORK/bin/pnpm"
chmod +x "$WORK/bin/pnpm"
STAMP=$FRONTEND/.next/local-build   # start deletes it, and without it a checkout in use builds again
[[ ! -f $STAMP ]] || cp "$STAMP" "$WORK/stamp"
FAKE_RCLONE=1.76.0 PATH=$WORK/bin:$PATH "$HERE/start" --rebuild >>"$OUTPUT" 2>&1 & one=$!
for ((i = 0; i < 100; i++)); do [[ ! -s $WORK/build-pid ]] || break; sleep 0.2; done
kill -TERM "$one"
got=0
wait "$one" || got=$?
[[ ! -f $WORK/stamp ]] || cp "$WORK/stamp" "$STAMP"
[[ -s $WORK/build-pid ]] || fail "the build didn't begin"
SLEEPERS+=("$(cat "$WORK/build-pid")")
equal "$got" 143 "exit code"
! process_id "$(cat "$WORK/build-pid")" >/dev/null || fail "the build is still running"

begin "stop ends what start recorded, and leaves a stranger with a reused PID alone"
start_service web test-setup sleep 300
OURS=$SPAWNED
service_running web || fail "a service that was just started isn't recognised"
TZ=Asia/Tokyo service_running web || fail "the service isn't recognised in another time zone"
[[ $(ps -o pgid= -p "$OURS" | tr -d ' ') == "$OURS" ]] || fail "the service shares this shell's process group"
sleep 300 &
STRANGER=$!
disown "$STRANGER"
SLEEPERS+=("$OURS" "$STRANGER")
printf '%s\n%s\n%s\n' "$STRANGER" "another start time" test-setup >"$LOCAL_STATE_DIR/report.pid"
run 0 stop
! process_id "$OURS" >/dev/null || fail "the service is still running"
process_id "$STRANGER" >/dev/null || fail "stop ended a process that start didn't start"
run 0 stop

begin "a service that ignores a polite stop is killed, with a child in its own process group"
start_service report test-setup bash -c '
  trap "" TERM
  perl -MPOSIX=setsid -e "setsid; sleep 300" & echo $! >"$1"
  while :; do sleep 0.5; done' _ "$WORK/child"
sleep 1
CHILD=$(cat "$WORK/child")
SLEEPERS+=("$CHILD")
run 0 stop
! process_id "$CHILD" >/dev/null || fail "the child is still running"

begin "a database that isn't on this computer is refused, and its address isn't shown"
for url in "postgresql://u:hunter2@db.example.com:5432/x_test" \
  "postgresql://u:hunter2@localhost:5432/x_test?host=db.example.com"; do
  for command in "start" "backup --undo x" "restore $UNDO --yes"; do
    [[ $command != restore* ]] || command="restore $(newest) --yes"
    # shellcheck disable=SC2086
    POSTGRES_PRISMA_URL=$url run 1 $command
    says "isn't on this computer"
    [[ $LAST != *hunter2* && $LAST != *example.com* ]] || fail "the output shows the address"
  done
done

begin "no voter data in any output"
! grep -q "$SURNAME" "$OUTPUT" || fail "a made-up voter's name was printed"

begin "help and mistakes"
for command in start stop backup restore; do run 0 "$command" --help; says "scripts/local/$command"; done
for command in "start --nope" "stop --nope" "backup" "restore ../x" "restore 2020-01-01T00-00-00Z-undo"; do
  # shellcheck disable=SC2086
  run 1 $command
done
echo "LOCAL_APP_PROT=3000" >"$LOCAL_SETTINGS_FILE"
run 1 stop
says "unknown setting"

echo "All passed in $SECONDS s."
