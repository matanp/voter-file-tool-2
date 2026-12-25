#!/bin/bash
# Turn this server's daily BOE scan on or off without losing a job: finish the jobs, change .env, restart, start nginx.
# With the scan on, the server scans 10 minutes after the restart, then daily.
# Usage, on the server: bash infrastructure/scripts/set-boe-scan.sh on|off
set -euo pipefail

case "${1:-}" in
  on) value=true expected=enabled ;;
  off) value=false expected=disabled ;;
  *) echo "Usage: set-boe-scan.sh on|off" >&2; exit 2 ;;
esac

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="$(cd "$SCRIPT_DIR/../../apps/report-server" && pwd)"
LOG="$APP_DIR/logs/pm2-out.log"
command -v pm2 > /dev/null || { echo "❌ pm2 isn't on the PATH; run this from a login shell" >&2; exit 1; }
[ -s "$APP_DIR/.env" ] || { echo "❌ $APP_DIR/.env is missing or empty" >&2; exit 1; }

bash "$SCRIPT_DIR/finish-jobs.sh"

tmp=
trap 'rm -f "$tmp"; sudo systemctl start nginx; echo "❌ The scan may not be $expected. nginx was started again." >&2' EXIT

tmp=$(mktemp "$APP_DIR/.env.XXXXXX") # mode 600
grep -vE '^[[:space:]]*(export[[:space:]]+)?BOE_FLAGGING_RESCAN_ENABLED[[:space:]]*=' "$APP_DIR/.env" > "$tmp"
echo "BOE_FLAGGING_RESCAN_ENABLED=$value" >> "$tmp"
mv "$tmp" "$APP_DIR/.env"

log_size=$(wc -c < "$LOG")
pm2 restart report-server
started=
for _ in $(seq 30); do
  sleep 1
  new_log=$(tail -c "+$((log_size + 1))" "$LOG")
  if [[ "$new_log" == *"Job queue is empty"* ]]; then started=1; break; fi
done
[ -n "$started" ] || { echo "❌ The report server didn't start; see pm2 logs report-server" >&2; exit 1; }
[[ "$new_log" == *"BOE eligibility re-scan $expected"* ]] || { echo "❌ The log doesn't say the scan is $expected" >&2; exit 1; }

sudo systemctl start nginx
trap - EXIT
echo "✅ The daily BOE scan is $expected, and nginx is running."
