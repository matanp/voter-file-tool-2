#!/bin/bash
# Tests for extensions-migrate, extensions-roles.sql and load-roster, on made-up data. Writes to the database it's given.
#
#   POSTGRES_PRISMA_URL=postgresql://postgres:postgres@localhost:5432/scripts_local_data_test \
#     LOCAL_PG_CONTAINER=<container> scripts/local/smoke-test-data.sh extensions|deletions|roster
#
# Runs that part of the tests. They can all run at once, each on a database of its own.
# The database's name must end in _test. It has to be new, with the app's migrations applied and nothing else.
# extensions and deletions each make a second database and two roles on the server. roster starts a development server from this checkout, so
# stop any other one first.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/smoke-lib.sh"

PART=${1:-}
[[ $PART =~ ^(extensions|deletions|roster)$ ]] || die "Say which part: extensions, deletions or roster (see --help)."
mkdir "$WORK/bin"
REAL_DOCKER=$(command -v docker)
# A docker that can't back up, for the tests that put this folder on the PATH.
printf '#!/bin/bash\n[[ "$*" != *pg_dump* ]] || exit 1\nexec "%s" "$@"\n' "$REAL_DOCKER" >"$WORK/bin/docker"
chmod +x "$WORK/bin/docker"

# public's tables, rows and rights. Newer versions of pg_dump print a random \restrict token.
public_state() {
  docker exec "$LOCAL_PG_CONTAINER" pg_dump -n public -U "$PG_SUPERUSER" -d "$DATABASE_NAME" | grep -vE '^\\(un)?restrict' | cksum
}

# --- extensions-migrate and its roles ---

# Both parts that use it start with this.
set_up_extensions() {
# In a throwaway copy of the repo's layout, for a packages/extensions of its own. It also keeps restore from refusing because
# of the development server that the other part runs from the real checkout.
REPO=$WORK/repo
mkdir -p "$REPO/scripts" "$REPO/packages/extensions/prisma"
cp -R "$HERE" "$REPO/scripts/local"
rm -f "$REPO/scripts/local/settings.env"
ln -s "$ROOT/apps" "$REPO/apps"
cp "$ROOT/packages/extensions/package.json" "$REPO/packages/extensions/"
ln -s "$ROOT/packages/extensions/node_modules" "$REPO/packages/extensions/node_modules"
git -C "$REPO" init -q
git -C "$REPO" -c user.name=Smoke -c user.email=smoke@example.com commit -q --allow-empty -m "Empty"
REAL_HERE=$HERE
HERE=$REPO/scripts/local

OWNER=smoke_${PART}_owner READER=smoke_${PART}_reader SHADOW=${DATABASE_NAME%_test}_shadow_test
set_roles() {
  docker exec -i "$LOCAL_PG_CONTAINER" psql -X -q -U "$PG_SUPERUSER" -d "$DATABASE_NAME" -v schema=own -v owner=$OWNER \
    -v owner_password="it's" -v reader=$READER -v reader_password=reader -v shadow="$SHADOW" <"$HERE/extensions-roles.sql"
}
as() { docker exec "$LOCAL_PG_CONTAINER" psql -X -q -tA -v ON_ERROR_STOP=1 -U "$1" -d "$DATABASE_NAME" -c "$2"; }
refused() { ! as "$1" "$2" >"$WORK/refused" 2>&1 || fail "$1 could run: $2"; grep -q "permission denied\|must be owner" "$WORK/refused" || fail "$2 failed for another reason: $(cat "$WORK/refused")"; }
SCHEMA=$REPO/packages/extensions/prisma/schema.prisma
MIGRATIONS=$REPO/packages/extensions/prisma/migrations
ON_SERVER=localhost:$DATABASE_PORT
OWNER_LOGIN="$OWNER:it%27s@$ON_SERVER"
export EXTENSIONS_DATABASE_URL="postgresql://$OWNER_LOGIN/$DATABASE_NAME?schema=own"
export EXTENSIONS_SHADOW_DATABASE_URL="postgresql://$OWNER_LOGIN/$SHADOW?schema=own"
migrations() { query "select count(*) from own._prisma_migrations where finished_at is not null"; }
write_schema() {
  cat - >"$SCHEMA" <<'PRISMA'
generator client {
  provider = "prisma-client-js"
  output   = "../generated/client"
}

datasource db {
  provider          = "postgresql"
  url               = env("EXTENSIONS_DATABASE_URL")
  shadowDatabaseUrl = env("EXTENSIONS_SHADOW_DATABASE_URL")
}
PRISMA
  printf '%s\n' "$@" >>"$SCHEMA"
}
}

test_deletions() {
set_up_extensions
set_roles
write_schema 'model Note {' '  id Int @id' '  body String' '  extra String?' '}'
run 0 extensions-migrate add_notes
query "insert into own.\"Note\" values (1, 'kept', 'extra')"
HAD=$(count)

begin "a dropped column or table waits for the flag"
write_schema 'model Note {' '  id Int @id' '  body String' '}'
run 2 extensions-migrate drop_extra
says 'the column "extra" of "Note"'
equal "$(query 'select extra from own."Note"')" extra "the column"
equal "$(count)" "$HAD" "number of backups after the refusal"
run 2 extensions-migrate
run 0 extensions-migrate --allow-drops
equal "$(query 'select * from own."Note"')" "1|kept" "the row without the column"
# by_hand SQL: a migration that someone wrote, with a table for it to work on.
by_hand() {
  mkdir -p "$MIGRATIONS/29990101000000_by_hand"
  printf '%s' "$1" >"$MIGRATIONS/29990101000000_by_hand/migration.sql"
}
TABLE='create type mood as enum (1); create table hand (id int, schema int, body text, mood mood);'
TABLE=${TABLE/(1)/(\'x\')}
write_schema 'model Note {' '  id Int @id' '  body String' '}' 'model hand {' '  id Int @id' '}'
mkdir "$MIGRATIONS/29980101000000_hand"
echo "$TABLE" >"$MIGRATIONS/29980101000000_hand/migration.sql"
run 0 backup --undo "For the hand-written ones"
HAND=$(newest undo)
run 0 extensions-migrate --after-backup "$HAND"
run 0 backup --undo "With a table to work on"
WITH_TABLE=$(newest undo)
while IFS='~' read -r sql gone; do
  by_hand "$sql"
  run 2 extensions-migrate --after-backup "$WITH_TABLE"
  says "$gone"
done <<'SQL'
/* */ alter table hand drop column schema;~the column "schema" of "hand"
alter table hand drop body;~the column "body" of "hand"
drop type mood cascade;~the column "mood" of "hand"
comment on table hand is $$notes -- mine$$; alter table hand drop column body~the column "body" of "hand"
alter table hand alter body set default $$a; b$$, drop column id;~the column "id" of "hand"
alter table hand alter body set default 'a; b', drop column id;~the column "id" of "hand"
do $$ begin execute 'drop ta' || 'ble hand'; end $$;~the table "hand"
SQL
by_hand 'select nonsense'
run 1 extensions-migrate --after-backup "$WITH_TABLE"
says "no telling whether they delete anything"
run 1 extensions-migrate --after-backup "$WITH_TABLE" --allow-drops
says "couldn't check whether they delete anything"
run 0 restore "$WITH_TABLE" --yes
by_hand 'lock table hand in share mode; create temp table t on commit drop as select 1 as id; insert into hand select id from t; select 5;'
run 0 extensions-migrate --after-backup "$WITH_TABLE"
equal "$(query 'select id from own.hand')" 1 "the row from a migration that only works in one transaction"
run 0 restore "$WITH_TABLE" --yes
# Longer than one argument of a command can be on Linux.
by_hand "insert into hand (body) values ('$(perl -e 'print "x" x 200000')'); alter table hand drop column id;"
run 2 extensions-migrate --after-backup "$WITH_TABLE"
says 'the column "id" of "hand"'
by_hand 'alter table hand rename body to words; alter table hand rename to hands; -- drop table hands;'
run 0 extensions-migrate --after-backup "$WITH_TABLE"
[[ $LAST != *"This deletes"* ]] || fail "it takes a rename for a deletion"
run 0 restore "$HAND" --yes
rm -r "$MIGRATIONS"/299[89]*

begin "the package's build makes the client when it's missing, and does without one when there are no tables"
cp -R "$ROOT/packages/extensions/src" "$ROOT/packages/extensions/tsconfig.json" \
  "$ROOT/packages/extensions/generate-client.sh" "$REPO/packages/extensions/"
cp "$ROOT/tsconfig.base.json" "$REPO/"
build() { (cd "$REPO/packages/extensions" && PATH=$PWD/node_modules/.bin:$PATH sh -c "$(node -p 'require("./package.json").scripts.build')") >>"$OUTPUT" 2>&1; }
rm -rf "$REPO/packages/extensions/generated"
build || fail "the build failed"
[[ -f $REPO/packages/extensions/generated/client/index.js ]] || fail "there's no client"
cp "$SCHEMA" "$WORK/schema"
echo "model Broken {" >>"$SCHEMA"
! build || fail "the build passed without making the client"
grep -v output "$WORK/schema" >"$SCHEMA"
! build || fail "the build made a client with no output of its own"
printf 'generator second {\n  provider = "prisma-client-js"\n}\n' | cat "$WORK/schema" - >"$SCHEMA"
! build || fail "the build made a second client with no output of its own"
tail -n 5 "$OUTPUT" | grep -q "an output" || fail "the build doesn't say what's missing"
rm -rf "$REPO/packages/extensions/generated"
write_schema
build || fail "the build failed with no tables"
[[ ! -e $REPO/packages/extensions/generated ]] || fail "there's a client with no tables"
cp "$WORK/schema" "$SCHEMA"

begin "a long schema file is still read to its end"
write_schema 'model Note {' '  id Int @id' '  body String' '}' "$(perl -e 'print "// a comment to make the file long\n" x 5000')"
for i in 1 2 3; do run 0 extensions-migrate; says "already has every migration"; says "Regenerated the client"; done
}

test_extensions() {
set_up_extensions
begin "the roles: the owner only reads public, the reader only reads, and both see tables made later"
set_roles
STATE=$(public_state)
set_roles
equal "$(public_state)" "$STATE" "public after running the role SQL again"
query 'create table public.made_later (id int primary key); insert into public.made_later values (7)'
as $OWNER 'create table own.things (id int primary key); insert into own.things values (8)'
for role in $OWNER $READER; do
  equal "$(as $role 'select id from public.made_later')" 7 "what $role reads from a later public table"
  equal "$(as $role 'select id from own.things')" 8 "what $role reads from a table the owner made"
  refused $role 'insert into public.made_later values (1)'
  refused $role 'delete from public."VoterRecord"'
  refused $role 'create table public.mine (id int)'
  refused $role 'drop table public.made_later'
done
refused $OWNER 'create table own.linked (id int references public.made_later)'
refused $OWNER 'create table own.linked (id text references public."VoterRecord")'
refused $READER 'insert into own.things values (1)'
refused $READER 'create table own.mine (id int)'

begin "the roles' rights survive a backup and restore"
run 0 backup --undo "With roles"
run 0 restore "$(newest undo)" --yes
query 'create table public.after_restore (id int)'
for role in $OWNER $READER; do as $role 'select * from public.after_restore, public.made_later, own.things' >/dev/null; done
refused $OWNER 'insert into public.after_restore values (1)'
query 'drop table public.after_restore, public.made_later, own.things'

begin "without a schema, or with one that has no tables, there's nothing to do"
HAD=$(count)
run 0 extensions-migrate
says "no database tables of its own"
write_schema
run 0 extensions-migrate add_notes
says "describes no tables yet"
equal "$(count)" "$HAD" "number of backups"

begin "a new table is made in its own schema, with a backup first and public unchanged"
STATE=$(public_state)
write_schema 'model Note {' '  id Int @id' '  body String' '}'
run 1 extensions-migrate
says "no migration yet"
run 0 extensions-migrate add_notes
says "Applied 1 migration"
says "Regenerated the client"
equal "$(count)" "$((HAD + 1))" "number of backups"
equal "$(query "select string_agg(schemaname, ',') from pg_tables where tablename = 'Note'")" own "the table's schema"
equal "$(public_state)" "$STATE" "public after the migration"
[[ -f $REPO/packages/extensions/generated/client/index.js ]] || fail "there's no client"
cmp -s "$ROOT/packages/extensions/package.json" "$REPO/packages/extensions/package.json" || fail "package.json changed"
run 0 extensions-migrate
says "already has every migration"
equal "$(count)" "$((HAD + 1))" "number of backups after a run with nothing to do"
query "insert into own.\"Note\" values (1, 'kept')"

begin "a failed backup leaves the database as it was"
write_schema 'model Note {' '  id Int @id' '  body String' '}' 'model Other {' '  id Int @id' '}'
PATH=$WORK/bin:$PATH run 1 extensions-migrate add_other
says "the database wasn't changed"
equal "$(migrations)" 1 "migrations applied"

begin "after a backup that the caller took: applies what's there, and takes no backup or lock"
run 1 extensions-migrate --after-backup 2020-01-01T00-00-00Z-undo
says "no backup of this database"
run 0 backup --undo "Taken by the caller"
NOW=$(count)
write_schema 'model Note {' '  id Int @id' '  body String' '  later String?' '}' 'model Other {' '  id Int @id' '}'
(take_lock run 5 nothing; run 0 extensions-migrate --after-backup "$(newest undo)"; says "changes with no migration yet")
equal "$(migrations)" 2 "migrations applied"
equal "$(count)" "$NOW" "number of backups"

begin "a migration that fails says which backup to restore, and nothing more is applied until then"
write_schema 'model Note {' '  id Int @id' '  body String' '  size Int' '}' 'model Other {' '  id Int @id' '}'
run 1 extensions-migrate add_size
says "Put them back with scripts/local/restore $(newest undo) --yes"
[[ $LAST != *kept* ]] || fail "the output quotes a row"
run 1 extensions-migrate
says "failed partway earlier"
run 0 restore "$(newest undo)" --yes
echo 'ALTER TABLE "Note" ADD COLUMN "size" INTEGER NOT NULL DEFAULT 0;' >"$(echo "$MIGRATIONS"/*_add_size/migration.sql)"
write_schema 'model Note {' '  id Int @id' '  body String' '  size Int @default(0)' '}' 'model Other {' '  id Int @id' '}'
run 0 extensions-migrate
equal "$(query 'select * from own."Note"')" "1|kept|0" "the row after the corrected migration"

begin "a role that can change public, another database and the app's own database as the shadow are all refused"
HAD=$(migrations)
mkdir "$MIGRATIONS/29990101000000_waiting"
echo 'create table waiting (id int);' >"$MIGRATIONS/29990101000000_waiting/migration.sql"
SUPER_LOGIN=${DATABASE_URL#*//} SUPER_LOGIN=${SUPER_LOGIN%%/*}
EXTENSIONS_DATABASE_URL="postgresql://$SUPER_LOGIN/$DATABASE_NAME?schema=own" \
  EXTENSIONS_SHADOW_DATABASE_URL="postgresql://$SUPER_LOGIN/$SHADOW?schema=own" run 1 extensions-migrate
says "can change the app's own tables"
# One right at a time, each enough to be refused.
while IFS='|' read -r give take; do
  query "$give"
  run 1 extensions-migrate
  says "can change the app's own tables"
  query "$take"
done <<RIGHTS
grant references on public."VoterRecord" to $OWNER|revoke references on public."VoterRecord" from $OWNER
grant update ("lastName") on public."VoterRecord" to $OWNER|revoke update ("lastName") on public."VoterRecord" from $OWNER
grant create on schema public to $OWNER|revoke create on schema public from $OWNER
grant update on sequence public."CommitteeList_id_seq" to $OWNER|revoke update on sequence public."CommitteeList_id_seq" from $OWNER
grant pg_write_all_data to $OWNER|revoke pg_write_all_data from $OWNER
alter role $OWNER superuser|alter role $OWNER nosuperuser
RIGHTS
EXTENSIONS_SHADOW_DATABASE_URL=$EXTENSIONS_DATABASE_URL run 1 extensions-migrate
says "the app's own database"
EXTENSIONS_DATABASE_URL="postgresql://$OWNER_LOGIN/$SHADOW?schema=own" run 1 extensions-migrate
says "has to point at the app's database"
EXTENSIONS_DATABASE_URL="postgresql://$OWNER_LOGIN/$DATABASE_NAME?schema=public" run 1 extensions-migrate
says "holds the app's own tables"
EXTENSIONS_DATABASE_URL="postgresql://$OWNER:hunter2@db.example.com/$DATABASE_NAME?schema=own" run 1 extensions-migrate
says "isn't on this computer"
[[ $LAST != *hunter2* && $LAST != *example.com* ]] || fail "the output shows the address"
cp "$SCHEMA" "$WORK/schema"
sed 's/env("EXTENSIONS_DATABASE_URL")/env("POSTGRES_PRISMA_URL")/' "$WORK/schema" >"$SCHEMA"
run 1 extensions-migrate
says "has to read its url from EXTENSIONS_DATABASE_URL"
grep -v output "$WORK/schema" >"$SCHEMA"
run 1 extensions-migrate
says "an output"
sed 's/^  url .*/&\n  directUrl = env("POSTGRES_PRISMA_URL")/' "$WORK/schema" | perl -pe 's/\\n/\n/' >"$SCHEMA"
run 1 extensions-migrate
says "Remove directUrl"
cp "$WORK/schema" "$SCHEMA"
EXTENSIONS_DATABASE_URL="postgresql://$OWNER:wrong@$ON_SERVER/$DATABASE_NAME?schema=own" \
  run 1 extensions-migrate --after-backup "$(newest undo)"
says "couldn't be started, so the database wasn't changed"
equal "$(migrations)" "$HAD" "migrations applied"
equal "$(public_state)" "$STATE" "public after all the migrations"
HERE=$REAL_HERE

begin "help and mistakes"
run 0 extensions-migrate --help
says "scripts/local/extensions-migrate"
for command in "--nope" "Bad-Name" "a b" "a --after-backup $(newest)"; do
  # shellcheck disable=SC2086
  run 1 extensions-migrate $command
done
}

test_roster() {

PORT=${SMOKE_APP_PORT:-3917}
echo "LOCAL_APP_PORT=$PORT" >"$LOCAL_SETTINGS_FILE"
TERM_LABEL="2026–2028 test"
SURNAME=Zzyzxworth
# row VRCNUM FIRST OFFICE [TYPE]: a line of the 52-column file.
row() {
  perl -e 'my ($id, $first, $office, $type) = @ARGV; my @f = ("") x 52;
    @f[0, 1, 2, 4, 5, 6, 24, 25] = ($id, "$first '"$SURNAME"'", "1 MADE UP LN", "PITTSFORD", "NY", "14534", $type, $office);
    print join("\t", @f), "\n"' "$1" "$2" "$3" "${4:-ELECTED}"
}
ROSTER="$WORK/a roster.txt"
{
  row voter HEADER "office name"
  row 1001 ADA PITTSFORD/059/001-CC-Democratic
  row 1002 BEA PITTSFORD/059/001-CC-Democratic
  row 1009 UNKNOWN PITTSFORD/059/002-CC-Democratic
  row "$SURNAME" SHIFTED PITTSFORD/059/002-CC-Democratic
  row 1003 CAL "$SURNAME"
  row 1004 DEE PITTSFORD/059/003-CC-Democratic
} >"$ROSTER"
query "insert into \"CommitteeTerm\" (id, label, \"startDate\", \"endDate\", \"isActive\") values
    ('smoke-term', '$TERM_LABEL', '2026-07-01', '2028-06-30', true) ;
  update \"CommitteeGovernanceConfig\" set \"maxSeatsPerLted\" = 2;
  insert into \"VoterRecord\" (\"VRCNUM\", \"firstName\", \"lastName\", \"houseNum\", street, city, state, \"zipCode\",
      \"latestRecordEntryYear\", \"latestRecordEntryNumber\")
    select '00000100' || n, name, '$SURNAME', 1, 'MADE UP LN', 'PITTSFORD', 'NY', '14534', 2026, 1
    from (values (1, 'ADA'), (2, 'BEA'), (3, 'CAL'), (4, 'DEE')) as v (n, name);
  insert into \"CommitteeList\" (id, \"cityTown\", \"legDistrict\", \"electionDistrict\", \"termId\") values (9001, 'PITTSFORD', 59, 1, 'smoke-term'), (9003, 'PITTSFORD', 59, 3, 'smoke-term');
  insert into \"CommitteeMembership\" (id, \"voterRecordId\", \"committeeListId\", \"termId\", status, \"membershipType\", \"seatNumber\")
    select 'm' || n, '00000100' || n, 9001, 'smoke-term', 'ACTIVE', 'PETITIONED', n - 1 from (values (2), (3)) as v (n)"
nothing_left() {
  equal "$(query "select count(*) from \"Session\"")" 0 "sessions"
  equal "$(find "$FRONTEND/data" -name '.load-roster-copy-*' | wc -l | tr -d ' ')" 0 "copies of the roster"
}
start_app() {
  start_service web smoke env -u NODE_ENV POSTGRES_PRISMA_URL="$DATABASE_URL" AUTH_URL="http://localhost:$PORT" \
    NEXTAUTH_URL="http://localhost:$PORT" AUTH_TRUST_HOST=true AUTH_SECRET=smoke AUTH_GOOGLE_ID=x AUTH_GOOGLE_SECRET=x \
    R2_ACCESS_KEY_ID=x R2_SECRET_ACCESS_KEY=x SKIP_ENV_VALIDATION=1 NEXT_TELEMETRY_DISABLED=1 \
    NEXT_PUBLIC_SENTRY_DSN= NEXT_PUBLIC_POSTHOG_KEY= ABLY_API_KEY= \
    bash -c 'cd "$1" && exec node_modules/.bin/next dev --port "$2"' _ "$FRONTEND" "$PORT"
  for ((i = 0; i < 240; i++)); do
    [[ $(curl -s -o /dev/null --max-time 60 -w '%{http_code}' "http://127.0.0.1:$PORT/api/auth/session" || true) != 200 ]] || break
    service_running web || { tail -n 30 "$LOGS/web.log" >&2; fail "the app stopped"; }
    sleep 0.5
  done
  ((i < 240)) || { tail -n 30 "$LOGS/web.log" >&2; fail "the app didn't answer"; }
}
trap 'stop_service web "the test app" >/dev/null 2>&1 || true; cleanup' EXIT
active() { query "select string_agg(\"voterRecordId\", ',' order by \"voterRecordId\") from \"CommitteeMembership\" where status = 'ACTIVE'"; }

begin "load-roster says so when the app isn't running, or there's no local-admin or no single active term"
run 1 load-roster "$ROSTER"
says "The app isn't running"
start_app
run 1 load-roster "$ROSTER"
says "More than one committee term is active"
query "update \"CommitteeTerm\" set \"isActive\" = false where id <> 'smoke-term'"
run 1 load-roster "$ROSTER"
says "no Admin called local-admin"
query "insert into \"User\" (id, email, \"privilegeLevel\", \"updatedAt\") values ('local-admin', 'local-admin@example.invalid', 'Admin', now())"

begin "a dry run says what would happen, writes nothing, and leaves no copy or session"
STATE=$(public_state)
mkdir -p "$FRONTEND/data"
echo old >"$FRONTEND/data/.load-roster-copy-left-by-a-killed-run"
query "insert into \"Session\" (\"sessionToken\", \"userId\", expires, \"updatedAt\") values ('load-roster-abc', 'local-admin', now() + interval '7 days', now())"
echo load-roster-abc >"$LOCAL_STATE_DIR/load-roster-sign-in"
run 0 load-roster "$ROSTER"
says "Active term: $TERM_LABEL"
says "To add: 2 people"
says "Already in their committee: 1 person"
says "another one): 1 person"
says "PITTSFORD LD 59 ED 1: 1"
says "or another committee has them: 1 person"
says "Invalid VRCNUM: row 5"
says "office name: row 6"
says "Nothing has changed"
equal "$(public_state)" "$STATE" "the database after a dry run"
nothing_left

begin "a wrong term, a file in another format and a committee with too many members load nothing"
HAD=$(count)
run 1 load-roster "$ROSTER" --apply "2024–2026"
says "The active term isn't 2024–2026"
echo "a,b,c" >"$WORK/other.csv"
run 1 load-roster "$WORK/other.csv" --apply "$TERM_LABEL"
says "The app refused the file"
{ cat "$ROSTER"; row 1003 CAL PITTSFORD/059/001-CC-Democratic; } >"$WORK/full.txt"
run 0 load-roster "$WORK/full.txt"
says "PITTSFORD-59-1: 3 listed, 2 allowed"
run 1 load-roster "$WORK/full.txt" --apply "$TERM_LABEL"
says "Nothing was loaded"
equal "$(count)" "$HAD" "number of backups"
PATH=$WORK/bin:$PATH run 1 load-roster "$ROSTER" --apply "$TERM_LABEL"
says "so nothing was loaded"
equal "$(public_state)" "$STATE" "the database after the refusals"
nothing_left

begin "stopping it partway deletes the copy and the session"
query 'begin; lock table "CommitteeList"; select pg_sleep(8); commit' >/dev/null &
LOCKER=$!
sleep 1
"$HERE/load-roster" "$ROSTER" >>"$OUTPUT" 2>&1 & one=$!
for ((i = 0; i < 50; i++)); do [[ $(query 'select count(*) from "Session"') == 0 ]] || break; sleep 0.1; done
((i < 50)) || fail "it never signed in"
kill -TERM "$one"
got=0
wait "$one" || got=$?
wait "$LOCKER"
equal "$got" 143 "exit code"
nothing_left

begin "a term that changes during the backup stops it"
printf '#!/bin/bash\n[[ "$*" != *pg_dump* ]] || "%s" exec "%s" psql -q -U "%s" -d "%s" -c "%s" || exit 1\nexec "%s" "$@"\n' \
  "$REAL_DOCKER" "$LOCAL_PG_CONTAINER" "$PG_SUPERUSER" "$DATABASE_NAME" \
  "update \\\"CommitteeTerm\\\" set \\\"isActive\\\" = not \\\"isActive\\\"" "$REAL_DOCKER" >"$WORK/bin/docker"
PATH=$WORK/bin:$PATH run 1 load-roster "$ROSTER" --apply "$TERM_LABEL"
says "The active term changed"
query 'update "CommitteeTerm" set "isActive" = not "isActive"'
equal "$(public_state)" "$STATE" "the database afterwards"
nothing_left

# hold SQL: keep a transaction open until let_go.
hold() {
  query "begin; $1; select pg_sleep(60); commit" >/dev/null 2>&1 & LOCKER=$!
  sleep 1
}
let_go() {
  query "select pg_terminate_backend(pid) from pg_stat_activity where datname = current_database() and query like '%pg_sleep(60)%' and pid <> pg_backend_pid()" >/dev/null
  wait "$LOCKER" || true
}
blocked() {
  local i
  for ((i = 0; i < 150; i++)); do
    [[ $(query "select count(*) from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'") == 0 ]] || return 0
    sleep 0.1
  done
  fail "nothing waited for the lock"
}

begin "an app that stops partway through an apply: says so and how to undo it, and the next run finishes the job"
# The first committee loads; the other waits.
hold 'select 1 from "CommitteeList" where id = 9003 for update'
"$HERE/load-roster" "$ROSTER" --apply "$TERM_LABEL" >"$WORK/partway" 2>&1 & one=$!
blocked
! query "set lock_timeout = '300ms'; update \"CommitteeTerm\" set \"isActive\" = false where \"isActive\"" 2>/dev/null ||
  fail "the active term could be changed during the load"
stop_service web "the test app" >/dev/null
got=0
wait "$one" || got=$?
LAST=$(cat "$WORK/partway")
echo "$LAST" >>"$OUTPUT"
let_go
equal "$got" 1 "exit code"
says "some of the roster may be loaded"
says "scripts/local/restore $(newest undo)"
equal "$(active)" "000001001,000001002" "the active members, with one committee loaded"
nothing_left
start_app
run 0 load-roster "$ROSTER" --apply "$TERM_LABEL"
says "Loaded. Added: 1 person. Removed: 0 people."
equal "$(active)" "000001001,000001002,000001004" "the active members"
nothing_left

begin "stopping it during an apply warns that the app may go on"
query "update \"CommitteeMembership\" set status = 'REMOVED', \"seatNumber\" = null where \"voterRecordId\" = '000001004'"
hold 'select 1 from "CommitteeList" where id = 9003 for update'
"$HERE/load-roster" "$ROSTER" --apply "$TERM_LABEL" >"$WORK/partway" 2>&1 & one=$!
blocked
kill -TERM "$one"
got=0
wait "$one" || got=$?
LAST=$(cat "$WORK/partway")
echo "$LAST" >>"$OUTPUT"
equal "$got" 143 "exit code"
says "the app may still be loading it"
[[ $LAST != *"Loaded."* ]] || fail "it says the roster was loaded"
nothing_left
let_go
for ((i = 0; i < 50; i++)); do [[ $(active) != *000001004 ]] || break; sleep 0.2; done

begin "a file that's already loaded changes nobody, and applying always takes a backup"
HAD=$(count)
run 0 load-roster "$ROSTER" --apply "$TERM_LABEL"
says "Loaded. Added: 0 people. Removed: 0 people."
says "To undo: scripts/local/restore $(newest undo)"
equal "$(active)" "000001001,000001002,000001004" "the active members"
equal "$(count)" "$((HAD + 1))" "number of backups"
nothing_left

begin "no voter data in any output"
! grep -Ewq "$SURNAME|(00000)?100[1-9]|MADE UP LN|14534|ADA|BEA|CAL|DEE|UNKNOWN|SHIFTED" "$OUTPUT" || fail "a made-up voter's details were printed"

begin "help and mistakes"
run 0 load-roster --help
says "scripts/local/load-roster"
run 1 load-roster
run 1 load-roster /nope
run 1 load-roster "$ROSTER" --apply
}

"test_$PART"
echo "All passed in $SECONDS s."
