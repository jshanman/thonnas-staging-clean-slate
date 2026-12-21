#!/usr/bin/env bash
# @intent Stop development stack: docker compose stop (default) or down -v --rmi local with --reset; the devtools
# container, which start.development.sh starts as its own compose call, is stopped (or removed) the same way
# Usage: stop.development.sh [--reset]  (--reset runs down -v --rmi local to remove volumes and images; for devtools
# that also drops its two cache volumes, devtools-node-modules and devtools-pnpm-store)
set -euo pipefail
. "$(dirname "$0")/config/resolve-repo-root.sh"

# @intent Use repo root from script location when not set by CLI, so compose includes resolve under project root not worktree cwd
if [ -z "${THONNAS_PROJECT_ROOT:-}" ]; then
  _SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
  _COMPONENT_ROOT="$(cd "$_SCRIPT_DIR/.." && pwd)"
  REPO_ROOT="$(cd "$_COMPONENT_ROOT/../.." && pwd)"
  COMPONENT_ROOT="$REPO_ROOT/components/infra-docker"
fi

cd "$REPO_ROOT"

# Prefer THONNAS_PROJECT_NAME from env (e.g. after sourcing .env) or project/config.json; default to root thonnas-package.json name
if [ -n "${THONNAS_PROJECT_NAME:-}" ]; then
  PROJECT_NAME="$THONNAS_PROJECT_NAME"
elif [ -f project/config.json ]; then
  PROJECT_NAME=$(grep -E '"THONNAS_PROJECT_NAME"' project/config.json | sed -n 's/.*"THONNAS_PROJECT_NAME"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' | head -1)
fi
if [ -z "${PROJECT_NAME:-}" ]; then
  PROJECT_NAME=$(grep -E '"name"' thonnas-package.json | head -1 | sed -n 's/.*"name"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p')
fi
: "${PROJECT_NAME:?Could not determine project name from THONNAS_PROJECT_NAME, project/config.json, or thonnas-package.json}"

# @intent Local instance (FEAT-016): when the thonnas CLI runs several checkouts of one project on the
# same machine it sets THONNAS_INSTANCE (the first checkout keeps the plain project name, so nothing
# changes for a single checkout). Use it for everything docker-side below -- compose project, network
# and the stale-container filter -- so parallel checkouts never share resources. THONNAS_PROJECT_NAME
# itself is untouched elsewhere: it also names deployed (AWS) infrastructure.
PROJECT_NAME="${THONNAS_INSTANCE:-$PROJECT_NAME}"

RESET=false
for arg in "$@"; do
  if [ "$arg" = "--reset" ]; then
    RESET=true
    break
  fi
done

# @intent Run compose from REPO_ROOT; use relative -f paths for Windows Git Bash + docker.exe (see start.development.sh).
cd "$REPO_ROOT"
if [ "$RESET" = true ]; then
  docker compose -p "$PROJECT_NAME" -f components/infra-docker/docker-compose.yml down -v --rmi local
else
  docker compose -p "$PROJECT_NAME" -f components/infra-docker/docker-compose.yml stop
fi

# @intent FEAT-016 phase 4: devtools was left running by every stop. The thonnas CLI asks the status hook whether a
# stack of this checkout still runs, and a running devtools container made a stopped (or deleted) checkout look
# alive, so its reservation was never reclaimed. Stop it like the main stack; --reset removes it. It is a convenience
# container, so a problem here (for example the generated devtools compose file is missing) is a warning, never a
# failed stop of the main stack.
if [ "$RESET" = true ]; then
  DEVTOOLS_ARGS=(down -v --rmi local)
else
  DEVTOOLS_ARGS=(stop)
fi
if ! docker compose -p "$PROJECT_NAME" -f components/infra-docker/docker-compose.devtools.yml "${DEVTOOLS_ARGS[@]}"; then
  echo "WARN: could not ${DEVTOOLS_ARGS[0]} the devtools container for project $PROJECT_NAME; continuing" >&2
fi

# @intent FEAT-016 phase 5: the project-scoped network is external (start.development.sh creates it), so compose never
# removes it and every released checkout left a network behind; Docker has a limited pool of them. --reset removes it
# with the rest of the checkout's resources. A network named by THONNAS_NETWORK_NAME may be shared, so it is never
# touched, and one that still has endpoints (another stack uses it) is kept: the failure is ignored.
if [ "$RESET" = true ] && [ -z "${THONNAS_NETWORK_NAME:-}" ]; then
  docker network rm "${PROJECT_NAME}-thonnas-network" >/dev/null 2>&1 || true
fi

