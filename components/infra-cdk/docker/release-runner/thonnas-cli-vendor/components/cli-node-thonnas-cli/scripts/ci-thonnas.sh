#!/usr/bin/env bash
# @intent Run thonnas (SEA, dist, or PATH) from the git root for CI deploy
set -euo pipefail
PKG="$(cd "$(dirname "$0")/.." && pwd)"
ROOT="$(cd "$PKG/../.." && pwd)"

if [ "$#" -lt 1 ]; then
  echo "usage: ci-thonnas.sh <thonnas-args...>" >&2
  exit 2
fi

# @intent Prefer the triggering ref so CDK stack names match the branch
git_tag="${GITHUB_REF_NAME:-}"
if [ -z "$git_tag" ]; then
  git_tag="$(git -C "$ROOT" branch --show-current 2>/dev/null || true)"
fi

has_git_tag=false
for a in "$@"; do
  if [ "$a" = "--git-tag" ]; then
    has_git_tag=true
    break
  fi
done

extra=()
# @intent --git-tag only applies to subcommands that take deploy-context flags
# (config resolve, release); "infra graph" has no such option.
if [ "$has_git_tag" = false ] && [ -n "$git_tag" ] && [ "${1:-}" != "infra" ]; then
  extra+=(--git-tag "$git_tag")
fi

find_sea() {
  local d sea
  for d in "$ROOT/artifacts" "$PKG/artifacts"; do
    [ -d "$d" ] || continue
    sea="$(find "$d" -type f -name 'thonnas-cli-*-linux-x64' ! -name '*latest*' 2>/dev/null | head -n1 || true)"
    if [ -n "$sea" ]; then
      printf '%s\n' "$sea"
      return 0
    fi
  done
  return 1
}

cd "$ROOT"
export THONNAS_PROJECT_ROOT="$ROOT"

if [ -n "${THONNAS_BIN:-}" ]; then
  exec "$THONNAS_BIN" "$@" "${extra[@]}"
fi

if sea="$(find_sea)"; then
  chmod +x "$sea"
  if "$sea" --version >/dev/null 2>&1; then
    exec "$sea" "$@" "${extra[@]}"
  fi
  echo "ci-thonnas.sh: SEA not runnable on this host; trying dist CLI"
fi

if [ -f "$PKG/dist/bin/thonnas.js" ]; then
  exec node "$PKG/dist/bin/thonnas.js" "$@" "${extra[@]}"
fi

if command -v thonnas >/dev/null 2>&1; then
  exec thonnas "$@" "${extra[@]}"
fi

echo "ci-thonnas.sh: no thonnas binary (build SEA/dist first, or set THONNAS_BIN)" >&2
exit 1

