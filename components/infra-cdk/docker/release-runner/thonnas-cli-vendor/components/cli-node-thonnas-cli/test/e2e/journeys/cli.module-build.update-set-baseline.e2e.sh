#!/usr/bin/env bash
# Journey: cli.module-build.update-set-baseline (FEAT-014)
# Exercises the real CLI entry point (from source) for the user-visible contract of the
# baseline options. The tag-resolution, snapshot, sweep and cleanup flows run against real git in
# src/lib/prev-baseline/__tests__ (Jest); a full module build against a published module is the
# Phase 4 staging run (tm-user).
set -u
COMPONENT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
cd "$COMPONENT_DIR" || exit 1
CLI=(npx ts-node src/bin/thonnas.ts)
fail() { echo "FAIL: $*" >&2; exit 1; }

help_out="$("${CLI[@]}" module build --help 2>&1)" || fail "module build --help exited non-zero"
grep -q -- "--no-update-set" <<<"$help_out" || fail "help does not list --no-update-set"
grep -q -- "--prev-version" <<<"$help_out" || fail "help does not list --prev-version"
grep -q -- "--prev-ref" <<<"$help_out" || fail "help does not list --prev-ref"
grep -qi "git tags" <<<"$help_out" || fail "help does not state tag auto-detect is the default"

count_baselines() { ls .thonnas/tmp/prev-baseline 2>/dev/null | wc -l; }

# Each contradictory pair is rejected before any work (exit 1, names both flags).
expect_conflict() {
  local a="$1" b="$2"; shift 2
  local before after out code
  before="$(count_baselines)"
  out="$("${CLI[@]}" module build tm-x "$@" 2>&1)"; code=$?
  [ "$code" -eq 1 ] || fail "$a with $b: expected exit 1, got $code"
  grep -qi "mutually exclusive" <<<"$out" || fail "$a with $b: message does not say mutually exclusive"
  grep -q -- "$a" <<<"$out" || fail "$a with $b: message does not name $a"
  grep -q -- "$b" <<<"$out" || fail "$a with $b: message does not name $b"
  after="$(count_baselines)"
  [ "$before" -eq "$after" ] || fail "$a with $b left a baseline directory behind"
}
expect_conflict --prev-version --no-update-set --prev-version . --no-update-set
expect_conflict --prev-ref --prev-version --prev-ref 1.0.0 --prev-version .
expect_conflict --prev-ref --no-update-set --prev-ref 1.0.0 --no-update-set

# An unknown --prev-ref fails with exit code 3 (baseline unresolved) naming what was tried.
fx="$(mktemp -d)"
trap 'rm -rf "$fx"' EXIT
(
  cd "$fx" || exit 1
  git init -q && git config user.name e2e && git config user.email e2e@example.invalid
  git config commit.gpgsign false
  mkdir -p components docs
  : > components/.gitkeep
  echo '{"name":"@thonnas/tm-x","version":"0.1.0"}' > thonnas-package.json
  echo '{}' > thonnas-package.module.json
  echo 'x' > docs/package-overview.md
  echo 'x' > docs/changelog.0.1.0.md
  git add -A && git commit -q -m init
) || fail "could not create the throwaway module repo"

ref_out="$(cd "$fx" && "$COMPONENT_DIR/node_modules/.bin/ts-node" --project "$COMPONENT_DIR/tsconfig.json" "$COMPONENT_DIR/src/bin/thonnas.ts" module build tm-x --prev-ref 9.9.9 2>&1)"; code=$?
[ "$code" -eq 3 ] || fail "unknown --prev-ref: expected exit 3, got $code: $ref_out"
grep -q "9.9.9" <<<"$ref_out" || fail "unknown --prev-ref: message does not name the value"
grep -qi "looked up" <<<"$ref_out" || fail "unknown --prev-ref: message does not say what was tried"
[ ! -d "$fx/.thonnas/tmp/prev-baseline" ] || fail "unknown --prev-ref left a baseline directory behind"

echo "PASS: cli.module-build.update-set-baseline"

