#!/usr/bin/env bash
# Mac-only test: run install-beta flow with Docker mock server; verify Node version check and happy path.
# Uses nvm for Test 1 (node 18) and Test 2 (lowest node >= 22) when available; restores nvm at exit.
# Usage: ./test/install-beta/run-mac-isolated.sh
# Requires: Docker (for mock server), curl, bash. Node via nvm (18 + any >= 22) for both tests.
set -e

if [ "$(uname -s)" != "Darwin" ]; then
  echo "Skipping Mac-only test (not Darwin). Run on macOS to test." >&2
  exit 0
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
COMPONENT_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
ISOLATED_DIR="$(mktemp -d)"
MOCK_PORT="${MOCK_PORT:-18080}"
MOCK_URL="http://127.0.0.1:$MOCK_PORT"
INSTALL_SCRIPT_PATH="$ISOLATED_DIR/install-beta.sh"
NVM_SAVED=""

# Load nvm if available (common locations)
load_nvm() {
  if [ -n "${NVM_DIR:-}" ] && [ -s "$NVM_DIR/nvm.sh" ]; then
    # shellcheck source=/dev/null
    . "$NVM_DIR/nvm.sh"
    return 0
  fi
  if [ -s "$HOME/.nvm/nvm.sh" ]; then
    # shellcheck source=/dev/null
    . "$HOME/.nvm/nvm.sh"
    return 0
  fi
  return 1
}

# Pick lowest installed nvm version with major >= min_major; echo version (e.g. v20.18.0) or empty
nvm_lowest_ge() {
  local min_major="$1"
  nvm list --no-alias 2>/dev/null | sed -n 's/.*\(v[0-9][0-9]*\.[0-9][0-9]*\.[0-9][0-9]*\).*/\1/p' | sort -uV | while IFS= read -r v; do
    local major="${v#v}"
    major="${major%%.*}"
    if [ -n "$major" ] && [ "$major" -ge "$min_major" ] 2>/dev/null; then
      echo "$v"
      break
    fi
  done
}

cleanup() {
  if [ -n "$NVM_SAVED" ] && load_nvm 2>/dev/null; then
    nvm use "$NVM_SAVED" 2>/dev/null || true
  fi
  echo "=== Cleanup ==="
  docker rm -f thonnas-install-mock 2>/dev/null || true
  rm -rf "$ISOLATED_DIR"
}
trap cleanup EXIT

echo "=== Mac install-beta test ==="
echo "Isolated dir: $ISOLATED_DIR"
echo "Starting mock server on port $MOCK_PORT ..."

# Remove any existing container so docker run succeeds
docker rm -f thonnas-install-mock 2>/dev/null || true

# Build and run mock server (from component root)
cd "$COMPONENT_ROOT"
docker build -q -f test/install-beta/mock-server/Dockerfile -t thonnas-install-mock-img .
docker run -d --name thonnas-install-mock -p "$MOCK_PORT:8000" thonnas-install-mock-img

# Wait for server to be ready (container needs a moment to bind)
sleep 2
for i in {1..30}; do
  if curl -sSf -o /dev/null "$MOCK_URL/install-beta" 2>/dev/null; then
    break
  fi
  [ "$i" -eq 30 ] && (echo "Mock server did not become ready" >&2; exit 1)
  sleep 1
done
sleep 0.5

# Download install script and verify we got real content
curl -sSL "$MOCK_URL/install-beta" -o "$INSTALL_SCRIPT_PATH"
chmod +x "$INSTALL_SCRIPT_PATH"
if [ ! -s "$INSTALL_SCRIPT_PATH" ]; then
  echo "Downloaded install script is empty" >&2
  exit 1
fi
if ! grep -q "MIN_NODE_MAJOR\|install_macos" "$INSTALL_SCRIPT_PATH"; then
  echo "Downloaded install script does not look valid" >&2
  exit 1
fi

# Load nvm and save current version for restore at exit
if load_nvm 2>/dev/null; then
  NVM_SAVED=$(nvm current 2>/dev/null || echo "default")
fi

TOTAL_TESTS=2
PASSED=0
FAILED=0
SKIPPED=0

# --- Test 1: Node version too low — must exit 4 and print instructions (use nvm node 18)
echo "=== Test 1: Node version too low (expect exit 4 and instructions) ==="
TEST1_PASS=0
if load_nvm 2>/dev/null && nvm use 18 2>/dev/null; then
  export THONNAS_INSTALL_BASE_URL="$MOCK_URL/beta"
  export THONNAS_INSTALL_VERSION="latest"
  OUT_LOW_FILE="$ISOLATED_DIR/out_low.txt"
  : > "$OUT_LOW_FILE"
  set +e
  bash "$INSTALL_SCRIPT_PATH" >> "$OUT_LOW_FILE" 2>&1
  EXIT_LOW=$?
  set -e
  OUT_LOW=$(cat "$OUT_LOW_FILE" 2>/dev/null || true)
  if [ "$EXIT_LOW" -eq 4 ] && echo "$OUT_LOW" | grep -q "Node.js v22\|minimum required\|Install or update"; then
    TEST1_PASS=1
  fi
  if [ "$TEST1_PASS" -eq 1 ]; then
    PASSED=$((PASSED + 1))
    echo "  ✓ Exit 4 and instructions shown when Node < v22 (node $(node -v 2>/dev/null))"
  else
    FAILED=$((FAILED + 1))
    echo "  ✗ FAILED: Expected exit code 4 and upgrade instructions (got exit $EXIT_LOW)" >&2
    [ "$EXIT_LOW" -ne 4 ] && echo "    Exit code: expected 4, got $EXIT_LOW" >&2
    echo "$OUT_LOW" | grep -q "Node.js v22\|minimum required\|Install or update" || echo "    Output missing expected instructions" >&2
  fi
else
  SKIPPED=$((SKIPPED + 1))
  TEST1_SKIP=1
  echo "  Skipped (nvm or Node 18 not available; install with: nvm install 18)"
fi

# --- Test 2: Happy path — install with lowest Node >= 22, verify thonnas works
echo "=== Test 2: Happy path (install, npm link, verify thonnas) ==="
TEST2_RAN=0
NVM_VER_22=""
if load_nvm 2>/dev/null; then
  NVM_VER_22=$(nvm_lowest_ge 22)
fi
if [ -n "$NVM_VER_22" ] && nvm use "$NVM_VER_22" 2>/dev/null; then
  TEST2_RAN=1
  export THONNAS_INSTALL_LIB="$ISOLATED_DIR/lib"
  export npm_config_prefix="$ISOLATED_DIR/npm-global"
  mkdir -p "$ISOLATED_DIR/npm-global"
  OUT_HAPPY_FILE="$ISOLATED_DIR/out_happy.txt"
  : > "$OUT_HAPPY_FILE"
  export THONNAS_INSTALL_BASE_URL="$MOCK_URL/beta"
  export THONNAS_INSTALL_VERSION="latest"
  export THONNAS_INSTALL_LIB="$ISOLATED_DIR/lib"
  export npm_config_prefix="$ISOLATED_DIR/npm-global"
  set +e
  bash "$INSTALL_SCRIPT_PATH" >> "$OUT_HAPPY_FILE" 2>&1
  EXIT_HAPPY=$?
  set -e
  OUT_HAPPY=$(cat "$OUT_HAPPY_FILE" 2>/dev/null || true)

  TEST2_PASS=0
  if [ "$EXIT_HAPPY" -eq 0 ] && echo "$OUT_HAPPY" | grep -q "installed successfully\|Installed successfully"; then
    export PATH="$ISOLATED_DIR/npm-global/bin:$PATH"
    if command -v thonnas >/dev/null 2>&1 && thonnas --version >/dev/null 2>&1; then
      if [ -d "$ISOLATED_DIR/lib" ] && ls "$ISOLATED_DIR/lib"/thonnas-cli-*-source >/dev/null 2>&1; then
        TEST2_PASS=1
      fi
    fi
  fi
  if [ "$TEST2_PASS" -eq 1 ]; then
    PASSED=$((PASSED + 1))
    echo "  ✓ Install succeeded, thonnas in PATH, source in THONNAS_INSTALL_LIB (node $(node -v 2>/dev/null))"
    echo "    $(thonnas --version 2>/dev/null || true)"
  else
    FAILED=$((FAILED + 1))
    echo "  ✗ FAILED: Happy path install or verify" >&2
    [ "$EXIT_HAPPY" -ne 0 ] && echo "    Install script exit code: $EXIT_HAPPY" >&2
    echo "$OUT_HAPPY" | grep -q "installed successfully\|Installed successfully" || echo "    Missing success message in output" >&2
    command -v thonnas >/dev/null 2>&1 || echo "    thonnas not in PATH after install" >&2
    [ -d "$ISOLATED_DIR/lib" ] || echo "    THONNAS_INSTALL_LIB not created" >&2
  fi
fi
if [ "$TEST2_RAN" -eq 0 ]; then
  SKIPPED=$((SKIPPED + 1))
  echo "  Skipped (nvm or no Node >= 22 installed; install with: nvm install 22)"
fi

# --- Summary
echo ""
echo "=== Summary ==="
echo "  Total:   $TOTAL_TESTS test(s)"
echo "  Passed:  $PASSED"
echo "  Failed:  $FAILED"
echo "  Skipped: $SKIPPED"
if [ "$FAILED" -gt 0 ]; then
  echo ""
  echo "Mac install-beta test failed." >&2
  exit 1
fi
echo ""
echo "Mac install-beta test passed."

