#!/usr/bin/env bash
# Start the app stack from existing images/containers (no rebuild).
# After code changes use scripts/upgrade.sh instead.
#
# Usage:  bash scripts/start.sh
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
# shellcheck disable=SC1091
source "$ROOT/scripts/lib.sh"

ensure_openhost_network

log "Starting all services..."
docker compose up -d

wait_for_backend || warn "Backend health check failed — see: bash scripts/logs.sh backend"
show_status
