#!/usr/bin/env bash
# @intent Bootstrap api-nest: merge module/common npm fragments into package.json. Dependencies are installed inside the image (Linux binaries), not on the host.
set -euo pipefail

# Repo root for this component (directory containing package.json)
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

# @intent deps:aggregate (plain node, no deps of its own) must run and rewrite package.json
# BEFORE installing, merging in npm deps declared by each installed module/common's own fragment
# package.json (src/modules/<name>/package.json, src/common/package.json) -- modules declare
# npm deps there, not in thonnas-package.json. The image build then installs the merged set.

echo "[api-nest setup] npm run deps:aggregate (merge fragment package.json into root)…"
npm run deps:aggregate

echo "[api-nest setup] done."

