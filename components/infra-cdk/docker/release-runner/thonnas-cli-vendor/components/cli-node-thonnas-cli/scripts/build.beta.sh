#!/usr/bin/env bash
# @intent Build CLI for beta: tsc then Docker SEA binaries for all platforms (output -> repo dist/)
set -e
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
COMPONENT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
cd "$COMPONENT_DIR"
npm ci 2>/dev/null || true
npm run build
npm run build:sea:all

