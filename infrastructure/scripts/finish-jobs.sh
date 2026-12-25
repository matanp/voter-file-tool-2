#!/bin/bash
# Stop nginx so that no new job can arrive, then wait until the report server has none running or waiting. Leaves nginx
# stopped when it succeeds; if it fails or is interrupted, it starts nginx again.
# While nginx is down the site marks new reports as failed, and people can ask for them again.
# Usage, on the server: bash infrastructure/scripts/finish-jobs.sh
set -euo pipefail

LOG="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)/apps/report-server/logs/pm2-out.log"

trap 'sudo systemctl start nginx; echo "❌ Jobs may still be running. nginx was started again." >&2' EXIT
sudo systemctl stop nginx
echo "nginx is stopped. Waiting for jobs to finish; Ctrl-C starts it again."
echo "If 'pm2 status' shows report-server isn't online, it has no jobs left to wait for."

last=
while true; do
  # Before the first look too: a job nginx has just passed on takes a moment to reach the log.
  sleep 3
  # A version of the server that doesn't log its queue ends on "Server is running on", which never counts as idle.
  line=$(grep -aE '(^|: )(Queued [A-Za-z]+ job |Job queue is empty|Server is running on )' "$LOG" | tail -n 1 || true)
  line="${line:-none}"
  case "$line" in
    *"Job queue is empty") break ;;
  esac
  if [ "$line" != "$last" ]; then
    echo "Not idle yet. Last queue message: $line"
    last="$line"
  fi
done

trap - EXIT
echo "✅ No job is running or waiting. nginx is still stopped."
