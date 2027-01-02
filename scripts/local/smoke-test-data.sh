#!/bin/bash
# Tests for extensions-migrate, extensions-roles.sql and load-roster, on made-up data. Writes to the database it's given.
#
#   POSTGRES_PRISMA_URL=postgresql://postgres:postgres@localhost:5432/scripts_local_data_test \
#     LOCAL_PG_CONTAINER=<container> scripts/local/smoke-test-data.sh extensions|roster
#
# Runs that part of the tests. Both can run at once, each on a database of its own.
# The database's name must end in _test. It has to be new, with the app's migrations applied and nothing else.
# extensions makes a second database and two roles on the server. roster starts a development server from this checkout, so
# stop any other one first.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/smoke-lib.sh"

PART=${1:-}
[[ $PART =~ ^(extensions|roster)$ ]] || die "Say which part: extensions or roster (see --help)."
mkdir "$WORK/bin"
# A docker that can't back up, for the tests that put this folder on the PATH.
printf '#!/bin/bash\n[[ "$*" != *pg_dump* ]] || exit 1\nexec "%s" "$@"\n' "$(command -v docker)" >"$WORK/bin/docker"
chmod +x "$WORK/bin/docker"

# public's tables, rows and rights. Newer versions of pg_dump print a random \restrict token.
public_state() {
  docker exec "$LOCAL_PG_CONTAINER" pg_dump -n public -U "$PG_SUPERUSER" -d "$DATABASE_NAME" | grep -vE '^\\(un)?restrict' | cksum
}

test_extensions() {
# --- The roles ---

OWNER=smoke_owner READER=smoke_reader SHADOW=${DATABASE_NAME%_test}_shadow_test
set_roles() {
  docker exec -i "$LOCAL_PG_CONTAINER" psql -X -q -U "$PG_SUPERUSER" -d "$DATABASE_NAME" -v schema=own -v owner=$OWNER \
    -v owner_password="it's" -v reader=$READER -v reader_password=reader -v shadow="$SHADOW" <"$HERE/extensions-roles.sql"
}
as() { docker exec "$LOCAL_PG_CONTAINER" psql -X -q -tA -v ON_ERROR_STOP=1 -U "$1" -d "$DATABASE_NAME" -c "$2"; }
refused() { ! as "$1" "$2" >"$WORK/refused" 2>&1 || fail "$1 could run: $2"; grep -q "permission denied\|must be owner" "$WORK/refused" || fail "$2 failed for another reason: $(cat "$WORK/refused")"; }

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

# --- extensions-migrate, in a throwaway copy of the repo's layout ---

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
write_schema 'model Note {' '  id Int @id' '  body String' '  extra String?' '}'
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
query "insert into own.\"Note\" values (1, 'kept', 'extra')"

begin "a dropped column or table waits for the flag"
write_schema 'model Note {' '  id Int @id' '  body String' '}'
run 2 extensions-migrate drop_extra
says 'the column "extra" of "Note"'
equal "$(query 'select extra from own."Note"')" extra "the column"
equal "$(count)" "$((HAD + 1))" "number of backups after the refusal"
run 2 extensions-migrate
run 0 extensions-migrate --allow-drops
equal "$(query 'select * from own."Note"')" "1|kept" "the row without the column"
mkdir "$MIGRATIONS/29990101000000_by_hand"
printf '/* drop table a; */ -- drop table b\nALTER TABLE "Note" DROP CONSTRAINT x, ALTER "body" DROP NOT NULL, DROP "body";\ndrop table if exists\n "Note", c;' \
  >"$MIGRATIONS/29990101000000_by_hand/migration.sql"
# With a backup named, it reads the migration without trying it out first, which this one wouldn't survive.
run 2 extensions-migrate --after-backup "$(newest undo)"
says 'the column "body" of "Note"'
says 'the table "Note", c'
[[ $LAST != *'table a'* && $LAST != *'table b'* && $LAST != *constraint* && $LAST != *'column not'* ]] || fail "it lists something that isn't a deletion"
rm -r "$MIGRATIONS/29990101000000_by_hand"

begin "a failed backup leaves the database as it was"
write_schema 'model Note {' '  id Int @id' '  body String' '}' 'model Other {' '  id Int @id' '}'
PATH=$WORK/bin:$PATH run 1 extensions-migrate add_other
says "the database wasn't changed"
equal "$(migrations)" 2 "migrations applied"

begin "after a backup that the caller took: applies what's there, and takes no backup or lock"
run 1 extensions-migrate --after-backup 2020-01-01T00-00-00Z-undo
says "no backup of this database"
run 0 backup --undo "Taken by the caller"
NOW=$(count)
(take_lock run 5 nothing; run 0 extensions-migrate --after-backup "$(newest undo)")
equal "$(migrations)" 3 "migrations applied"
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
cp "$WORK/schema" "$SCHEMA"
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
} >"$ROSTER"
query "insert into \"CommitteeTerm\" (id, label, \"startDate\", \"endDate\", \"isActive\") values
    ('smoke-term', '$TERM_LABEL', '2026-07-01', '2028-06-30', true) ;
  update \"CommitteeGovernanceConfig\" set \"maxSeatsPerLted\" = 2;
  insert into \"VoterRecord\" (\"VRCNUM\", \"firstName\", \"lastName\", \"houseNum\", street, city, state, \"zipCode\",
      \"latestRecordEntryYear\", \"latestRecordEntryNumber\")
    select '00000100' || n, name, '$SURNAME', 1, 'MADE UP LN', 'PITTSFORD', 'NY', '14534', 2026, 1
    from (values (1, 'ADA'), (2, 'BEA'), (3, 'CAL')) as v (n, name);
  insert into \"CommitteeList\" (id, \"cityTown\", \"legDistrict\", \"electionDistrict\", \"termId\") values (9001, 'PITTSFORD', 59, 1, 'smoke-term');
  insert into \"CommitteeMembership\" (id, \"voterRecordId\", \"committeeListId\", \"termId\", status, \"membershipType\", \"seatNumber\")
    select 'm' || n, '00000100' || n, 9001, 'smoke-term', 'ACTIVE', 'PETITIONED', n - 1 from (values (2), (3)) as v (n)"
nothing_left() {
  equal "$(query "select count(*) from \"Session\"")" 0 "sessions"
  equal "$(find "$FRONTEND/data" -name 'load-roster-*' | wc -l | tr -d ' ')" 0 "copies of the roster"
}
active() { query "select string_agg(\"voterRecordId\", ',' order by \"voterRecordId\") from \"CommitteeMembership\" where status = 'ACTIVE'"; }

begin "load-roster says so when the app isn't running, or there's no local-admin or no single active term"
run 1 load-roster "$ROSTER"
says "The app isn't running"
start_service web smoke env -u NODE_ENV POSTGRES_PRISMA_URL="$DATABASE_URL" AUTH_URL="http://localhost:$PORT" \
  NEXTAUTH_URL="http://localhost:$PORT" AUTH_TRUST_HOST=true AUTH_SECRET=smoke AUTH_GOOGLE_ID=x AUTH_GOOGLE_SECRET=x \
  R2_ACCESS_KEY_ID=x R2_SECRET_ACCESS_KEY=x SKIP_ENV_VALIDATION=1 NEXT_TELEMETRY_DISABLED=1 \
  NEXT_PUBLIC_SENTRY_DSN= NEXT_PUBLIC_POSTHOG_KEY= ABLY_API_KEY= \
  bash -c 'cd "$1" && exec node_modules/.bin/next dev --port "$2"' _ "$FRONTEND" "$PORT"
trap 'stop_service web "the test app" >/dev/null 2>&1 || true; cleanup' EXIT
for ((i = 0; i < 240; i++)); do
  [[ $(curl -s -o /dev/null --max-time 60 -w '%{http_code}' "http://127.0.0.1:$PORT/api/auth/session" || true) != 200 ]] || break
  service_running web || { tail -n 30 "$LOGS/web.log" >&2; fail "the app stopped"; }
  sleep 0.5
done
((i < 240)) || { tail -n 30 "$LOGS/web.log" >&2; fail "the app didn't answer"; }
run 1 load-roster "$ROSTER"
says "More than one committee term is active"
query "update \"CommitteeTerm\" set \"isActive\" = false where id <> 'smoke-term'"
run 1 load-roster "$ROSTER"
says "no Admin called local-admin"
query "insert into \"User\" (id, email, \"privilegeLevel\", \"updatedAt\") values ('local-admin', 'local-admin@example.invalid', 'Admin', now())"

begin "a dry run says what would happen, writes nothing, and leaves no copy or session"
STATE=$(public_state)
mkdir -p "$FRONTEND/data"
echo old >"$FRONTEND/data/load-roster-left-by-a-killed-run"
run 0 load-roster "$ROSTER"
says "Active term: $TERM_LABEL"
says "To add: 1 person"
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

begin "applying loads it after a backup"
HAD=$(count)
run 0 load-roster "$ROSTER" --apply "$TERM_LABEL"
says "Loaded. Added: 1 person. Removed: 1 person."
says "To undo: scripts/local/restore $(newest undo)"
equal "$(active)" "000001001,000001002" "the active members"
equal "$(count)" "$((HAD + 1))" "number of backups"
nothing_left
run 0 load-roster "$ROSTER" --apply "$TERM_LABEL"
says "Loaded. Added: 0 people. Removed: 0 people."

begin "no voter data in any output"
! grep -q "$SURNAME\|00000100" "$OUTPUT" || fail "a made-up voter's details were printed"

begin "help and mistakes"
run 0 load-roster --help
says "scripts/local/load-roster"
run 1 load-roster
run 1 load-roster /nope
run 1 load-roster "$ROSTER" --apply
}

"test_$PART"
echo "All passed in $SECONDS s."
