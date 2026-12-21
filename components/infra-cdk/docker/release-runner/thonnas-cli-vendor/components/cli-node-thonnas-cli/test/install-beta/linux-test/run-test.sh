#!/bin/bash
set -e
# Mock server base URL (no trailing slash); install script at {MOCK_URL%/}/install-beta
# Linux uses source tarball (npm install + npm link), so thonnas ends up in npm global bin.
# Exit codes: 0 = passed, 1 = failed. 137 = container killed (e.g. OOM or compose --abort-on-container-exit).
MOCK_URL="${MOCK_URL:-http://mock:8000}"
export THONNAS_INSTALL_BASE_URL="${MOCK_URL}/beta"
export THONNAS_INSTALL_VERSION="latest"

echo "=== Linux install test: curl | sh (source install) ==="
curl -sSL "${MOCK_URL}/install-beta" | bash

echo "=== Verify thonnas in PATH ==="
NPM_BIN=$(npm bin -g 2>/dev/null || true)
export PATH="${NPM_BIN:+$NPM_BIN:}${PATH}"
which thonnas || true
if ! thonnas --version; then
  echo "LINUX TEST FAILED (thonnas --version failed)" >&2
  exit 1
fi
echo "LINUX TEST PASSED"
exit 0

