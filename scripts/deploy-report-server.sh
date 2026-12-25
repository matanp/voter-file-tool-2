#!/bin/bash

# Deploy origin/main to the report server from your own machine.
# Needs a `report-server` host in ~/.ssh/config, or REPORT_SERVER_HOST=user@host.

set -e

# `bash -lic`: only an interactive login shell on the server loads nvm; without it, pm2 is missing and node is
# the image's bundled one. `-t` lets Ctrl-C reach the deploy, so its restart-on-abort trap runs.
exec ssh -t "${REPORT_SERVER_HOST:-report-server}" \
  'bash -lic "bash /opt/voter-file-tool/scripts/deploy-lightsail.sh"'
