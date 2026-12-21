#!/usr/bin/env bash
# @intent CI smoke test: a SEA binary must load its embedded ast-grep addon and run `journeys impact` against a real git diff.
# Usage: scripts/smoke-sea-journeys.sh [binary]   (default: the linux-x64 binary in ./artifacts; must match the host)
set -euo pipefail
BIN="${1:-$(ls "$(pwd)"/artifacts/thonnas-cli-*-linux-x64 | head -1)}"
[ -x "$BIN" ] || chmod +x "$BIN"
W="$(mktemp -d)"; trap 'rm -rf "$W"' EXIT
cd "$W"
git init -q
git config user.email smoke@example.com; git config user.name smoke
mkdir -p components/c/src
echo '{"name":"@thonnas/c","version":"1.0.0","thonnas":{"package_type":"component"}}' > components/c/thonnas-package.json
echo '{"journeys":[{"id":"f.j","actor":{"type":"person"},"scope":"component","steps":[{"id":"s1","description":"x"}],"use_case_ids":["uc"],"owned_paths":["src/x/**"],"status":"active"}]}' > components/c/thonnas-journeys.json
printf '// @usecase uc\nexport function run() { return 1; }\n' > components/c/src/index.ts
git add -A; git commit -qm init
printf '// @usecase uc\nexport function run() { return 999; }\n' > components/c/src/index.ts
OUT="$("$BIN" journeys impact --json)"
echo "$OUT"
# the journey is only found through the AST (annotation) path, so this fails if the addon did not load
echo "$OUT" | grep -q '"directly_touched":\["f.j"\]' && echo "$OUT" | grep -q 'ast-annotation'
echo "[smoke-sea-journeys] OK"

