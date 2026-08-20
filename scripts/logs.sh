#!/usr/bin/env bash
# Tail service logs.
#
# Usage:  bash scripts/logs.sh [service...]
#   no args        follow logs of all services
#   service names  e.g. bash scripts/logs.sh backend worker
# Extra docker compose logs flags can be passed too, e.g.
#   bash scripts/logs.sh --tail=500 backend
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

if [[ "${1:-}" == "-h" || "${1:-}" == "--help" ]]; then
  echo "Usage: bash scripts/logs.sh [--tail=N] [service...]"
  exit 0
fi

exec docker compose logs -f --tail=100 "$@"
