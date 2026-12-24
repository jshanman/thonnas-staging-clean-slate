#!/usr/bin/env bash
# @intent Delegate local stack start to @thonnas/infra-docker (compose include).
set -euo pipefail
REPO_ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
INFRA_START="$REPO_ROOT/components/infra-docker/scripts/start.development.sh"
if [ ! -f "$INFRA_START" ]; then
  echo "Error: infra-docker is not installed at components/infra-docker." >&2
  echo "Install @thonnas/infra-docker (and @thonnas/dbt-postgres), then re-run thonnas start." >&2
  exit 1
fi
bash "$INFRA_START"

