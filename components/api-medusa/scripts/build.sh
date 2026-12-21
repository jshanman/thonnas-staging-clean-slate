#!/usr/bin/env bash
# @intent Delegate compose discovery/generation to @thonnas/infra-docker.
set -euo pipefail
REPO_ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
INFRA_BUILD="$REPO_ROOT/components/infra-docker/scripts/build.sh"
if [ ! -f "$INFRA_BUILD" ]; then
  echo "Error: infra-docker is not installed at components/infra-docker." >&2
  echo "Install @thonnas/infra-docker (and @thonnas/dbt-postgres), then re-run thonnas build." >&2
  exit 1
fi
bash "$INFRA_BUILD"
# @intent Compose `name:` must be a YAML-safe slug; root package name is @thonnas/api-medusa.
GENERATED="$REPO_ROOT/components/infra-docker/generated/docker-compose.generated.yml"
if [ -f "$GENERATED" ]; then
  sed -i 's/^name: @thonnas\/api-medusa$/name: api-medusa/' "$GENERATED"
fi
GENERATED_DEV="$REPO_ROOT/components/infra-docker/generated/docker-compose.devtools.generated.yml"
if [ -f "$GENERATED_DEV" ]; then
  sed -i 's/^name: @thonnas\/api-medusa$/name: api-medusa/' "$GENERATED_DEV"
fi

