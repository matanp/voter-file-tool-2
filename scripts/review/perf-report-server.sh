#!/usr/bin/env bash
# Measure the compiled report server in a Linux container on a throwaway copy of the simulated-user database.
# Usage: perf-report-server.sh build | db | list | run [--runs N] [--rows N] [--no-warmup] <group>... | queries | drop
#   build    build the server image from the last commit (uncommitted changes are left out)
#   db       (re)create vft_perf_rs from vft_ust_base, apply the image's migrations and add pg_stat_statements
#   list     the cases `run` accepts
#   run      one case, or cases joined by + to send them together: run roster-pdf import+roster-town-pdf
#            --runs: measured runs after one discarded warm-up (default 5). --rows: size of the absentee or import file.
#            --no-warmup: skip the warm-up. An import over 200,000 rows needs it, with --runs 1.
#            Prints a summary; raw numbers go to perf-report-server/ in the current review run. Exit 2 = a job failed.
#   queries  statements from the last group's measured runs, all added up: calls, total ms, rows, SQL
#   drop     delete vft_perf_rs
# PERF_DB_DELAY_MS (default 0) adds that much to every database round trip. Production's server and database are far apart.
# PERF_MEMORY_MB (default 3000) is the container's limit. It is far above the box's on purpose: Docker here has too little swap to
# act like the box, so jobs would be killed that only slow down there. The output says how much a job needs instead.
# Nothing leaves this machine: storage and the callback are local stand-ins, and report output is counted, not kept.
# An import changes vft_perf_rs, so run `db` again afterwards.
set -euo pipefail
source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/lib.sh"
cd "$REVIEW_REPO_ROOT"

C=vft-postgres-1
DB=vft_perf_rs
BASE=vft_ust_base
HARNESS=scripts/review/perf-report-server
MEMORY=${PERF_MEMORY_MB:-3000}
LABEL=vft-perf-report-server
COMMIT=$(git rev-parse --short=12 HEAD)
# Named after what goes into it, so a commit that only touches docs or this harness needs no rebuild.
IMAGE=vft-perf-report-server:$({ git rev-parse HEAD:apps/report-server HEAD:packages HEAD:apps/frontend/prisma HEAD:pnpm-lock.yaml HEAD:tsconfig.base.json; cat "$HARNESS/Dockerfile"; } | git hash-object --stdin | cut -c1-12)
die() { echo "perf-report-server.sh: $*" >&2; exit 1; }
usage() { sed -n '3,/^set /p' "$REVIEW_REPO_ROOT/scripts/review/perf-report-server.sh" | sed '$d' | sed 's/^# \{0,1\}//' >&2; exit 1; }
DELAY=${PERF_DB_DELAY_MS:-0}
[[ $MEMORY =~ ^[0-9]+$ && $DELAY =~ ^[0-9]+$ ]] || die "PERF_MEMORY_MB and PERF_DB_DELAY_MS must be whole numbers"

need_db_server() {
  docker ps --format '{{.Names}}' | grep -qx "$C" || die "$C is not running"
  U=$(docker exec "$C" printenv POSTGRES_USER)
}
sql() { local db=$1; shift; docker exec "$C" psql -X -q -v ON_ERROR_STOP=1 -U "$U" -d "$db" "$@"; }
need_image() { docker image inspect "$IMAGE" >/dev/null 2>&1 || die "no image for this code; run build first"; }

# A container that was killed can leave sessions open here for a while. With no container of ours running, they are dead.
free_db() {
  [[ -z $(docker ps -q --filter "label=$LABEL") ]] || die "another perf-report-server run is using $DB; wait for it"
  sql postgres -tAc "select pg_terminate_backend(pid) from pg_stat_activity where datname = '$DB'" >/dev/null
  sql postgres -c "drop database if exists $DB"
}

# Runs the image next to the database, with vft_perf_rs as its only database.
in_container() {
  local p enc net
  p=$(docker exec "$C" printenv POSTGRES_PASSWORD)
  enc() { node -e 'process.stdout.write(encodeURIComponent(process.argv[1]))' "$1"; }
  net=$(docker inspect "$C" --format '{{range $name, $_ := .NetworkSettings.Networks}}{{$name}}{{"\n"}}{{end}}' | head -1)
  POSTGRES_PRISMA_URL="postgresql://$(enc "$U"):$(enc "$p")@$C:5432/$DB" \
    docker run --rm --init --label "$LABEL" --network "$net" -e POSTGRES_PRISMA_URL "$@"
}

case ${1:-} in
  build)
    [[ -z $(git status --porcelain -- apps/report-server packages apps/frontend/prisma pnpm-lock.yaml) ]] ||
      echo "perf-report-server.sh: warning: uncommitted changes are not in the image" >&2
    git archive --add-file="$HARNESS/Dockerfile" HEAD | docker build -t "$IMAGE" - ;;
  db)
    need_db_server
    need_image
    # reset-ust-db.sh leaves this comment only on a finished base.
    [[ $(sql postgres -tAc "select shobj_description(oid, 'pg_database') from pg_database where datname = '$BASE'") == 'reset-ust-db complete' ]] ||
      die "$BASE is missing or incomplete; build it with run-frontend's reset-ust-db.sh --rebuild-base"
    free_db
    sql postgres -c "create database $DB template $BASE"
    in_container -e CHECKPOINT_DISABLE=1 -w /repo/packages/shared-prisma "$IMAGE" \
      pnpm exec prisma migrate deploy --schema=../../apps/frontend/prisma/schema.prisma | tail -2
    sql "$DB" -c "create extension if not exists pg_stat_statements" -c "vacuum analyze"
    echo "perf-report-server.sh: $DB ready" ;;
  list)
    need_image
    docker run --rm -v "$REVIEW_REPO_ROOT/$HARNESS:/harness:ro" "$IMAGE" node /harness/driver.cjs --list ;;
  run)
    shift
    [[ $# -gt 0 ]] || usage
    need_db_server
    need_image
    [[ $(sql postgres -tAc "select 1 from pg_database where datname = '$DB'") == 1 ]] || die "$DB is missing; run db first"
    review_use_active_dir
    out=$REVIEW_DIR/perf-report-server
    mkdir -p "$out"
    [[ -z $(docker ps -q --filter "label=$LABEL") ]] || die "another perf-report-server run is in progress; wait for it"
    # Idle CPU, not load average: load stays high for minutes after a build and counts waiting processes.
    idle=unknown
    if [[ $(uname) == Darwin ]]; then idle=$(top -l 3 -n 0 -s 1 | awk '/CPU usage/ { v = $7 } END { print int(v) }'); fi
    [[ $idle == unknown || $idle -ge 60 ]] ||
      echo "perf-report-server.sh: WARNING: only $idle% of this machine's CPU is idle; timings may be too slow" >&2
    conditions="commit $COMMIT, $(uname -m), 2 CPUs, ${MEMORY} MB, ${DELAY} ms database delay, $idle% of host CPU idle"
    echo "perf-report-server.sh: $conditions"
    # The sleep lets delayed connection-close packets leave before the container's network goes away.
    in_container --cpus 2 --memory "${MEMORY}m" --memory-swap "${MEMORY}m" --shm-size 64m \
      -e PERF_OUT_DIR=/out -e PERF_CONDITIONS="$conditions" \
      -v "$REVIEW_REPO_ROOT/$HARNESS:/harness:ro" -v "$out:/out" --cap-add NET_ADMIN "$IMAGE" \
      sh -c 'd=$1; shift; [ "$d" = 0 ] || tc qdisc add dev eth0 root netem delay "${d}ms" || exit 1; node /harness/driver.cjs "$@"; code=$?
        sleep 1; exit $code' _ "$DELAY" "$@" ||
      { code=$?; echo "perf-report-server.sh: exit $code; server output is in $out/server.log" >&2; exit "$code"; }
    echo "perf-report-server.sh: raw numbers in $out/results.jsonl" ;;
  queries)
    need_db_server
    sql "$DB" -c "select calls, round(total_exec_time::numeric, 1) as total_ms, rows, left(query, 1500) as query
      from pg_stat_statements where dbid = (select oid from pg_database where datname = current_database())
        and query not ilike '%pg_stat_statements%'
      order by total_exec_time desc limit 40" ;;
  drop)
    need_db_server
    free_db ;;
  *) usage ;;
esac
