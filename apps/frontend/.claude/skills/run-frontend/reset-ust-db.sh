#!/bin/bash
# Reset the persona-run database `vft_ust` to a pristine copy, in about a second.
# Usage: reset-ust-db.sh [--rebuild-base] [--url URL] [--no-warm] [--db vft_ust] [--container frontend-postgres-1]
#   (no option)     drop vft_ust and copy it from vft_ust_base (CREATE DATABASE ... TEMPLATE), then seed fixtures
#   --rebuild-base  first rebuild vft_ust_base from $POSTGRES_DB (postgres1) with pg_dump | pg_restore (~10 s)
#   --url URL       server to warm afterwards (default http://127.0.0.1:3003); skipped if nothing listens there
#   --no-warm       skip the warm-up
# --db and --container exist only so a wrong value is refused; nothing else is accepted.
# LOCAL DB ONLY. Reads $POSTGRES_DB but never writes it. Drops and creates only vft_ust and vft_ust_base.
set -euo pipefail

TARGET=vft_ust
BASE=vft_ust_base
C=frontend-postgres-1
URL=http://127.0.0.1:3003
REBUILD=
WARM=1
die() { echo "reset-ust-db.sh: $*" >&2; exit 1; }
while [[ $# -gt 0 ]]; do
  case $1 in
    --rebuild-base) REBUILD=1; shift ;;
    --url) URL=${2:?--url needs a value}; shift 2 ;;
    --no-warm) WARM=; shift ;;
    --db) TARGET=${2:?--db needs a value}; shift 2 ;;
    --container) C=${2:?--container needs a value}; shift 2 ;;
    -h|--help) sed -n '2,9p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) die "unknown option $1" ;;
  esac
done

[[ $C == frontend-postgres-1 ]] || die "refusing container '$C': only frontend-postgres-1"
[[ $TARGET == vft_ust ]] || die "refusing --db '$TARGET': only vft_ust"
docker ps --format '{{.Names}}' | grep -qx "$C" || die "$C is not running"

U=$(docker exec "$C" printenv POSTGRES_USER)
SRC=$(docker exec "$C" printenv POSTGRES_DB)
[[ $SRC != "$TARGET" && $SRC != "$BASE" ]] || die "POSTGRES_DB is '$SRC'; it must not be the reset target"
# Every DROP/CREATE goes through this, so it can only ever name vft_ust or vft_ust_base.
guard() { [[ $1 == vft_ust || $1 == vft_ust_base ]] || die "refusing to drop/create '$1'"; }
# -X: ignore any ~/.psqlrc. ON_ERROR_STOP: fail on the first bad statement.
psql_in() { local db=$1; shift; docker exec -i -e PGOPTIONS="-c client_min_messages=warning" "$C" psql -X -q -v ON_ERROR_STOP=1 -U "$U" -d "$db" -tA "$@"; }
admin() { psql_in postgres -c "$1"; }

# A fixed, obviously fake Admin (ticket 03), so session.sh Admin has someone to sign in as. Fixed timestamps keep
# every reset identical.
seed_fixtures() {
  psql_in "$1" <<'SQL'
insert into "User" (id, name, email, "privilegeLevel", "createdAt", "updatedAt")
values ('ust-admin', 'UST Admin', 'ust-admin@example.invalid', 'Admin', '2026-11-29', '2026-11-29')
on conflict (id) do update set name = excluded.name, email = excluded.email,
  "privilegeLevel" = excluded."privilegeLevel", "createdAt" = excluded."createdAt", "updatedAt" = excluded."updatedAt";
delete from "UserJurisdiction" where "userId" = 'ust-admin';
SQL
}

start=$(date +%s)

if [[ -n $REBUILD ]]; then
  guard "$BASE"
  echo "reset-ust-db.sh: rebuilding $BASE from $SRC (read only)"
  admin "drop database if exists $BASE with (force)"
  admin "create database $BASE"
  # pg_dump only reads $SRC. --no-owner/--no-acl: the copy belongs to the container user.
  docker exec "$C" sh -c "pg_dump -U \"\$POSTGRES_USER\" -Fc \"$SRC\" | pg_restore -U \"\$POSTGRES_USER\" --no-owner --no-acl --exit-on-error -d $BASE"
  seed_fixtures "$BASE"
  # Nobody may connect to the base, so TEMPLATE never fails with "being accessed by other users". The comment marks
  # a finished build; a half-built base (interrupted rebuild) has none, and reset refuses it.
  admin "alter database $BASE allow_connections false"
  admin "comment on database $BASE is 'reset-ust-db complete'"
fi

ok=$(admin "select shobj_description(oid, 'pg_database') from pg_database where datname = '$BASE'")
[[ $ok == 'reset-ust-db complete' ]] || die "$BASE is missing or incomplete; run with --rebuild-base"

guard "$TARGET"
# FORCE also ends the running server's pooled connections; Prisma reconnects on the next query.
admin "drop database if exists $TARGET with (force)"
admin "create database $TARGET template $BASE"
seed_fixtures "$TARGET"

counts=$(psql_in "$TARGET" -F ' ' -c 'select (select count(*) from "VoterRecord"), (select count(*) from "CommitteeMembership"),
  (select count(*) from _prisma_migrations), (select count(*) from "User")')
read -r voters members migrations users <<<"$counts"
echo "reset-ust-db.sh: $TARGET reset in $(($(date +%s) - start)) s: voters=$voters memberships=$members migrations=$migrations users=$users"

[[ -n $WARM ]] || exit 0
# Two requests: the first reconnects Prisma's pool after FORCE, the second proves it stays up.
for i in 1 2; do
  code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 60 "$URL/api/auth/session") || code=000
  if [[ $code == 000 && $i == 1 ]]; then echo "reset-ust-db.sh: nothing answering at $URL; warm-up skipped"; exit 0; fi
  [[ $code == 200 ]] || die "warm-up $i: $URL/api/auth/session returned $code (restart the server)"
done
echo "reset-ust-db.sh: warm-up ok ($URL/api/auth/session 200 twice)"
