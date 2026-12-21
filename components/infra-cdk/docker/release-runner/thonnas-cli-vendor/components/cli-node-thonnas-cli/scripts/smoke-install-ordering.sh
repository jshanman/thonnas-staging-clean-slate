#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CLI_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"

echo "--- Install ordering smoke ---"
cd "$CLI_ROOT"

# @intent Run the maintained mixed-graph smoke that proves components land before module patches
RUN_E2E_TESTS=true npx jest --runInBand test/e2e/module-install-ordering.e2e.test.ts --silent=false

echo "  install ordering smoke: PASS"

