#!/usr/bin/env bash
# e2e spec for journey `cli.journeys.coverage` (thonnas-journeys.json of this component).
# Run by `thonnas test e2e --only cli.journeys.coverage` (or directly with bash).
# Scaffolds a temp project with one tagged and one untagged function, then drives the built CLI's `journeys coverage`:
# JSON report, threshold pass (exit 0) and breach (exit 10), baseline write + regression, and a tool error (exit 11).
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
CLI="$HERE/dist/bin/thonnas.js"
if [ ! -f "$CLI" ]; then
  echo "dist/bin/thonnas.js missing — run 'npm run build' first" >&2
  exit 2
fi

WORK="$HERE/test/e2e/.tmp/coverage-$$"
rm -rf "$WORK"; mkdir -p "$WORK/.thonnas" "$WORK/components/alpha/src"
trap 'rm -rf "$WORK"' EXIT

printf '{"name":"@e2e/alpha","version":"1.0.0","thonnas":{"package_type":"component"}}' > "$WORK/components/alpha/thonnas-package.json"
printf '{"journeys":[{"id":"alpha.flow","actor":{"type":"person"},"scope":"component","steps":[{"id":"s1","description":"d","use_case_ids":["Alpha"]}],"use_case_ids":["Alpha"],"owned_paths":["src/**"],"status":"draft"}],"use_cases":{"Alpha":{"domain":"demo"}}}' > "$WORK/components/alpha/thonnas-journeys.json"
printf '// @usecase Alpha@1.0.0\nexport function tagged() { return 1; }\nexport function untagged() { return 2; }\n' > "$WORK/components/alpha/src/a.ts"

run() { # args... ; sets RC and OUT
  set +e
  OUT="$(cd "$WORK" && node "$CLI" journeys coverage "$@" 2>/dev/null)"
  RC=$?
  set -e
}

# 1. report: 2 items, 1 use-case-linked (50%), draft journey => journey coverage 0
run --json
node -e '
  const rc = Number(process.argv[2]); const d = JSON.parse(process.argv[1]);
  if (rc !== 0 || d.schema_version !== 1 || d.summary.items !== 2 || d.summary.use_case_pct !== 50 || d.summary.journey_pct !== 0) {
    console.error("unexpected report rc=" + rc, JSON.stringify(d.summary)); process.exit(1);
  }
  console.log("report ok");
' "$OUT" "$RC"

# 2. threshold pass / breach
run --json --threshold-use-case 50
[ "$RC" -eq 0 ] || { echo "expected exit 0 at the measured threshold, got $RC" >&2; exit 1; }
run --json --threshold-use-case 51
[ "$RC" -eq 10 ] || { echo "expected exit 10 on breach, got $RC" >&2; exit 1; }
run --json --threshold-use-case 51 --waive
[ "$RC" -eq 0 ] || { echo "expected exit 0 with --waive, got $RC" >&2; exit 1; }
echo "thresholds ok"

# 3. baseline write, then regression after removing the tag
run --write-baseline
[ "$RC" -eq 0 ] && [ -f "$WORK/project/journeys-coverage.baseline.json" ] || { echo "baseline not written (rc=$RC)" >&2; exit 1; }
run --baseline
[ "$RC" -eq 0 ] || { echo "expected no regression against own baseline, got $RC" >&2; exit 1; }
printf 'export function tagged() { return 1; }\nexport function untagged() { return 2; }\n' > "$WORK/components/alpha/src/a.ts"
run --baseline
[ "$RC" -eq 10 ] || { echo "expected exit 10 on regression, got $RC" >&2; exit 1; }
echo "baseline ok"

# 4. tool error
printf '{ nope' > "$WORK/thonnas-coverage.json"
run --json
[ "$RC" -eq 11 ] || { echo "expected exit 11 on a bad config, got $RC" >&2; exit 1; }
echo "cli.journeys.coverage e2e passed"

