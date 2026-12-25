#!/bin/sh
# First-boot setup, run once as root by Lightsail. Its docs don't say which shell runs it, so keep it to POSIX sh.
# Anyone with AWS console access can read this script: no secrets.

exec > /var/log/user-data.log 2>&1
set -e

PROJECT_DIR=/opt/voter-file-tool
export HOME=/root

# Ubuntu's own update jobs can start at first boot. They would hold apt's locks, which apt-get update fails on instead of
# waiting for, and use memory the build needs.
APT_TIMERS="apt-daily.timer apt-daily-upgrade.timer"
trap 'systemctl start $APT_TIMERS' EXIT
systemctl stop $APT_TIMERS
for unit in apt-daily.service apt-daily-upgrade.service; do
  while [ "$(systemctl show --property=ActiveState --value "$unit")" = activating ]; do
    echo "Waiting for $unit to finish..."
    sleep 5
  done
done

apt-get update -y
apt-get install -y git curl

git clone https://github.com/matanp/voter-file-tool-2.git "$PROJECT_DIR"
cd "$PROJECT_DIR"

# HTTP only: the domain may still point at another server, so a certificate can't be issued yet.
# enable-https.sh switches to HTTPS once there is one.
mkdir -p /etc/nginx/sites-available
cp infrastructure/configs/nginx-report-server-http-only.conf /etc/nginx/sites-available/report-server

bash infrastructure/scripts/00-setup-all.sh
