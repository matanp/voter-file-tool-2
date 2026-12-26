#!/bin/bash
# Start PM2, and the processes in its saved list, at boot. Exits non-zero if the service isn't enabled afterwards.
# Usage: sudo bash install-pm2-boot-service.sh <user> <home>
set -e

PM2_USER="${1:?Usage: install-pm2-boot-service.sh <user> <home>}"
PM2_USER_HOME="${2:?Usage: install-pm2-boot-service.sh <user> <home>}"

NODE_BIN=$(sudo -u "$PM2_USER" env HOME="$PM2_USER_HOME" NVM_DIR="$PM2_USER_HOME/.nvm" bash -c \
  '. "$NVM_DIR/nvm.sh" && nvm use default > /dev/null && dirname "$(command -v pm2)"')

# `pm2 startup` installs the service only when run as root; for any other user it just prints a command to copy.
# HOME=/root keeps PM2 from leaving root-owned files in the user's ~/.pm2.
env HOME=/root PATH="$NODE_BIN:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin" \
  "$NODE_BIN/pm2" startup systemd -u "$PM2_USER" --hp "$PM2_USER_HOME"

if ! systemctl is-enabled --quiet "pm2-$PM2_USER"; then
  echo "❌ pm2-$PM2_USER is not enabled, so the report server would stay down after a reboot" >&2
  exit 1
fi
echo "✅ pm2-$PM2_USER starts at boot"
