#!/usr/bin/env bash
# Serve a production build of the frontend for local timing, on a throwaway local database.
# Usage: perf-app.sh db | build | start [port] | queries [--reset] | drop
#   db       (re)create vft_perf from vft_ust_base, apply this checkout's migrations and add pg_stat_statements;
#            refuses while anything is connected
#   build    build the shared packages, then next build (prints first-load JS per route)
#   start    next start on http://localhost:<port> (default 3210); blocks, so run it in the background
#   queries  statements the app has run on vft_perf: calls, total ms, rows, SQL. --reset clears them first,
#            so reset, do one thing in the app, then run it again to see that action's queries
#   drop     delete vft_perf
# Sign in with run-frontend's session.sh --db vft_perf --user local-admin Admin. Writes only ever reach vft_perf.
# PostHog is off; R2, Ably and the report server get dummy values, so reports and uploads don't work.
# Run from a worktree without apps/frontend/.env*: Next loads those files itself and they can name production.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../../apps/frontend"

C=vft-postgres-1
DB=vft_perf
BASE=vft_ust_base
die() { echo "perf-app.sh: $*" >&2; exit 1; }
docker ps --format '{{.Names}}' | grep -qx "$C" || die "$C is not running"
U=$(docker exec "$C" printenv POSTGRES_USER)
sql() { local db=$1; shift; docker exec "$C" psql -X -q -v ON_ERROR_STOP=1 -U "$U" -d "$db" "$@"; }

app_env() {
  local f p port=$1
  for f in .env .env.*; do
    [[ ! -e $f || $f == .env.example ]] || die "apps/frontend/$f exists; use a worktree without env files"
  done
  [[ -d node_modules ]] || die "run pnpm install first"
  p=$(docker exec "$C" printenv POSTGRES_PASSWORD)
  enc() { node -e 'process.stdout.write(encodeURIComponent(process.argv[1]))' "$1"; }
  local db_port
  db_port=$(docker port "$C" 5432/tcp | awk -F: 'NR == 1 {print $NF}')
  POSTGRES_PRISMA_URL="postgresql://$(enc "$U"):$(enc "$p")@localhost:$db_port/$DB"
  export POSTGRES_PRISMA_URL
  export NEXTAUTH_URL="http://localhost:$port" AUTH_URL="http://localhost:$port"
  export AUTH_SECRET=local-only AUTH_GOOGLE_ID=x AUTH_GOOGLE_SECRET=x WEBHOOK_SECRET=x
  export R2_ACCOUNT_ID=x R2_ACCESS_KEY_ID=x R2_SECRET_ACCESS_KEY=x R2_BUCKET_NAME=x
  export ABLY_API_KEY=x.x:x PDF_SERVER_URL=http://localhost:9
  export NEXT_PUBLIC_POSTHOG_KEY="" SENTRY_ENVIRONMENT=development
  unset SENTRY_AUTH_TOKEN
}

case ${1:-} in
  db)
    # reset-ust-db.sh leaves this comment only on a finished base.
    [[ $(sql postgres -tAc "select shobj_description(oid, 'pg_database') from pg_database where datname = '$BASE'") == 'reset-ust-db complete' ]] ||
      die "$BASE is missing or incomplete; build it with run-frontend's reset-ust-db.sh --rebuild-base"
    app_env 3210
    # No "with (force)": if another session is measuring on vft_perf, this fails instead of cutting it off.
    sql postgres -c "drop database if exists $DB"
    sql postgres -c "create database $DB template $BASE"
    # The base can be behind this checkout's schema, and pages then render an error with status 200.
    npx prisma migrate deploy | tail -2
    sql "$DB" -c "create extension if not exists pg_stat_statements" -c "vacuum analyze"
    echo "perf-app.sh: $DB ready" ;;
  build)
    app_env 3210
    # next build reads packages/*/dist, which is untracked and goes stale after an edit or a pull.
    (cd ../.. && pnpm run build:packages)
    exec npx next build ;;
  start)
    port=${2:-3210}
    [[ $port =~ ^[1-9][0-9]{3,4}$ ]] && ((port <= 65535)) || die "bad port '$port' (1000-65535)"
    ! lsof -tiTCP:"$port" -sTCP:LISTEN >/dev/null 2>&1 || die "port $port is in use"
    [[ -f .next/BUILD_ID ]] || die "no production build; run build first"
    app_env "$port"
    # next start warns about output: standalone. Ignore it: the standalone server 404s on static JS here.
    exec npx next start --hostname 127.0.0.1 -p "$port" ;;
  queries)
    this="(select oid from pg_database where datname = current_database())"
    if [[ ${2:-} == --reset ]]; then
      sql "$DB" -tAc "select pg_stat_statements_reset(0, $this, 0)" >/dev/null
      echo "perf-app.sh: query stats cleared"
    else
      sql "$DB" -c "select calls, round(total_exec_time::numeric, 1) as total_ms, rows, query
        from pg_stat_statements where dbid = $this and query not ilike '%pg_stat_statements%'
        order by total_exec_time desc"
    fi ;;
  drop)
    sql postgres -c "drop database if exists $DB" ;;
  *) sed -n "2,13p" ../../scripts/review/perf-app.sh | sed "s/^# \{0,1\}//" >&2; exit 1 ;;
esac
