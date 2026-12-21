#!/bin/bash
set -e
MOCK_URL="${MOCK_URL:-http://mock:8000}"
export THONNAS_INSTALL_BASE_URL="${MOCK_URL}/beta"
export THONNAS_INSTALL_VERSION="latest"
export THONNAS_INSTALL_ARTIFACT_URL="${MOCK_URL}/beta/latest/thonnas-cli-latest-win32-x64.exe"
export INSTALL_PREFIX="/opt/thonnas"
export HOME="/tmp/test-home"
mkdir -p "$HOME"

# Fake uname so the install script thinks it's Windows and downloads .exe artifact
echo "=== Windows-style install test (fake uname) ==="
mkdir -p /tmp/fake-bin
cat > /tmp/fake-bin/uname << 'FAKE'
#!/bin/bash
case "$1" in
  -s) echo "MINGW64" ;;
  -m) echo "x86_64" ;;
  *)  echo "MINGW64" ;;
esac
FAKE
chmod +x /tmp/fake-bin/uname
export PATH="/tmp/fake-bin:$PATH"

curl -sSL "${MOCK_URL}/install-beta" | bash

echo "=== Verify ~/.bashrc was updated ==="
grep -q "/opt/thonnas/bin" "$HOME/.bashrc" || {
  echo "WINDOWS TEST FAILED (~/.bashrc missing install bindir)" >&2
  exit 1
}

echo "=== Verify thonnas in PATH after session refresh ==="
export PATH="/opt/thonnas/bin:$PATH"
which thonnas.exe || true
if ! thonnas.exe --version; then
  echo "WINDOWS TEST FAILED (thonnas.exe --version failed)" >&2
  exit 1
fi
echo "WINDOWS TEST PASSED"
exit 0

