#!/usr/bin/env bash
# Show service status and whether nginx is routing to the stack.
#
# Usage:  bash scripts/status.sh
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
# shellcheck disable=SC1091
source "$ROOT/scripts/lib.sh"

show_status
