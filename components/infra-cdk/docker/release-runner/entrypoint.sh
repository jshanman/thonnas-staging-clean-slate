#!/usr/bin/env bash
# @intent Give the release runner the deploying project's own files before running the real
# command (FEAT-013 Phase 3.6, Section 26.8). The thonnas CLI is already baked into this
# image (see Dockerfile) -- never installed fresh here. GIT_REMOTE_URL/GIT_REF/GITHUB_TOKEN/
# THONNAS_REGISTRY_AUTH_TOKEN are all RunTask container overrides set by run-task-dispatcher.ts,
# never baked into the image.
set -euo pipefail

: "${GIT_REMOTE_URL:?GIT_REMOTE_URL is required}"
: "${GIT_REF:?GIT_REF is required}"

CLONE_URL="$GIT_REMOTE_URL"
if [[ -n "${GITHUB_TOKEN:-}" && "$CLONE_URL" == https://github.com/* ]]; then
  # @intent Token-authenticated HTTPS clone -- SSH remotes can't use a token this way and are
  # left to fail with a clear git error if one is ever configured; every remote this project
  # actually uses today is HTTPS.
  CLONE_URL="${CLONE_URL/https:\/\/github.com\//https://x-access-token:${GITHUB_TOKEN}@github.com/}"
  echo "[release-runner] Cloning ${GIT_REMOTE_URL} at ${GIT_REF} (authenticated)..."
else
  echo "[release-runner] Cloning ${GIT_REMOTE_URL} at ${GIT_REF} (no GITHUB_TOKEN -- unauthenticated)..."
fi

# @intent init+fetch+checkout (not `git clone --branch`) works uniformly whether GIT_REF is a
# branch name, a tag, or a raw commit SHA -- `clone --branch` only accepts the first two.
# GitHub allows a shallow fetch of an arbitrary reachable commit SHA directly.
mkdir -p /workspace/project
cd /workspace/project
git init -q
git remote add origin "$CLONE_URL"
git fetch --depth 1 origin "$GIT_REF"
git checkout -q FETCH_HEAD

echo "[release-runner] Restoring libs (thonnas lib ci)..."
if [[ -n "${THONNAS_REGISTRY_AUTH_TOKEN:-}" ]]; then
  export THONNAS_REGISTRY_AUTH_TOKEN
fi
thonnas lib ci

# @intent `thonnas config get` (what db-migrate and every other required_env lookup actually
# calls) only reads already-resolved exports and .env.<env> files -- it never re-runs infra
# derivations itself. Those .env.<env> files are gitignored everywhere (real secrets, never
# committed), so the git clone above never brings one in. Resolving fresh here, inside the VPC
# where the real managed-strategy secrets (e.g. the RDS master-credentials secret) are actually
# reachable, is what makes a real connection's host/username/password show up for the dispatched
# command at all (confirmed live, FEAT-013 Phase 3.6's own re-proof).
echo "[release-runner] Resolving config (thonnas config resolve --env ${THONNAS_ENV:?THONNAS_ENV is required})..."
thonnas config resolve --env "$THONNAS_ENV"

# @intent "$@" is the RunTask container-command override (the real releaseCommand/seedCommand/
# rollbackCommand string, dispatched as a shell -c invocation by run-task-dispatcher.ts) -- never
# baked into this image, per Section 26.3. Runs from the cloned project root.
exec "$@"

