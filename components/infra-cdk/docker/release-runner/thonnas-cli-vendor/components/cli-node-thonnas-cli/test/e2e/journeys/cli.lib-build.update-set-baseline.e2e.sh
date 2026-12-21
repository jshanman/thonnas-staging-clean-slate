#!/usr/bin/env bash
# Journey: cli.lib-build.update-set-baseline (FEAT-014 phase 3)
# Exercises the real CLI entry point (from source) for `thonnas lib build`: the baseline flags, their
# conflicts, a real two-tag build in a throwaway git repo, and the not-git behaviour (default exits 3
# with the alternatives; --no-update-set still works). Internals are covered by Jest
# (src/commands/lib/__tests__/lib-build.test.ts and src/lib/prev-baseline).
set -u
COMPONENT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
cd "$COMPONENT_DIR" || exit 1
fail() { echo "FAIL: $*" >&2; exit 1; }

cli() {
  local dir="$1"; shift
  (cd "$dir" && "$COMPONENT_DIR/node_modules/.bin/ts-node" --project "$COMPONENT_DIR/tsconfig.json" "$COMPONENT_DIR/src/bin/thonnas.ts" "$@")
}

help_out="$(cli "$COMPONENT_DIR" lib build --help 2>&1)" || fail "lib build --help exited non-zero"
for flag in --prev-ref --prev-version --no-update-set; do
  grep -q -- "$flag" <<<"$help_out" || fail "help does not list $flag"
done
grep -qi "git tags" <<<"$help_out" || fail "help does not state tag auto-detect is the default"

write_lib() {
  local dir="$1" version="$2" body="$3"
  mkdir -p "$dir/docs"
  printf '{"name":"@acme/sdk-x","version":"%s","thonnas":{"package_type":"lib","key":"sdk-x","lib_type":"sdk"}}\n' "$version" > "$dir/thonnas-package.json"
  echo "$body" > "$dir/README.md"
  echo "overview" > "$dir/docs/package-overview.md"
  echo "changes" > "$dir/docs/changelog.$version.md"
}

fx="$(mktemp -d)"
nogit="$(mktemp -d)"
trap 'rm -rf "$fx" "$nogit"' EXIT
(
  cd "$fx" || exit 1
  git init -q && git config user.name e2e && git config user.email e2e@example.invalid
  git config commit.gpgsign false && git config core.autocrlf false
  printf '.thonnas/\ndist/\n' > .gitignore
  mkdir -p .thonnas
  echo seed > seed.txt && git add -A && git commit -q -m seed && git tag 0.0.1
  write_lib libs/sdk-x 1.0.0 one && git add -A && git commit -q -m v1 && git tag 1.0.0
  write_lib libs/sdk-x 1.1.0 two && git add -A && git commit -q -m v2
) || fail "could not create the throwaway lib repo"
write_lib "$nogit/sdk-x" 1.0.0 one

count_baselines() { ls "$fx/.thonnas/tmp/prev-baseline" 2>/dev/null | wc -l; }

expect_conflict() {
  local a="$1" b="$2"; shift 2
  local out code
  out="$(cli "$fx" lib build libs/sdk-x "$@" 2>&1)"; code=$?
  [ "$code" -eq 1 ] || fail "$a with $b: expected exit 1, got $code"
  grep -qi "mutually exclusive" <<<"$out" || fail "$a with $b: message does not say mutually exclusive"
  grep -q -- "$a" <<<"$out" || fail "$a with $b: message does not name $a"
  grep -q -- "$b" <<<"$out" || fail "$a with $b: message does not name $b"
  [ "$(count_baselines)" -eq 0 ] || fail "$a with $b left a baseline directory behind"
}
expect_conflict --prev-version --no-update-set --prev-version . --no-update-set
expect_conflict --prev-ref --prev-version --prev-ref 1.0.0 --prev-version .
expect_conflict --prev-ref --no-update-set --prev-ref 1.0.0 --no-update-set

# Unknown --prev-ref: exit code 3 naming what was tried.
out="$(cli "$fx" lib build libs/sdk-x --prev-ref 9.9.9 2>&1)"; code=$?
[ "$code" -eq 3 ] || fail "unknown --prev-ref: expected exit 3, got $code: $out"
grep -q "9.9.9" <<<"$out" || fail "unknown --prev-ref: message does not name the value"

# Default build in git: update set against the previous tag, snapshot removed afterwards.
out="$(cli "$fx" lib build libs/sdk-x --json 2>&1)"; code=$?
[ "$code" -eq 0 ] || fail "default build: expected exit 0, got $code: $out"
grep -q '"fromVersion": *"1.0.0"' <<<"$out" || fail "default build: JSON does not show fromVersion 1.0.0: $out"
grep -q '"baseline"' <<<"$out" || fail "default build: JSON has no baseline object"
[ "$(count_baselines)" -eq 0 ] || fail "default build left a baseline directory behind"
[ ! -e "$fx-prev" ] || fail "default build created a sibling -prev folder"

# Outside git: the default exits 3 with the alternatives; --no-update-set still works.
out="$(cli "$nogit" lib build sdk-x 2>&1)"; code=$?
[ "$code" -eq 3 ] || fail "not a git repo: expected exit 3, got $code: $out"
for flag in --no-update-set --prev-ref --prev-version; do
  grep -q -- "$flag" <<<"$out" || fail "not a git repo: message does not list $flag"
done
out="$(cli "$nogit" lib build sdk-x --no-update-set 2>&1)"; code=$?
[ "$code" -eq 0 ] || fail "--no-update-set outside git: expected exit 0, got $code: $out"

# A tag that predates the lib folder is a baseline error (exit 3, clear cause), not a raw git failure.
out="$(cli "$fx" lib build libs/sdk-x --prev-ref 0.0.1 2>&1)"; code=$?
[ "$code" -eq 3 ] || fail "ref before the lib existed: expected exit 3, got $code: $out"
grep -q 'does not contain "libs/sdk-x"' <<<"$out" || fail "ref before the lib existed: message does not name the folder: $out"
grep -q "not a valid object name" <<<"$out" && fail "ref before the lib existed: raw git error leaked: $out"
[ "$(count_baselines)" -eq 0 ] || fail "ref before the lib existed left a baseline directory behind"

# An invalid lib reports its own validation error (exit 1), not the not-git baseline error (exit 3).
rm -f "$nogit/sdk-x/docs/package-overview.md"
out="$(cli "$nogit" lib build sdk-x 2>&1)"; code=$?
[ "$code" -eq 1 ] || fail "invalid lib outside git: expected exit 1, got $code: $out"
grep -qi "package doc" <<<"$out" || fail "invalid lib outside git: message does not name the missing docs: $out"
grep -qi "not inside a git repository" <<<"$out" && fail "invalid lib outside git: baseline error came first"

echo "PASS: cli.lib-build.update-set-baseline"

