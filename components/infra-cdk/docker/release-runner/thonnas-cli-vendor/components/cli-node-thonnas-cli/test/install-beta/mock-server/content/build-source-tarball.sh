#!/bin/sh
# Build minimal source tarball for install-beta macOS test (same layout install_from_source_tarball expects).
set -e
ROOT=/tmp/source-build
TARBALL_NAME="thonnas-cli-latest-source"
CLI_DIR="$ROOT/$TARBALL_NAME/components/cli-node-thonnas-cli"
rm -rf "$ROOT"
mkdir -p "$CLI_DIR/bin" "$CLI_DIR/dist/bin"

# package.json: @thonnas/cli with bin and build script (creates dist/bin/thonnas.js)
cat > "$CLI_DIR/package.json" << 'PKG'
{
  "name": "@thonnas/cli",
  "version": "0.1.0",
  "bin": { "thonnas": "./bin/thonnas" },
  "scripts": { "build": "mkdir -p dist/bin && node -e \"require('fs').writeFileSync('dist/bin/thonnas.js', 'if(process.argv.includes(\\\"--version\\\")) console.log(\\\"0.1.0\\\"); else console.log(\\\"ok\\\");');\"" }
}
PKG

# bin/thonnas
printf '%s\n' '#!/usr/bin/env node' "require('../dist/bin/thonnas.js');" > "$CLI_DIR/bin/thonnas"
chmod +x "$CLI_DIR/bin/thonnas"

# Pre-create dist/bin/thonnas.js so npm run build can be a no-op or overwrite (install script runs npm run build)
mkdir -p "$CLI_DIR/dist/bin"
echo "if(process.argv.includes(\"--version\")) console.log(\"0.1.0\"); else console.log(\"ok\");" > "$CLI_DIR/dist/bin/thonnas.js"

OUT_DIR="${1:-.}"
tar -czf "$OUT_DIR/$TARBALL_NAME.tar.gz" -C "$ROOT" "$TARBALL_NAME"
rm -rf "$ROOT"
echo "Created $OUT_DIR/$TARBALL_NAME.tar.gz"

