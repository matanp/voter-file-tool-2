# Shared by the commands in scripts/local/. Source it (Bash 3.2 or later); don't run it.
# File descriptors 7, 8 and 9 hold the locks. Start every child that can outlive its caller with 7>&- 8>&- 9>&-, or it
# keeps the lock.

ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd -P)
FRONTEND=$ROOT/apps/frontend
REPORT_SERVER=$ROOT/apps/report-server
DEFAULT_PG_CONTAINER=vft-postgres-1
KEEP_UNDO=10
KEEP_ROUTINE=3
SETTINGS="LOCAL_DATA_DIR LOCAL_BACKUP_DIR LOCAL_FILES_DIR LOCAL_APP_PORT LOCAL_REPORT_PORT LOCAL_STORAGE_PORT
LOCAL_PG_CONTAINER LOCAL_STATE_DIR LOCAL_LEDGER_FILE LOCAL_OWN_PAGES"

say() { echo "$*"; }
die() { echo "$*" >&2; exit 1; }

# Prints the comment block at the top of the command.
show_help() { awk 'NR > 1 { if (!/^#/) exit; sub(/^# ?/, ""); print }' "$0"; }

need() {
  command -v "$1" >/dev/null || die "$1 isn't installed, or isn't on the PATH."
}

load_settings() {
  local file=${LOCAL_SETTINGS_FILE:-$ROOT/scripts/local/settings.env} line key value n=0 dir port
  if [[ -f $file ]]; then
    while IFS= read -r line || [[ -n $line ]]; do
      n=$((n + 1))
      line=${line%$'\r'}
      [[ -n ${line//[[:space:]]/} && $line != \#* ]] || continue
      [[ $line =~ ^([A-Z_]+)=(.*)$ ]] || die "Line $n of $file isn't KEY=value."
      key=${BASH_REMATCH[1]} value=${BASH_REMATCH[2]}
      [[ " ${SETTINGS//$'\n'/ } " == *" $key "* ]] || die "Line $n of $file has an unknown setting, $key."
      [[ $value =~ ^\"(.*)\"$ || $value =~ ^\'(.*)\'$ ]] && value=${BASH_REMATCH[1]}
      [[ -n ${!key:-} ]] || printf -v "$key" '%s' "$value"
    done <"$file"
  elif [[ -n ${LOCAL_SETTINGS_FILE:-} ]]; then
    die "The settings file $file doesn't exist."
  fi

  LOCAL_DATA_DIR=${LOCAL_DATA_DIR:-$HOME/.local/share/voter-file-tool}
  LOCAL_BACKUP_DIR=${LOCAL_BACKUP_DIR:-$LOCAL_DATA_DIR/backups}
  LOCAL_FILES_DIR=${LOCAL_FILES_DIR:-$LOCAL_DATA_DIR/app files}
  LOCAL_APP_PORT=${LOCAL_APP_PORT:-3000}
  LOCAL_REPORT_PORT=${LOCAL_REPORT_PORT:-8080}
  LOCAL_STORAGE_PORT=${LOCAL_STORAGE_PORT:-9100}
  LOCAL_PG_CONTAINER=${LOCAL_PG_CONTAINER:-$DEFAULT_PG_CONTAINER}
  LOCAL_STATE_DIR=${LOCAL_STATE_DIR:-$ROOT/.local-app}
  LOCAL_LEDGER_FILE=${LOCAL_LEDGER_FILE:-.claude/customisations.md}
  LOCAL_OWN_PAGES=${LOCAL_OWN_PAGES:-}

  for key in LOCAL_BACKUP_DIR LOCAL_FILES_DIR LOCAL_STATE_DIR; do
    dir=${!key}
    [[ $dir != "~/"* ]] || dir=$HOME/${dir:2}
    [[ $dir == /* ]] || die "$key must be a full path, starting with / or ~/."
    [[ $key == LOCAL_STATE_DIR || $dir/ != "$ROOT"/* ]] ||
      die "$key is inside the repo. It holds voter data, so put it somewhere else."
    printf -v "$key" '%s' "$dir"
  done
  for key in LOCAL_LEDGER_FILE LOCAL_OWN_PAGES; do
    [[ /${!key}/ != */../* && ${!key} != /* ]] || die "$key must be a path inside the repo, without a / at the start."
  done
  for key in LOCAL_APP_PORT LOCAL_REPORT_PORT LOCAL_STORAGE_PORT; do
    port=${!key}
    { [[ $port =~ ^[1-9][0-9]{3,4}$ ]] && ((port <= 65535)); } || die "$key must be a port from 1000 to 65535."
  done
  ((LOCAL_APP_PORT != LOCAL_REPORT_PORT && LOCAL_APP_PORT != LOCAL_STORAGE_PORT &&
    LOCAL_REPORT_PORT != LOCAL_STORAGE_PORT)) || die "The app, report and storage ports must all differ."

  LOGS=$LOCAL_STATE_DIR/logs
  mkdir -p "$LOGS" || die "Couldn't create $LOGS."
  chmod 700 "$LOCAL_STATE_DIR"   # the logs can hold voter data
}

# take_lock git|run|backup SECONDS WHAT: wait up to SECONDS for the lock, saying that WHAT holds it. The lock goes when
# this process ends, however it ends. A command that needs more than one takes them in that order.
# The backup lock is per backup folder, because several checkouts can share one. It's kept in the home folder, not with
# the backups, because locks aren't reliable on a Windows drive.
# perl, because macOS has no flock command. Its lock belongs to the descriptor it shares with this shell.
take_lock() {
  local fd=9 folder dir=${XDG_STATE_HOME:-$HOME/.local/state}/voter-file-tool
  case $1 in
    git) exec 7>>"$LOCAL_STATE_DIR/git.lock"; fd=7 ;;
    run) exec 8>>"$LOCAL_STATE_DIR/run.lock"; fd=8 ;;
    backup)
      mkdir -p "$dir"
      # Its device and inode, because one folder can be spelled several ways, by a link or by letter case.
      folder=$(perl -e 'my @s = stat $ARGV[0] or exit 1; print "$s[0]-$s[1]"' "$LOCAL_BACKUP_DIR") ||
        die "Couldn't open the backup folder $LOCAL_BACKUP_DIR."
      exec 9>>"$dir/backups-$folder.lock" ;;
  esac
  perl -MFcntl=:flock -e '
    my ($fd, $seconds, $what) = @ARGV;
    $| = 1;
    open(my $lock, ">>&=", $fd) or exit 1;
    exit 0 if flock($lock, LOCK_EX | LOCK_NB);
    print "Waiting for $what to finish.\n";
    $SIG{ALRM} = sub { exit 1 };
    alarm $seconds;
    exit(flock($lock, LOCK_EX) ? 0 : 1);
  ' "$fd" "$2" "$3" || die "Gave up waiting for $3 to finish. Try again in a few minutes."
}

# --- Processes ---

# Prints something that stays the same for the life of a process and differs for a later one with the same PID.
# Fails if the process is gone. On Linux it isn't the start time from ps, which shifts when the clock is corrected.
process_id() {
  local stat
  if [[ -r /proc/self/stat ]]; then
    stat=$(cat "/proc/$1/stat" 2>/dev/null) || return 1
    # The name, in parentheses, can contain spaces. After it come the state (field 3) and, at 22, the start time.
    set -- ${stat##*) }
    [[ $1 != Z ]] || return 1
    echo "$(cat /proc/sys/kernel/random/boot_id) ${20}"
  else
    # Fixed zone and language, or the same process reads differently after the laptop's time zone changes.
    TZ=UTC LC_ALL=C ps -o lstart= -p "$1" 2>/dev/null
  fi
}

# service_running NAME: true if the process start recorded for NAME is still that process. Sets SERVICE_PID, and
# SERVICE_SETUP to the fingerprint it was started with.
service_running() {
  local file=$LOCAL_STATE_DIR/$1.pid recorded
  SERVICE_PID= SERVICE_SETUP=
  [[ -f $file ]] || return 1
  { read -r SERVICE_PID && read -r recorded && read -r SERVICE_SETUP; } <"$file" || return 1
  [[ $SERVICE_PID =~ ^[1-9][0-9]*$ && -n $recorded ]] || return 1
  # Unquoted echo: ps pads its output, and read strips the padding.
  [[ $(echo $(process_id "$SERVICE_PID")) == "$(echo $recorded)" ]]
}

# spawn LOG COMMAND...: run COMMAND in its own session, so nothing that ends this shell or its terminal reaches it.
# Sets SPAWNED to its PID, which is also its process group. The previous log is kept as LOG.previous.
spawn() {
  local log=$1
  shift
  [[ ! -f $log ]] || mv -f "$log" "$log.previous"
  perl -MPOSIX=setsid -e 'setsid() != -1 or die "setsid: $!\n"; exec { $ARGV[0] } @ARGV or die "$ARGV[0]: $!\n"' \
    "$@" </dev/null >"$log" 2>&1 7>&- 8>&- 9>&- &
  SPAWNED=$!
  disown "$SPAWNED"   # or Bash reports its end on our output
}

# start_service NAME SETUP COMMAND...
start_service() {
  local name=$1 setup=$2
  shift 2
  spawn "$LOGS/$name.log" "$@"
  printf '%s\n%s\n%s\n' "$SPAWNED" "$(process_id "$SPAWNED" || echo gone)" "$setup" >"$LOCAL_STATE_DIR/$name.pid"
}

# The report server's Chrome is in a process group of its own, so it would outlive a kill of the server's group. Paused
# first, the server can't start another one meanwhile.
kill_service() {
  local child children
  kill -STOP "$1" 2>/dev/null || true
  children=$(ps -eo pid=,ppid= | awk -v parent="$1" '$2 == parent { print $1 }')
  for child in $children "$1"; do kill -KILL -- "-$child" 2>/dev/null || true; done
}

# stop_service NAME TITLE: stop it if it's running, and wait until it's gone.
stop_service() {
  local pid i
  if service_running "$1"; then
    pid=$SERVICE_PID
    say "Stopping $2."
    kill -TERM -- "-$pid" 2>/dev/null || true
    for ((i = 0; i < 75; i++)); do
      service_running "$1" || break
      ((i != 50)) || kill_service "$pid"
      sleep 0.2
    done
    ! service_running "$1" || die "Couldn't stop $2 (process $pid)."
  fi
  rm -f "$LOCAL_STATE_DIR/$1.pid"
}

# `next dev` in this checkout writes to the same .next folder as the build.
refuse_dev_server() {
  local pid args cwd
  while read -r pid args; do
    [[ $args =~ (^|[ /])next\ dev( |$) ]] || continue
    if [[ -r /proc/self/stat ]]; then
      cwd=$(readlink "/proc/$pid/cwd" 2>/dev/null || true)
    else
      cwd=$(lsof -a -p "$pid" -d cwd -Fn 2>/dev/null | sed -n 's/^n//p' || true)
    fi
    [[ $cwd != "$FRONTEND" ]] ||
      die "A development server is running from this folder (process $pid). Stop it first, then try again."
  done < <(ps -eo pid=,args=)
}

port_in_use() {
  (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null || (exec 3<>"/dev/tcp/::1/$1") 2>/dev/null
}

# --- Database ---

load_database() {
  local out
  need node
  out=$(node "$ROOT/scripts/local/database-url.mjs" "$FRONTEND") || exit 1
  { read -r DATABASE_URL; read -r DATABASE_PORT; read -r DATABASE_NAME; } <<<"$out"
}

# Starts the Postgres container if it isn't running, and checks that it's the server the app's address points at.
ensure_postgres() {
  local i state ports
  need docker
  docker info >/dev/null 2>&1 || die "Docker isn't running. Start it, then try again."
  state=$(docker container inspect -f '{{.State.Running}}' "$LOCAL_PG_CONTAINER" 2>/dev/null) || state=missing
  if [[ $state == missing ]]; then
    [[ $LOCAL_PG_CONTAINER == "$DEFAULT_PG_CONTAINER" ]] ||
      die "The database container $LOCAL_PG_CONTAINER doesn't exist (LOCAL_PG_CONTAINER)."
    say "Creating the database server."
    docker compose -f "$ROOT/compose.yaml" --env-file "$FRONTEND/.env" up -d >"$LOGS/postgres.log" 2>&1 ||
      die "Couldn't create the database server. Details: $LOGS/postgres.log"
  elif [[ $state != true ]]; then
    say "Starting the database server."
    docker start "$LOCAL_PG_CONTAINER" >"$LOGS/postgres.log" 2>&1 ||
      die "Couldn't start the database server. Details: $LOGS/postgres.log"
  fi
  # Over TCP: while a new container sets itself up, a temporary server answers on the socket only.
  for ((i = 0; ; i++)); do
    ! docker exec "$LOCAL_PG_CONTAINER" pg_isready -q -h 127.0.0.1 2>/dev/null || break
    ((i < 60)) || die "The database server didn't answer within a minute."
    sleep 1
  done
  ports=$(docker port "$LOCAL_PG_CONTAINER" 5432/tcp 2>/dev/null | sed 's/.*://' || true)
  [[ $'\n'$ports$'\n' == *$'\n'$DATABASE_PORT$'\n'* ]] ||
    die "The app's database address uses port $DATABASE_PORT, but $LOCAL_PG_CONTAINER isn't on that port."
  PG_SUPERUSER=$(docker exec "$LOCAL_PG_CONTAINER" printenv POSTGRES_USER || echo postgres)
  [[ $(query "select 1" 2>/dev/null) == 1 ]] || die "The database $DATABASE_NAME doesn't exist, or can't be opened."
}

query() {
  docker exec "$LOCAL_PG_CONTAINER" psql -X -q -tA -v ON_ERROR_STOP=1 -U "$PG_SUPERUSER" -d "$DATABASE_NAME" -c "$1"
}

latest_migration() {
  [[ $(query "select to_regclass('public._prisma_migrations') is not null") == t ]] || { echo none; return; }
  query "select coalesce(max(migration_name), 'none') from public._prisma_migrations
    where finished_at is not null and rolled_back_at is null"
}

# applied_migrations: the migrations in the database, one per line: app/<name> for the app's own, and ext/<name> for those
# of packages/extensions, which keeps its tables in another schema. Counts one that failed partway, because it may have
# changed something.
applied_migrations() {
  local schemas schema kind
  schemas=$(query "select quote_ident(schemaname), case schemaname when 'public' then 'app' else 'ext' end
    from pg_tables where tablename = '_prisma_migrations'") || return 1
  while IFS='|' read -r schema kind; do
    [[ -n $schema ]] || continue
    query "select distinct '$kind/' || migration_name from $schema._prisma_migrations where rolled_back_at is null" ||
      return 1
  done <<<"$schemas"
}

# Says so if the database's migrations aren't exactly this code's. Compares every name, not the latest: migrations can
# reach main out of name order, so a database can have the latest one and lack an earlier one.
note_migrations() {
  local applied="" code missing extra found
  found=$(query "select to_regclass('public._prisma_migrations') is not null" 2>>"$LOGS/postgres.log") &&
    { [[ $found != t ]] || applied=$(query "select distinct migration_name from public._prisma_migrations
      where finished_at is not null and rolled_back_at is null" 2>>"$LOGS/postgres.log"); } ||
    { say "Note: couldn't check the database's migrations. Details: $LOGS/postgres.log"; return 0; }
  code=$(cd "$FRONTEND/prisma/migrations" && for d in */; do echo "${d%/}"; done)
  missing=$(LC_ALL=C comm -23 <(LC_ALL=C sort <<<"$code") <(LC_ALL=C sort <<<"$applied") | wc -l | tr -d ' ')
  extra=$(LC_ALL=C comm -13 <(LC_ALL=C sort <<<"$code") <(LC_ALL=C sort <<<"$applied") | grep -c . || true)
  ((missing + extra > 0)) || return 0
  if [[ -f $LOCAL_STATE_DIR/updating ]]; then
    say "Note: the database doesn't match the code yet, because an update is under way. scripts/local/sync finish updates it. Don't apply the migrations by hand: cancelling the update couldn't undo that."
  else
    say "Note: the database doesn't match this code. It lacks $missing of the code's migrations, and has $extra that the code doesn't. The app may not work until they match. See \"Database migrations\" in scripts/local/README.md."
  fi
}

# --- Backups ---
# Each is a folder, <UTC time>-<kind>, holding database.dump and info ("name: value" lines). It gets that name only once
# both files are complete, so a folder with the name is a whole backup. Names sort by time. While a go-back or an update might
# still need one to put things back, it also holds an empty file, needed, and isn't deleted to make room.

BACKUP_NAME='^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}-[0-9]{2}-[0-9]{2}Z-(undo|routine)$'

# Tells this database's backups from another's: checkouts can share a backup folder.
database_id() { echo "$DATABASE_NAME, port $DATABASE_PORT"; }

# list_backups [KIND]: names, newest first.
list_backups() {
  local dir name
  for dir in "$LOCAL_BACKUP_DIR"/*/; do
    name=${dir%/} name=${name##*/}
    [[ $name =~ $BACKUP_NAME ]] || continue
    [[ -z ${1:-} || ${BASH_REMATCH[1]} == "$1" ]] || continue
    echo "$name"
  done | sort -r
}

# backup_info NAME FIELD, where FIELD is taken (seconds since 1970), kind, label, commit, migration (the app's latest),
# migrations (all of them, as applied_migrations names them, with spaces between) or database (as database_id prints it).
backup_info() { sed -n "s/^$2: //p" "$LOCAL_BACKUP_DIR/$1/info"; }

format_time() {
  [[ $1 =~ ^[0-9]+$ ]] || { echo "unknown time"; return; }
  date -d "@$1" '+%a %b %e %Y, %l:%M %p' 2>/dev/null || date -r "$1" '+%a %b %e %Y, %l:%M %p'
}

print_backups() {
  local name found=
  while read -r name; do
    found=1
    printf '%s  %s  (%s)  %s\n' "$name" "$(format_time "$(backup_info "$name" taken)")" \
      "$(backup_info "$name" kind)" "$(backup_info "$name" label)"
  done < <(list_backups)
  [[ -n $found ]] || say "There are no backups yet."
}

# backup_due HOURS: true if there's no backup from the last HOURS. One with a time in the future, from when the clock was
# wrong, doesn't count.
backup_due() {
  local name taken now
  now=$(date +%s)
  while read -r name; do
    taken=$(backup_info "$name" taken)
    if [[ $taken =~ ^[0-9]+$ ]] && ((taken <= now && now - taken < $1 * 3600)); then return 1; fi
  done < <(list_backups)
}

# Reads the whole dump back, not just its table of contents, which survives when the end of the file is missing.
dump_readable() {
  docker exec -i "$LOCAL_PG_CONTAINER" pg_restore -f /dev/null <"$1" 2>>"$LOGS/backup-errors.log"
}
