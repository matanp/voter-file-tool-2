#!/bin/bash
# Reset the persona-run database `vft_ust` to a pristine copy, in about a second.
# Usage: reset-ust-db.sh [--rebuild-base] [--url URL] [--no-warm] [--db vft_ust] [--container frontend-postgres-1]
#   (no option)     drop vft_ust and copy it from vft_ust_base (CREATE DATABASE ... TEMPLATE), then seed fixtures:
#                   a fake Admin `ust-admin` and no sessions, so sign in again after each reset with
#                   `session.sh --db vft_ust --user ust-admin Admin` (always name the user: a plain `Admin`
#                   picks the first Admin by id, which can be a real one copied from postgres1)
#   --rebuild-base  first rebuild vft_ust_base from $POSTGRES_DB (postgres1) with pg_dump | pg_restore (~12 s)
#   --url URL       server to warm afterwards (default http://127.0.0.1:3003); skipped if nothing listens there.
#                   The warm-up signs in as the Admin fixture, so it fails if the server can't reach vft_ust.
#                   It only warms next dev. A report server (serve.sh --with-report-server) has no endpoint to
#                   warm, so the reset says how many of its connections it ended; each one fails one report job.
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
    --url) [[ ${2:-} == http* ]] || die "--url needs an http(s) URL"; URL=$2; shift 2 ;;
    --no-warm) WARM=; shift ;;
    --db) TARGET=${2:?--db needs a value}; shift 2 ;;
    --container) C=${2:?--container needs a value}; shift 2 ;;
    -h|--help) sed -n '2,15p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) die "unknown option $1" ;;
  esac
done

[[ $C == frontend-postgres-1 ]] || die "refusing container '$C': only frontend-postgres-1"
[[ $TARGET == vft_ust ]] || die "refusing --db '$TARGET': only vft_ust"
docker ps --format '{{.Names}}' | grep -qx "$C" || die "$C is not running"

U=$(docker exec "$C" printenv POSTGRES_USER) || die "$C has no POSTGRES_USER"
SRC=$(docker exec "$C" printenv POSTGRES_DB) || die "$C has no POSTGRES_DB"
# The name check alone can't tell this project's container from another compose project's "frontend" one.
[[ $SRC == postgres1 ]] || die "$C has POSTGRES_DB '$SRC', expected postgres1; is it this project's container?"
# Every DROP/CREATE goes through this, so it can only ever name vft_ust or vft_ust_base.
guard() { [[ $1 == vft_ust || $1 == vft_ust_base ]] || die "refusing to drop/create '$1'"; }
# -X: ignore any ~/.psqlrc. ON_ERROR_STOP: fail on the first bad statement. psql_in reads SQL on stdin
# (docker exec -i); psql_c runs -c SQL and leaves the caller's stdin alone.
PSQL=(psql -X -q -v ON_ERROR_STOP=1 -tA)
psql_in() { local db=$1; shift; docker exec -i -e PGOPTIONS="-c client_min_messages=warning" "$C" "${PSQL[@]}" -U "$U" -d "$db" "$@"; }
psql_c() { local db=$1; shift; docker exec -e PGOPTIONS="-c client_min_messages=warning" "$C" "${PSQL[@]}" -U "$U" -d "$db" "$@"; }
admin() { psql_c postgres -c "$1"; }

# A fixed, obviously fake Admin, so session.sh --user ust-admin Admin has someone to sign in as. Fixed timestamps keep
# every reset identical. Sessions copied from postgres1 are deleted, so a persona server never accepts the
# developer's real localhost cookie; persona sign-ins come from session.sh after each reset.
seed_fixtures() {
  psql_in "$1" <<'SQL'
delete from "Session";
insert into "User" (id, name, email, "privilegeLevel", "createdAt", "updatedAt")
values ('ust-admin', 'UST Admin', 'ust-admin@example.invalid', 'Admin', '2026-11-29', '2026-11-29')
on conflict (id) do update set name = excluded.name, email = excluded.email,
  "privilegeLevel" = excluded."privilegeLevel", "createdAt" = excluded."createdAt", "updatedAt" = excluded."updatedAt";
delete from "UserJurisdiction" where "userId" = 'ust-admin';
SQL
}

if [[ -n $REBUILD ]]; then
  rebuild_start=$(date +%s)
  guard "$BASE"
  echo "reset-ust-db.sh: rebuilding $BASE from $SRC (read only)"
  admin "drop database if exists $BASE with (force)"
  admin "create database $BASE"
  # pg_dump only reads $SRC. --no-owner/--no-acl: the copy belongs to the container user.
  docker exec "$C" bash -o pipefail -c "pg_dump -U \"\$POSTGRES_USER\" -Fc \"$SRC\" | pg_restore -U \"\$POSTGRES_USER\" --no-owner --no-acl --exit-on-error -d $BASE"
  seed_fixtures "$BASE"
  # Nobody may connect to the base, so TEMPLATE never fails with "being accessed by other users". The comment marks
  # a finished build; a half-built base (interrupted rebuild) has none, and reset refuses it.
  admin "alter database $BASE allow_connections false"
  admin "comment on database $BASE is 'reset-ust-db complete'"
  echo "reset-ust-db.sh: $BASE rebuilt in $(($(date +%s) - rebuild_start)) s"
fi
start=$(date +%s)

ok=$(admin "select shobj_description(oid, 'pg_database') from pg_database where datname = '$BASE'")
[[ $ok == 'reset-ust-db complete' ]] || die "$BASE is missing or incomplete; run with --rebuild-base"

guard "$TARGET"
# FORCE also ends the running server's pooled connections; Prisma reconnects on the next query.
# serve.sh tags the report server's connections, which the warm-up below can't reach.
n=$(admin "select count(*) from pg_stat_activity where datname = '$TARGET' and application_name <> 'vft-report-server'")
r=$(admin "select count(*) from pg_stat_activity where datname = '$TARGET' and application_name = 'vft-report-server'")
[[ $n == 0 ]] || echo "reset-ust-db.sh: ending $n connection(s) to $TARGET"
admin "drop database if exists $TARGET with (force)"
admin "create database $TARGET template $BASE"
seed_fixtures "$TARGET"

counts=$(psql_c "$TARGET" -F ' ' -c 'select (select count(*) from "VoterRecord"), (select count(*) from "CommitteeMembership"),
  (select count(*) from _prisma_migrations), (select count(*) from "User")')
read -r voters members migrations users <<<"$counts"
echo "reset-ust-db.sh: $TARGET reset in $(($(date +%s) - start)) s: voters=$voters memberships=$members migrations=$migrations users=$users"
[[ $r == 0 ]] || echo "reset-ust-db.sh: WARNING: ended $r report-server connection(s); the next $r report job(s) may fail. Restart serve.sh to avoid that." >&2

[[ -n $WARM ]] || exit 0
# Without a session cookie /api/auth/session never queries the DB, so sign in as the Admin fixture: the reply
# names that user only if the server read the Session row from the fresh vft_ust. Errors in the DB lookup still
# return 200 with a null body, so check the body, not just the status. The token uses session.sh's prefix, so
# session.sh --db vft_ust --cleanup also removes it if this script is interrupted.
tok="run-frontend-reset-warm-$(date +%s)"
psql_c "$TARGET" -c "insert into \"Session\" (\"sessionToken\", \"userId\", expires, \"updatedAt\")
  values ('$tok', 'ust-admin', now() + interval '10 minutes', now())" >/dev/null
trap 'psql_c "$TARGET" -c "delete from \"Session\" where \"sessionToken\" = '"'"'$tok'"'"'" >/dev/null || true' EXIT
# Each pooled connection that FORCE ended fails one query ("Server has closed the connection"), and Prisma then
# replaces it. Absorb those failures here, before the persona arrives: allow one failed try per ended connection,
# and require two successes in a row.
ok=0 fails=0
for ((i = 1; i <= n + 2; i++)); do
  rc=0
  body=$(curl -sS --max-time 120 -H "Cookie: authjs.session-token=$tok" -w '\n%{http_code}' "$URL/api/auth/session" 2>&1) || rc=$?
  if [[ $rc == 7 && $i == 1 ]]; then echo "reset-ust-db.sh: nothing listening at $URL; warm-up skipped"; exit 0; fi
  [[ $rc == 0 ]] || die "warm-up: curl $URL/api/auth/session failed (curl exit $rc; 28 = no answer in 120 s). Restart the server."
  code=${body##*$'\n'}
  if [[ $code == 200 && $body == *ust-admin@example.invalid* && $body == *'"privilegeLevel":"Admin"'* ]]; then
    ok=$((ok + 1)); [[ $ok == 2 ]] && break
  else
    ok=0 fails=$((fails + 1))
  fi
done
[[ $ok == 2 ]] || die "warm-up: $URL/api/auth/session didn't return the Admin fixture's session twice in a row ($fails failed tries; server not on a working $TARGET?). Restart the server."
echo "reset-ust-db.sh: warm-up ok (signed-in /api/auth/session read $TARGET; $fails stale pooled connection(s) flushed)"
