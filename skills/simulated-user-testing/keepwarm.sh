#!/bin/bash
# Keep the dev server's routes compiled during a run. Next dev unloads a route ~60 s after its last request
# (onDemandEntries), and a recompile of an API route takes ~10 s, which outlasts useApiMutation's 10 s client
# timeout ("Request timed out" / "Unexpected end of JSON input"). Pings every 20 s, unauthenticated: pages
# redirect or 401 and API POSTs with an empty body fail validation or auth, so nothing is written.
# Usage: start it with the Bash tool's run_in_background before a run's sign-in; stop it with TaskStop after
# cleanup. BASE defaults to the UST stack (http://127.0.0.1:3003).
B=${BASE:-http://127.0.0.1:3003}
while true; do
  for u in / /committees /committees/requests /admin/meetings /admin/petition-outcomes /recordsearch /admin/audit; do
    curl -s -o /dev/null --max-time 30 "$B$u"
  done
  for u in /api/admin/meetings/x/decisions /api/committee/exitReport/confirm /api/committee/exitReport/reject \
           /api/committee/handleRequest /api/admin/meetings /api/committee/remove /api/admin/petition-outcomes/record \
           /api/admin/invites; do
    curl -s -o /dev/null --max-time 30 -X POST -H 'content-type: application/json' -d '{}' "$B$u"
  done
  sleep 20
done
