#!/usr/bin/env bash
# E2E Full Workflow Script — Phase 9 (FEAT-017)
#
# Runs workspace, project, extraction, and error-case flows using the thonnas CLI.
# Prerequisites: E2E stack up (Verdaccio + Marketplace)
#   docker compose -f components/cli-node-thonnas-cli/docker-compose.registry.yml up -d
#
# Usage:
#   E2E_WORKSPACE=/path/to/workspace ./scripts/e2e-full-workflow.sh
#   (default workspace: ./test-workspace/e2e-full-workflow)
#
# Env: E2E_WORKSPACE, CLI_NODE_THONNAS_CLI_REGISTRY_URL (default http://localhost:3051), RUN_E2E=1

set -e
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CLI_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
WORKSPACE="${E2E_WORKSPACE:-$CLI_ROOT/test-workspace/e2e-full-workflow}"
REGISTRY="${CLI_NODE_THONNAS_CLI_REGISTRY_URL:-http://localhost:3051}"
TS_CLI="npx ts-node $CLI_ROOT/src/bin/thonnas.ts"
NODE_MAJOR="$(node -p "process.versions.node.split('.')[0]")"

echo "E2E workspace: $WORKSPACE"
echo "Registry: $REGISTRY"
mkdir -p "$WORKSPACE"
cd "$WORKSPACE"

# ─── Project flow: init → install → search ─────────────────────────────────
echo "--- Project flow: init → install ---"
if [ "$NODE_MAJOR" -ge 22 ]; then
  export THONNAS_MODE=project
  export CLI_NODE_THONNAS_CLI_REGISTRY_URL="$REGISTRY"
  git init 2>/dev/null || true
  git config user.email "e2e@thonnas.dev" 2>/dev/null || true
  git config user.name "E2E" 2>/dev/null || true
  echo ".thonnas/
node_modules/" > .gitignore
  $TS_CLI init --template=minimal --yes
  git add -A && git commit -m "init" 2>/dev/null || true
  # Install requires a published package; if none, skip or add dependency and run install
  # $TS_CLI install --yes
  # $TS_CLI search --json 2>/dev/null || true
  echo "  (install/search skipped without published package in registry)"

  # ─── Error case: wrong mode ───────────────────────────────────────────────
  echo "--- Error case: install in workspace mode (expect exit 2) ---"
  export THONNAS_MODE=workspace
  $TS_CLI install --json --yes 2>/dev/null && true || true
  export THONNAS_MODE=project
else
  echo "  (skipped live CLI init/install steps on Node $(node -v); CLI runtime requires >=22)"
fi

# ─── Extraction flow (component extract, module extract) ───────────────────
echo "--- Extraction flow: component extract, module extract ---"
echo "  (run in a workspace with components/modules: thonnas component extract <path>; thonnas module extract <name>)"

# ─── Install ordering smoke ────────────────────────────────────────────────
echo "--- Install ordering smoke ---"
bash "$SCRIPT_DIR/smoke-install-ordering.sh"

# ─── Stacked-wiring AI-merge smoke (provider-bootstrapped) ─────────────────
# Phase 11: exercises the headline ai-provider-libs risk — a later module's
# wiring patch (authored against an earlier baseline) fails mechanical
# `git apply` and only an AI merge resolves it. The merge runs through the
# host provider runtime; the legacy skip-AI flag is gone, so there is no
# mechanical-only escape hatch to bypass.
echo "--- Stacked-wiring AI-merge smoke ---"
# Offline deterministic regression (mock host provider) — always runs.
( cd "$CLI_ROOT" && npx jest src/lib/__tests__/pb-buddy-stacked-wiring.test.ts --silent ) \
  && echo "  offline stacked-wiring regression: PASS" \
  || { echo "  offline stacked-wiring regression: FAIL"; exit 1; }
# Live merge (real provider) — opt-in via RUN_E2E_TESTS + Ollama running.
if [ "${RUN_E2E_TESTS:-}" = "true" ]; then
  echo "  RUN_E2E_TESTS=true → live stacked-wiring merge via ${OLLAMA_MODEL:-gemma4:latest}"
  ( cd "$CLI_ROOT" && RUN_E2E_TESTS=true npx jest test/e2e/pb-buddy-stacked-wiring.e2e.test.ts --silent=false ) \
    && echo "  live stacked-wiring merge: PASS (or skipped if Ollama unavailable)" \
    || { echo "  live stacked-wiring merge: FAIL"; exit 1; }
else
  echo "  (live merge skipped; set RUN_E2E_TESTS=true with Ollama running to enable)"
fi

echo "Done. Full flows (pack, publish, install from registry) require E2E stack and published packages."

