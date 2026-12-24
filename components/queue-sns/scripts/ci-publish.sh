#!/usr/bin/env bash
# @intent Publish the tarball this run built to the marketplace of this branch's release channel.
#   beta    -> the beta marketplace
#   staging -> THONNAS_REGISTRY_URL (no default yet)
#   main    -> THONNAS_REGISTRY_URL (no default yet)
#   <dir>:  optional package directory, for a package that is not in the current directory.
# Run from the package directory, next to ci-version.sh. The tarball is matched by the version
# ci-version.sh gives this commit, so an older tarball is never published by mistake.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
ARTIFACTS_DIR="${GITHUB_WORKSPACE:-$PWD}/artifacts"

if [ -n "${1:-}" ]; then
  cd "$1"
elif [ ! -f thonnas-package.json ]; then
  cd "${SCRIPT_DIR}/.."
fi

REF_NAME="${THONNAS_CI_BRANCH:-${GITHUB_REF_NAME:-$(git branch --show-current 2>/dev/null || true)}}"
case "$REF_NAME" in
  beta) DEFAULT_REGISTRY="https://beta.marketplace.thonnas-mvp.parfiamlabs.com" ;;
  staging | main | master) DEFAULT_REGISTRY="" ;;
  *)
    echo "Not publishing from ref '${REF_NAME:-detached}' (only beta, staging and main release)." >&2
    exit 1
    ;;
esac

REGISTRY="${THONNAS_REGISTRY_URL:-$DEFAULT_REGISTRY}"
if [ -z "$REGISTRY" ]; then
  echo "No marketplace is set for branch '${REF_NAME}'. Set THONNAS_REGISTRY_URL for this environment; nothing was published." >&2
  exit 1
fi

VER="$(THONNAS_CI_BRANCH="$REF_NAME" bash "${SCRIPT_DIR}/ci-version.sh" --print "$PWD")"
KEY="$(node -p "String(require('./thonnas-package.json').name).split('/').pop()")"

SEARCH=()
[ -d dist ] && SEARCH+=("dist")
[ -d "$ARTIFACTS_DIR" ] && SEARCH+=("$ARTIFACTS_DIR")
TARBALL=""
if [ "${#SEARCH[@]}" -gt 0 ]; then
  TARBALL="$(find "${SEARCH[@]}" -type f -name "${KEY}-${VER}.tgz" | head -1)"
fi
if [ -z "$TARBALL" ]; then
  echo "No tarball ${KEY}-${VER}.tgz under dist/ or ${ARTIFACTS_DIR}; nothing was published." >&2
  exit 1
fi

echo "Publishing ${KEY} ${VER} to ${REGISTRY}"
thonnas publish "$TARBALL" --yes --registry "$REGISTRY"

