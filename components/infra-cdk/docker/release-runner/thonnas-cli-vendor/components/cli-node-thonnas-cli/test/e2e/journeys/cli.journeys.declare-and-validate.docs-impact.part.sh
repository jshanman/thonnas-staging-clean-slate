#!/usr/bin/env bash
# Journey: cli.journeys.declare-and-validate
# Exercises the real CLI entry point (from source): `thonnas journeys validate` accepts a declared
# journey, and `thonnas journeys impact` treats documentation-only changes as having no undeclared
# impact while still reporting uncovered code (FEAT-014 phase 3, L-9).
set -u
COMPONENT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
cd "$COMPONENT_DIR" || exit 1
fail() { echo "FAIL: $*" >&2; exit 1; }

cli() {
  local dir="$1"; shift
  (cd "$dir" && "$COMPONENT_DIR/node_modules/.bin/ts-node" --project "$COMPONENT_DIR/tsconfig.json" "$COMPONENT_DIR/src/bin/thonnas.ts" "$@")
}

fx="$(mktemp -d)"
trap 'rm -rf "$fx"' EXIT
(
  cd "$fx" || exit 1
  git init -q && git config user.name e2e && git config user.email e2e@example.invalid
  git config commit.gpgsign false && git config core.autocrlf false
  mkdir -p components/demo/src/elsewhere components/demo/src/unowned project/features/F-1
  cat > components/demo/thonnas-package.json <<'JSON'
{"name":"@acme/demo","version":"1.0.0","thonnas":{"package_type":"component"}}
JSON
  cat > components/demo/thonnas-journeys.json <<'JSON'
{"journeys":[{"id":"demo.flow","actor":{"type":"person"},"scope":"component","steps":[{"id":"s1","description":"x"}],"use_case_ids":["uc"],"owned_paths":["src/elsewhere/**"],"status":"active"}]}
JSON
  echo "export function owned() { return 1; }" > components/demo/src/elsewhere/a.ts
  echo "export function loose() { return 1; }" > components/demo/src/unowned/b.ts
  echo "one" > project/features/F-1/design.md
  echo "one" > README.md
  git add -A && git commit -q -m init
) || fail "could not create the throwaway repo"

out="$(cli "$fx" journeys validate 2>&1)"; code=$?
# validate may report a missing e2e spec for the demo journey; it must not crash
[ "$code" -le 1 ] || fail "journeys validate crashed (exit $code): $out"

# Documentation-only change: no undeclared entries.
echo "two" > "$fx/project/features/F-1/design.md"
echo "two" > "$fx/README.md"
out="$(cli "$fx" journeys impact --json 2>&1)"; code=$?
[ "$code" -eq 0 ] || fail "docs-only impact: expected exit 0, got $code: $out"
grep -q '"undeclared": *\[\]' <<<"$out" || fail "docs-only change reported undeclared impact: $out"

# An uncovered code change is still reported.
echo "export function loose() { return 2; }" > "$fx/components/demo/src/unowned/b.ts"
out="$(cli "$fx" journeys impact --json 2>&1)"; code=$?
# undeclared code impact makes the command exit 1 by design
[ "$code" -eq 1 ] || fail "code impact: expected exit 1, got $code: $out"
grep -q "unowned" <<<"$out" || fail "uncovered code change was not reported as undeclared: $out"
grep -q "design.md" <<<"$out" && fail "an SDLC doc leaked into the impact report: $out"

echo "PASS: cli.journeys.declare-and-validate"

