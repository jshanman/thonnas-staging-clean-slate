#!/usr/bin/env bash
# @intent Build web-angular Docker image for the given env. Env from first arg or THONNAS_ENV (set by thonnas build --env). For development, delegates to build.development.sh.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
COMPONENT_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
cd "$COMPONENT_ROOT"

# @intent Image tags are project-scoped (<project>-web-angular, the name docker compose gives the service) so two thonnas projects on one host never overwrite each other's image
PROJECT="${THONNAS_PROJECT_NAME:-$(grep -m1 -o '"name"[^,]*' "$COMPONENT_ROOT/../../thonnas-package.json" 2>/dev/null | cut -d'"' -f4)}"
PROJECT="$(printf '%s' "${PROJECT:-thonnas}" | tr '[:upper:]' '[:lower:]' | sed 's/[^a-z0-9_-]/-/g')"

# Env: first arg, or THONNAS_ENV (how thonnas build --env passes it), or development
ENV="${1:-${THONNAS_ENV:-development}}"

IMAGE_TAG="${2:-${PROJECT}-web-angular:$ENV}"

if [ ! -f ".env.$ENV" ]; then
  echo "WARN: .env.$ENV not found. Run 'thonnas config resolve --env $ENV' from repo root first." >&2
fi

echo "[web-angular] Building Docker image (target=$ENV, BUILD_ENV=$ENV)..."
docker build \
  --build-arg BUILD_ENV="$ENV" \
  --target "$ENV" \
  -t "$IMAGE_TAG" \
  .

echo "[web-angular] Built $IMAGE_TAG."

