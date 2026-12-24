#!/usr/bin/env bash
# @intent Delegate local stack stop to @thonnas/infra-docker.
set -euo pipefail
REPO_ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
INFRA_STOP="$REPO_ROOT/components/infra-docker/scripts/stop.development.sh"
if [ ! -f "$INFRA_STOP" ]; then
  echo "Error: infra-docker is not installed at components/infra-docker." >&2
  echo "Install @thonnas/infra-docker, then re-run thonnas stop." >&2
  exit 1
fi
exec bash "$INFRA_STOP" "$@"

