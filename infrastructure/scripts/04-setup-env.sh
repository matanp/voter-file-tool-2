#!/bin/bash
# Make sure the .env file exists and only its owner can read it

set -e

PROJECT_DIR="/opt/voter-file-tool"
ENV_FILE="$PROJECT_DIR/apps/report-server/.env"

echo "🔧 Setting up environment variables..."

# Create directory if it doesn't exist
mkdir -p "$(dirname "$ENV_FILE")"

# Its content comes from elsewhere: over SSH after setup, see infrastructure/UBUNTU_RUNBOOK.md.

# Ensure proper permissions
touch "$ENV_FILE"
chmod 600 "$ENV_FILE"

echo "✅ Environment file ready at $ENV_FILE"
