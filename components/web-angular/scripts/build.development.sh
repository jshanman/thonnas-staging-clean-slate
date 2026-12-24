#!/usr/bin/env bash
# @intent Build and run web-angular in development mode: target=development, npm start with file watching and hot reload. Use for local dev.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
COMPONENT_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
cd "$COMPONENT_ROOT"

# @intent Image tags are project-scoped (<project>-web-angular, the name docker compose gives the service) so two thonnas projects on one host never overwrite each other's image
PROJECT="${THONNAS_PROJECT_NAME:-$(grep -m1 -o '"name"[^,]*' "$COMPONENT_ROOT/../../thonnas-package.json" 2>/dev/null | cut -d'"' -f4)}"
PROJECT="$(printf '%s' "${PROJECT:-thonnas}" | tr '[:upper:]' '[:lower:]' | sed 's/[^a-z0-9_-]/-/g')"

PORT="${WEB_ANGULAR_HOST_PORT:-4200}"

echo "[web-angular] Building development image (target=development)..."
docker build --target development -t "${PROJECT}-web-angular:dev" .

