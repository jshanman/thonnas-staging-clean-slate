#!/usr/bin/env bash
# @intent Start beta/EC2 stack: base compose only, PLUS the LocalStack event-bus override
# (infra-localstack + queue-sns-provision) so beta uses the same in-cluster SNS/SQS emulation
# as local dev instead of real AWS resources. Other components' docker-compose.override.yml
# files (dev-only hot-reload bind mounts etc.) stay excluded. Services load env from
# per-component .env.beta (config resolve). THONNAS_ENV=beta set here; *_EXTERNAL_HOST on EC2
# come from user-data sourcing .env.thonnas before calling thonnas start.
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

# So compose resolves env_file: ./.env.${THONNAS_ENV:-development} to each component's .env.beta (written by thonnas config resolve)
export THONNAS_ENV=beta

# Project name: same resolution as start.development.sh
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

# @intent Ensure external network exists (compose declares it external; required on EC2 and when npm run up was not used).
# THONNAS_NETWORK_NAME lets two environments share one host without colliding on the same
# network (e.g. infra-oracle-cloud's staging/production compose-host topology). Default must
# match the generated compose file's own default (writeGeneratedCompose in e2e-build.ts): this
# project's own name, not the bare literal "thonnas-network" -- two independent thonnas
# projects on one host would otherwise join the exact same network, and a mismatched default
# here vs. the compose file's `networks.thonnas-network.name` makes `docker compose up` fail
# with "network ... not found" the moment they ever diverge.
NETWORK_NAME="${THONNAS_NETWORK_NAME:-${PROJECT_NAME}-thonnas-network}"
docker network create "$NETWORK_NAME" 2>/dev/null || true

# Base compose file, plus infra-localstack/queue-sns overrides only (not the full dev override
# set). Reverse-proxy reads mounted routes file at container start and hostnames from env.
# Build first so build-only services (e.g. dbt-mongo-init, dbt-postgres-init) exist; then pull/up (pull may skip or fail for local images).
# @intent Run compose from REPO_ROOT with explicit -f so include paths resolve under project root
COMPOSE_FILE="$COMPONENT_ROOT/docker-compose.yml"
cd "$REPO_ROOT"

COMPOSE_F_ARGS=(-f "$COMPOSE_FILE")
for extra in components/infra-localstack/docker-compose.override.yml components/queue-sns/docker-compose.override.yml; do
  if [ -f "$REPO_ROOT/$extra" ]; then
    COMPOSE_F_ARGS+=(-f "$REPO_ROOT/$extra")
  fi
done

docker compose "${COMPOSE_F_ARGS[@]}" -p "$PROJECT_NAME" build
# When BUILD_NO_CACHE_SERVICES is set (e.g. deploy sets web-angular), rebuild those without cache so code/config changes are picked up
if [ -n "${BUILD_NO_CACHE_SERVICES:-}" ]; then
  echo "[start.beta] Rebuilding without cache: $BUILD_NO_CACHE_SERVICES"
  docker compose "${COMPOSE_F_ARGS[@]}" -p "$PROJECT_NAME" build --no-cache $BUILD_NO_CACHE_SERVICES
fi
# @intent START_BUILD_ONLY=1: build the images and stop here. The release script calls this while the
# previous release is still running, so the site is not down during the build; the later real start
# then finds every layer cached.
if [ -n "${START_BUILD_ONLY:-}" ]; then
  echo "[start.beta] START_BUILD_ONLY set: images built, nothing started"
  exit 0
fi
docker compose "${COMPOSE_F_ARGS[@]}" -p "$PROJECT_NAME" pull --ignore-pull-failures 2>/dev/null || true
# @intent Remove containers that are no longer in the compose file (e.g. after renaming reverse-proxy -> infra-docker-reverse-proxy) so ports are freed
if [ -n "${SKIP_REVERSE_PROXY:-}" ]; then
  # @intent Only one reverse-proxy container may bind the host's public 80/443 at a time --
  # when two environments share one host (infra-oracle-cloud), a single instance-level proxy
  # handles routing for both, so each environment's own `thonnas start` must not also start its
  # own copy. Start every service EXCEPT infra-docker-reverse-proxy.
  mapfile -t SERVICES < <(docker compose "${COMPOSE_F_ARGS[@]}" -p "$PROJECT_NAME" config --services | grep -v '^infra-docker-reverse-proxy$')
  docker compose "${COMPOSE_F_ARGS[@]}" -p "$PROJECT_NAME" up -d --remove-orphans "${SERVICES[@]}"
else
  docker compose "${COMPOSE_F_ARGS[@]}" -p "$PROJECT_NAME" up -d --remove-orphans
fi

