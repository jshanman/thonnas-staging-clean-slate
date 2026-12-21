#!/usr/bin/env bash
# @intent Collect CLI artifacts (local or GHA download) and upload to the beta S3 prefix
set -euo pipefail
PKG="$(cd "$(dirname "$0")/.." && pwd)"
ROOT="$(cd "$PKG/../.." && pwd)"
DEST="$PKG/artifacts"
mkdir -p "$DEST"

if [ -d "$ROOT/artifacts" ]; then
  # @intent Copy files from actions/download-artifact into the CLI artifacts dir
  find "$ROOT/artifacts" -type f \( -name 'thonnas-cli-*' \) -print0 2>/dev/null \
    | while IFS= read -r -d '' f; do
        cp -f "$f" "$DEST/"
      done
fi

cd "$ROOT"
export CLI_NODE_THONNAS_CLI_S3_PREFIX="${CLI_NODE_THONNAS_CLI_S3_PREFIX:-beta}"
bash "$ROOT/project/scripts/deploy.beta.sh" --cli-only

