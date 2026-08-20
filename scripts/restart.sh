#!/usr/bin/env bash
# Restart running app services (does NOT rebuild images or pick up new env).
# For code changes use scripts/upgrade.sh; for a full redeploy scripts/deploy.sh.
#
# Usage:  bash scripts/restart.sh [service...]
#   no args        restart all services (redis, backend, worker, frontend, admin)
#   service names  restart only those, e.g. bash scripts/restart.sh backend worker
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
# shellcheck disable=SC1091
source "$ROOT/scripts/lib.sh"

if [[ "${1:-}" == "-h" || "${1:-}" == "--help" ]]; then
  echo "Usage: bash scripts/restart.sh [service...]"
  exit 0
fi

if [[ "$#" -gt 0 ]]; then
  log "Restarting: $*"
  docker compose restart "$@"
else
  log "Restarting all services..."
  docker compose restart
fi

show_status
