#!/bin/bash
# Start the frontend (`next dev`, or a production build) against the LOCAL Docker Postgres, never a remote one.
# Usage: serve.sh [--prod [--rebuild]] [--port N] [--db NAME] [--host HOST]
#                 [--with-report-server [--report-port M]]
#   --prod                serve a production build (`next build`, then `next start`) from .next-ust, apart from
#                         the .next of a `next dev` in this checkout. The build is reused while build-stamp.sh's
#                         fingerprint matches .next-ust/ust-build.txt; otherwise it rebuilds first (~2-4 min),
#                         unless another server is serving .next-ust. A rebuild runs build:packages, which
#                         deletes and rewrites packages/*/dist and regenerates the Prisma client, so a
#                         `next dev` here can fail to compile meanwhile.
#   --rebuild             with --prod, build even if the stamp matches
#   --port N              frontend port (default 3000)
#   --db NAME             database in vft-postgres-1 (default: the container's POSTGRES_DB)
#   --host HOST           serve on http://HOST:PORT: sets NEXTAUTH_URL and AUTH_URL to it and binds
#                         next dev to 127.0.0.1 (default: http://localhost:PORT, bound to every interface).
#                         Use a *.localhost name: Next.js rewrites 127.0.0.1 to localhost, so Sign Out and
#                         other Auth.js redirects would land on localhost, which carries your own cookie.
#   --with-report-server  also start apps/report-server on the same DB, calling back to this server, with
#                         the same WEBHOOK_SECRET (env, else apps/frontend/.env) and its scheduled BOE re-scan
#                         off unless BOE_FLAGGING_RESCAN_ENABLED is set. It uploads reports to the R2 bucket in
#                         apps/report-server/.env, so that must be a dev bucket, never production's.
#   --report-port M       report-server port (default 8081)
# Exits if a port is taken. Logs to $LOG (default: $TMPDIR/run-frontend-<port>.log; the first line names the
# URL and DB) and, with --with-report-server, to $REPORT_LOG (default: $TMPDIR/run-frontend-report-<report-port>.log).
# Blocks; run it in the background. INT, TERM or HUP stops both servers; after a kill -9, stop them by PID
# from `lsof -tiTCP:<port> -sTCP:LISTEN`.
set -euo pipefail
SELF="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/$(basename "${BASH_SOURCE[0]}")"
cd "$(dirname "$SELF")/../../.."   # apps/frontend

die() { echo "serve.sh: $*" >&2; exit 1; }
PORT=3000
DB=
HOST=
REPORT=
REPORT_PORT=8081
PROD=
REBUILD=
while [[ $# -gt 0 ]]; do
  case $1 in
    --prod) PROD=1; shift ;;
    --rebuild) REBUILD=1; shift ;;
    --with-report-server) REPORT=1; shift ;;
    -h|--help) awk 'NR > 1 { if (!/^#/) exit; sub(/^# ?/, ""); print }' "$SELF"; exit 0 ;;
    --port|--db|--host|--report-port)
      [[ $# -ge 2 ]] || die "$1 needs a value"
      case $1 in
        --port) PORT=$2 ;;
        --db) DB=$2 ;;
        --host) HOST=$2 ;;
        --report-port) REPORT_PORT=$2 ;;
      esac
      shift 2 ;;
    *) die "unknown option $1" ;;
  esac
done
for p in "$PORT" "$REPORT_PORT"; do
  [[ $p =~ ^[1-9][0-9]{3,4}$ ]] && ((p <= 65535)) || die "bad port '$p' (1000-65535)"
done
[[ -z $REPORT || $PORT != "$REPORT_PORT" ]] || die "--port and --report-port must differ"
[[ -z $REBUILD || -n $PROD ]] || die "--rebuild needs --prod"
[[ -z $DB || $DB =~ ^[A-Za-z_][A-Za-z0-9_]*$ ]] || die "bad --db name '$DB'"
[[ -z $HOST || $HOST =~ ^[A-Za-z0-9.-]+$ ]] || die "bad --host '$HOST'"

# Fail on a taken port rather than share it with another server (often another worktree's).
ports=$PORT
[[ -z $REPORT ]] || ports="$PORT $REPORT_PORT"
for p in $ports; do
  pid=$(lsof -tiTCP:"$p" -sTCP:LISTEN 2>/dev/null | head -1 || true)
  [[ -z $pid ]] || die "port $p is in use by $(ps -o comm= -p "$pid") (pid $pid)"
done

C=vft-postgres-1
docker ps --format '{{.Names}}' | grep -qx "$C" || die "$C is not running (pnpm dev from the repo root starts it)"
U=$(docker exec $C printenv POSTGRES_USER)
P=$(docker exec $C printenv POSTGRES_PASSWORD)
D=${DB:-$(docker exec $C printenv POSTGRES_DB)}
[[ $(docker exec $C psql -U "$U" -d postgres -tAc "select 1 from pg_database where datname = '$D'") == 1 ]] ||
  die "database $D doesn't exist in $C"
# Compose's POSTGRES_PORT may differ from 5432. Use the running container's mapping.
DB_PORT=$(docker port "$C" 5432/tcp | awk -F: 'NR == 1 {print $NF}')
[[ $DB_PORT =~ ^[0-9]+$ ]] || die "$C has no published port for 5432/tcp"
enc() { node -e 'process.stdout.write(encodeURIComponent(process.argv[1]))' "$1"; }

ORIGIN="http://${HOST:-localhost}:$PORT"
NEXT_ARGS=()
[[ -z $HOST ]] || NEXT_ARGS=(--hostname 127.0.0.1)
LOG=${LOG:-${TMPDIR:-/tmp}/run-frontend-$PORT.log}
REPORT_LOG=${REPORT_LOG:-${TMPDIR:-/tmp}/run-frontend-report-$REPORT_PORT.log}
REPORT_URL=
[[ -z $REPORT ]] || REPORT_URL="http://localhost:$REPORT_PORT"
MODE=dev
[[ -z $PROD ]] || MODE="prod (.next-ust)"
line="serve.sh: $ORIGIN  db=$D  mode=$MODE  report-server=${REPORT_URL:-off}  log=$LOG"
echo "$line"
echo "$line" >"$LOG"

# The process env wins over apps/frontend/.env, which has had remote (Neon) DB URLs in it, and a
# NEXTAUTH_URL there would send auth redirects and invite links to another server.
export POSTGRES_PRISMA_URL="postgresql://$(enc "$U"):$(enc "$P")@localhost:$DB_PORT/$D"
export NEXTAUTH_URL="$ORIGIN" AUTH_URL="$ORIGIN" PORT="$PORT"

NEXT_CMD=(dev)
if [[ -n $PROD ]]; then
  export NEXT_DIST_DIR=.next-ust   # fixed: tsconfig.next-ust.json names it
  want=$("$(dirname "$SELF")/build-stamp.sh")
  have=$(cat "$NEXT_DIST_DIR/ust-build.txt" 2>/dev/null || true)
  if [[ -n $REBUILD || $want != "$have" ]]; then
    # Rebuilding would delete the files another server is serving from here. Only that build answers for its BUILD_ID.
    id=$(cat "$NEXT_DIST_DIR/BUILD_ID" 2>/dev/null || true)
    for pid in $([[ -z $id ]] || lsof -a -d cwd -c node -c next-server -Fpn 2>/dev/null |
      awk -v d="$PWD" '/^p/ { p = substr($0, 2) } $0 == "n" d { print p }'); do
      for p in $(lsof -nP -a -p "$pid" -iTCP -sTCP:LISTEN -Fn 2>/dev/null | sed -n 's/^n.*://p' | sort -u); do
        [[ $(curl -s -o /dev/null --max-time 15 -w '%{http_code}' "http://127.0.0.1:$p/_next/static/$id/_buildManifest.js" || true) != 200 ]] ||
          die "port $p (pid $pid) is serving $NEXT_DIST_DIR, which needs a rebuild. Stop that server first."
      done
    done
    echo "serve.sh: building $want into $NEXT_DIST_DIR (was ${have:-none}); log=$LOG" | tee -a "$LOG"
    rm -f "$NEXT_DIST_DIR/ust-build.txt"
    build_start=$(date +%s)
    # next build bundles packages/*/dist, which is gitignored, while the stamp covers packages/*/src.
    (cd ../.. && pnpm run build:packages) >>"$LOG" 2>&1 || die "building packages/ failed (see $LOG)"
    NODE_ENV=production npx next build --no-lint >>"$LOG" 2>&1 || die "next build failed (see $LOG)"
    echo "$want" >"$NEXT_DIST_DIR/ust-build.txt"
    echo "serve.sh: built in $(($(date +%s) - build_start)) s" | tee -a "$LOG"
  else
    echo "serve.sh: reusing the $want build in $NEXT_DIST_DIR" | tee -a "$LOG"
  fi
  NEXT_CMD=(start --port "$PORT")
fi

if [[ -z $REPORT ]]; then
  exec npx next "${NEXT_CMD[@]}" ${NEXT_ARGS[@]+"${NEXT_ARGS[@]}"} >>"$LOG" 2>&1
fi

# Both servers sign or check report callbacks with WEBHOOK_SECRET, so give both the same value: the
# process env's, else apps/frontend/.env's (parsed with dotenv, never sourced).
if [[ -z ${WEBHOOK_SECRET:-} && -f .env ]]; then
  WEBHOOK_SECRET=$(node -e '
    const dotenv = require(require.resolve("dotenv", { paths: ["../report-server"] }));
    process.stdout.write(dotenv.parse(require("fs").readFileSync(".env")).WEBHOOK_SECRET ?? "");')
fi
[[ -n ${WEBHOOK_SECRET:-} ]] || die "WEBHOOK_SECRET isn't set in the env or apps/frontend/.env"
export WEBHOOK_SECRET
# Signs the jobs the frontend sends. Both servers start here, so a new value each run is enough.
export START_JOB_SECRET="${START_JOB_SECRET:-$(openssl rand -hex 32)}"
[[ -f ../report-server/public/tailwind.css ]] || pnpm --dir ../report-server run build:css >/dev/null
# The callback is server to server, so it goes to the address the frontend listens on.
CALLBACK="http://localhost:$PORT/api/reportComplete"
[[ -z $HOST ]] || CALLBACK="http://127.0.0.1:$PORT/api/reportComplete"
line="serve.sh: report-server $REPORT_URL  db=$D  callback=$CALLBACK  log=$REPORT_LOG"
echo "$line" | tee -a "$LOG" >"$REPORT_LOG"

# Each server runs in its own process group (set -m), so stopping signals exactly those groups.
# </dev/null: a background group that reads the terminal is stopped (nodemon reads stdin).
set -m
stop() {
  trap - EXIT INT TERM
  for pgid in $(jobs -p); do kill -TERM -- "-$pgid" 2>/dev/null || true; done
  wait 2>/dev/null || true
}
trap stop EXIT
trap 'stop; exit 130' INT
trap 'stop; exit 143' TERM
# The report server reads its R2 settings from apps/report-server/.env. The process env wins over
# the DB URL, port and callback there. Its scheduled BOE re-scan is off unless the env turns it
# on, so it can't change the test DB in the middle of a run.
(cd ../report-server && PORT="$REPORT_PORT" CALLBACK_URL="$CALLBACK" \
  BOE_FLAGGING_RESCAN_ENABLED="${BOE_FLAGGING_RESCAN_ENABLED:-false}" exec pnpm dev) \
  </dev/null >>"$REPORT_LOG" 2>&1 &
report_pid=$!
PDF_SERVER_URL="$REPORT_URL" npx next "${NEXT_CMD[@]}" ${NEXT_ARGS[@]+"${NEXT_ARGS[@]}"} </dev/null >>"$LOG" 2>&1 &
web_pid=$!
# Bash 3.2 (macOS) has no `wait -n`, so poll; if either server exits, stop the other.
while kill -0 "$report_pid" 2>/dev/null && kill -0 "$web_pid" 2>/dev/null; do sleep 1; done
die "a server exited, so both are stopped (see $LOG and $REPORT_LOG)"
