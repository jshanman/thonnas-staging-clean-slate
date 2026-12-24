#!/usr/bin/env bash
# @intent Start development stack: docker compose up with project name from env, project/config.json, or root thonnas-package.json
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

# @intent Ensure generated/ docker compose files exist before compose up
REQUIRED_GENERATED=(
  "$COMPONENT_ROOT/generated/docker-compose.generated.yml"
  "$COMPONENT_ROOT/generated/docker-compose.devtools.generated.yml"
  "$COMPONENT_ROOT/generated/docker-compose.override.generated.yml"
)
for f in "${REQUIRED_GENERATED[@]}"; do
  if [ ! -f "$f" ]; then
    echo "Error: Required generated file not found: $f" >&2
    echo "Run 'thonnas build' (or npm run e2e-build in infra-docker) to generate the Docker compose files, then try again." >&2
    exit 1
  fi
done

# @intent Export the unioned service list of the SELECTED emulator so its compose service interpolates one list
# e2e-build writes .env.localstack or .env.emulator, never both, following INFRA_CDK_AWS_EMULATOR.
COMPOSE_ENV_ARGS=()
for EMULATOR_ENV_NAME in .env.localstack .env.emulator; do
  EMULATOR_ENV_FILE="$COMPONENT_ROOT/generated/$EMULATOR_ENV_NAME"
  if [ -f "$EMULATOR_ENV_FILE" ]; then
    set -a
    # shellcheck disable=SC1090
    . "$EMULATOR_ENV_FILE"
    set +a
    COMPOSE_ENV_ARGS+=(--env-file "components/infra-docker/generated/$EMULATOR_ENV_NAME")
  fi
done

# @intent Ensure external network exists (compose declares it external). Default matches the
# generated compose file's own default (writeGeneratedCompose in e2e-build.ts): this project's
# own name, not the bare literal "thonnas-network" -- two independent thonnas projects on one
# host would otherwise join the exact same network. THONNAS_NETWORK_NAME still overrides both
# sides identically when set.
NETWORK_NAME="${THONNAS_NETWORK_NAME:-${PROJECT_NAME}-thonnas-network}"
docker network create "$NETWORK_NAME" 2>/dev/null || true
# @intent Export so docker-compose.devtools.yml's own `networks: thonnas-network: external:
# true` (a separate `docker compose -f ... up -d` call below, never merged with the main
# generated compose file that carries the computed name:) resolves to the SAME real network via
# its own `${THONNAS_NETWORK_NAME:-thonnas-network}` reference, instead of falling back to the
# bare literal default and failing with "network thonnas-network declared as external, but
# could not be found" the moment the main network was created under its new project-scoped name.
export THONNAS_NETWORK_NAME="$NETWORK_NAME"

# @intent Force-remove exited/created one-shot containers (e.g. *-init services) before compose
# up. `thonnas start` runs each component's start script in sequence, and several delegate back
# here, so compose up runs more than once per `thonnas start`; without this, compose reuses/
# restarts an already-exited one-shot container instead of recreating it, and re-running an
# install-on-start entrypoint against that stale container filesystem can leave broken state
# (e.g. a corrupted CLI symlink) instead of a clean re-install.
STALE=$(docker ps -a --filter "label=com.docker.compose.project=$PROJECT_NAME" --filter "status=created" --filter "status=exited" -q) || true
if [ -n "$STALE" ]; then
  echo "Removing stale one-shot container(s) before start: $STALE"
  docker rm -f $STALE >/dev/null
fi

# @intent Run compose from REPO_ROOT; use paths relative to REPO_ROOT for -f so Git Bash does not pass
# @intent /c/... to docker.exe as C:\c\... (broken open on Windows). Must stay rooted at REPO_ROOT
# (not infra-docker's own directory, even when dest-linked) -- compose-fragments/*.yml and the
# generated override set `include:` sibling components (e.g. components/infra-cdk/docker-compose.
# override.yml) by a path relative to REPO_ROOT, which only resolves correctly from here.
cd "$REPO_ROOT"
# @intent FEAT-018 phase 4: inject the active secret manager's secrets into the containers. with-secrets.js reads them via the CLI
# (THONNAS_BIN), exports THONNAS_SECRET__* to this one command only, and adds the values-free mapping file. When the CLI keeps secrets
# out of env files and cannot read them, it aborts here instead of starting containers with empty secrets.
SECRETS_COMPOSE="components/infra-docker/generated/docker-compose.secrets.generated.yml"
SECRETS_ARGS=()
if [ -f "$COMPONENT_ROOT/generated/docker-compose.secrets.generated.yml" ]; then
  SECRETS_ARGS=(--secrets-compose "$SECRETS_COMPOSE")
fi
DOCKER_BIN="$(command -v docker)"
if command -v cygpath >/dev/null 2>&1; then DOCKER_BIN="$(cygpath -m "$DOCKER_BIN")"; fi
WITH_SECRETS="$(cd "$(dirname "$0")" && pwd)/lib/with-secrets.js"
if command -v cygpath >/dev/null 2>&1; then WITH_SECRETS="$(cygpath -m "$WITH_SECRETS")"; fi
node "$WITH_SECRETS" --env "${THONNAS_ENV:-development}" ${SECRETS_ARGS[@]+"${SECRETS_ARGS[@]}"} -- \
  "$DOCKER_BIN" compose -p "$PROJECT_NAME" \
  "${COMPOSE_ENV_ARGS[@]}" \
  -f components/infra-docker/docker-compose.yml \
  -f components/infra-docker/docker-compose.override.yml \
  up -d

# @intent Start devtools (e.g. devtools-node) so they are available during development
docker compose -p "$PROJECT_NAME" -f components/infra-docker/docker-compose.devtools.yml up -d

