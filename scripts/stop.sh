#!/usr/bin/env bash
# Stop all app services. Containers and volumes are kept, so
# scripts/start.sh brings everything back instantly.
# (For a full teardown incl. containers: docker compose down)
#
# Usage:  bash scripts/stop.sh
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
# shellcheck disable=SC1091
source "$ROOT/scripts/lib.sh"

log "Stopping all services (containers are kept)..."
docker compose stop
ok "Stopped. Start again with: bash scripts/start.sh"
