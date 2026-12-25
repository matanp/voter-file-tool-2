#!/bin/bash
# Copy the report server's .env from one server to another over SSH, with the daily BOE scan turned off in the copy.
# The target's .env is replaced only by a whole copy that has every required setting; otherwise this exits non-zero.
# Usage, on your machine: bash infrastructure/scripts/copy-env.sh <from ssh alias> <to ssh alias>
set -euo pipefail

FROM="${1:?Usage: copy-env.sh <from> <to>}"
TO="${2:?Usage: copy-env.sh <from> <to>}"

# Sent only after the whole file, so the target can tell a finished copy from a dropped connection.
SEND="cat /opt/voter-file-tool/apps/report-server/.env && printf '\n# end of copy\n'"

read -r -d '' RECEIVE <<'EOF' || true
set -eu
umask 077
cd /opt/voter-file-tool/apps/report-server
tmp=$(mktemp .env.XXXXXX)
trap 'rm -f "$tmp" "$tmp.new"' EXIT
cat > "$tmp"
if [ "$(tail -n 1 "$tmp")" != "# end of copy" ]; then
  echo "The copy is incomplete; .env is unchanged" >&2
  exit 1
fi
missing=
for name in CALLBACK_URL WEBHOOK_SECRET START_JOB_SECRET POSTGRES_PRISMA_URL \
  R2_ACCOUNT_ID R2_ACCESS_KEY_ID R2_SECRET_ACCESS_KEY R2_BUCKET_NAME; do
  # The last value in the file wins. Empty quotes and a lone comment count as empty.
  value=$(sed -nE "s/^[[:space:]]*(export[[:space:]]+)?$name[[:space:]]*=[[:space:]]*//p" "$tmp" | tail -n 1)
  case "$value" in
    ""|\#*|'""'*|"''"*) missing="$missing $name" ;;
  esac
done
if [ -n "$missing" ]; then
  echo "Missing or empty:$missing; .env is unchanged" >&2
  exit 1
fi
sed '$d' "$tmp" > "$tmp.new"
echo "BOE_FLAGGING_RESCAN_ENABLED=false" >> "$tmp.new"
mv "$tmp.new" .env
EOF

if ! ssh "$FROM" "$SEND" | ssh "$TO" "$RECEIVE"; then
  echo "❌ Copying .env from $FROM to $TO failed" >&2
  exit 1
fi
echo "✅ $TO has the .env of $FROM, with the daily BOE scan off"
