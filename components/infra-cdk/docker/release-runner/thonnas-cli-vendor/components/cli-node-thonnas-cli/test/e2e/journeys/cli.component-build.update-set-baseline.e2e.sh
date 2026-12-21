#!/usr/bin/env bash
# Journey: cli.component-build.update-set-baseline (FEAT-014 phase 3)
# Exercises the real CLI entry point (from source) for `thonnas component build`: the baseline flags,
# their conflicts, an unknown --prev-ref, and a real two-tag build in a throwaway git repo whose
# component lives in a subfolder. Tag resolution, snapshot and cleanup internals are covered by Jest
# (src/lib/prev-baseline and src/commands/component/__tests__).
set -u
COMPONENT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
cd "$COMPONENT_DIR" || exit 1
fail() { echo "FAIL: $*" >&2; exit 1; }

# run the CLI from source inside a given directory
cli() {
  local dir="$1"; shift
  (cd "$dir" && "$COMPONENT_DIR/node_modules/.bin/ts-node" --project "$COMPONENT_DIR/tsconfig.json" "$COMPONENT_DIR/src/bin/thonnas.ts" "$@")
}

help_out="$(cli "$COMPONENT_DIR" component build --help 2>&1)" || fail "component build --help exited non-zero"
for flag in --prev-ref --prev-version --no-update-set; do
  grep -q -- "$flag" <<<"$help_out" || fail "help does not list $flag"
done
grep -qi "git tags" <<<"$help_out" || fail "help does not state tag auto-detect is the default"

fx="$(mktemp -d)"
trap 'rm -rf "$fx"' EXIT
(
  cd "$fx" || exit 1
  git init -q && git config user.name e2e && git config user.email e2e@example.invalid
  git config commit.gpgsign false && git config core.autocrlf false
  printf '.thonnas/\ndist/\n' > .gitignore
  mkdir -p .thonnas components/api-x/src components/api-x/docs
  release() {
    printf '{"name":"@acme/api-x","version":"%s","thonnas":{"package_type":"component"}}\n' "$1" > components/api-x/thonnas-package.json
    echo "export const a = $2;" > components/api-x/src/a.ts
    echo "overview" > components/api-x/docs/package-overview.md
    echo "changes" > "components/api-x/docs/changelog.$1.md"
    git add -A && git commit -q -m "v$1"
  }
  release 0.1.0 1 && git tag 0.1.0
  release 0.2.0 2
) || fail "could not create the throwaway component repo"

count_baselines() { ls "$fx/.thonnas/tmp/prev-baseline" 2>/dev/null | wc -l; }

# Each contradictory pair is rejected before any work (exit 1, names both flags).
expect_conflict() {
  local a="$1" b="$2"; shift 2
  local out code
  out="$(cli "$fx" component build components/api-x "$@" 2>&1)"; code=$?
  [ "$code" -eq 1 ] || fail "$a with $b: expected exit 1, got $code"
  grep -qi "mutually exclusive" <<<"$out" || fail "$a with $b: message does not say mutually exclusive"
  grep -q -- "$a" <<<"$out" || fail "$a with $b: message does not name $a"
  grep -q -- "$b" <<<"$out" || fail "$a with $b: message does not name $b"
  [ "$(count_baselines)" -eq 0 ] || fail "$a with $b left a baseline directory behind"
}
expect_conflict --prev-version --no-update-set --prev-version . --no-update-set
expect_conflict --prev-ref --prev-version --prev-ref 0.1.0 --prev-version .
expect_conflict --prev-ref --no-update-set --prev-ref 0.1.0 --no-update-set

# An unknown --prev-ref fails with exit code 3 naming what was tried.
out="$(cli "$fx" component build components/api-x --prev-ref 9.9.9 --no-module-removal --skip-validation --yes 2>&1)"; code=$?
[ "$code" -eq 3 ] || fail "unknown --prev-ref: expected exit 3, got $code: $out"
grep -q "9.9.9" <<<"$out" || fail "unknown --prev-ref: message does not name the value"
grep -qi "looked up" <<<"$out" || fail "unknown --prev-ref: message does not say what was tried"
[ "$(count_baselines)" -eq 0 ] || fail "unknown --prev-ref left a baseline directory behind"

# Default build: update set against the previous tag, snapshot removed afterwards, no sibling folder.
out="$(cli "$fx" component build components/api-x --no-module-removal --skip-validation --yes 2>&1)"; code=$?
[ "$code" -eq 0 ] || fail "default build: expected exit 0, got $code: $out"
grep -q "from 0.1.0" <<<"$out" || fail "default build: output does not show the 0.1.0 baseline: $out"
[ "$(count_baselines)" -eq 0 ] || fail "default build left a baseline directory behind"
[ ! -e "$fx-prev" ] || fail "default build created a sibling -prev folder"

# --no-update-set builds the create-all set only.
out="$(cli "$fx" component build components/api-x --no-update-set --no-module-removal --skip-validation --yes 2>&1)"; code=$?
[ "$code" -eq 0 ] || fail "--no-update-set: expected exit 0, got $code: $out"
grep -q "from 0.1.0" <<<"$out" && fail "--no-update-set: still built an update set"

echo "PASS: cli.component-build.update-set-baseline"

