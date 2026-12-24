#!/usr/bin/env bash
# @intent Install infra-docker deps so infra derivation can run during config setup
set -e
. "$(dirname "$0")/config/resolve-repo-root.sh"

if ! command -v npm >/dev/null 2>&1; then
  echo "npm not found; skipping infra-docker setup" >&2
  exit 0
fi

(cd "$COMPONENT_ROOT" && npm install)

# @intent e2e-build fails closed without project/generated/infra-graph.<env>.json, and `thonnas config setup` / `thonnas build` run e2e-build.
# Generate the graph here so setup -> config setup -> build -> start needs no extra command. It is env-specific and depends only on the
# installed components, so `thonnas setup` (re)generates it after every install; THONNAS_ENV is set by thonnas setup (default development).
if command -v thonnas >/dev/null 2>&1; then
  echo "[infra-docker setup] thonnas infra graph --env ${THONNAS_ENV:-development}…"
  (cd "$REPO_ROOT" && thonnas infra graph --env "${THONNAS_ENV:-development}")
else
  echo "[infra-docker setup] thonnas not on PATH; run 'thonnas infra graph --env ${THONNAS_ENV:-development}' before config setup/build" >&2
fi

