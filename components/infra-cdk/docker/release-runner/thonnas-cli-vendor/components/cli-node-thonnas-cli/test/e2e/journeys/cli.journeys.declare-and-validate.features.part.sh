#!/usr/bin/env bash
# e2e spec for journey `cli.journeys.declare-and-validate` (thonnas-journeys.json of this component).
# Run by `thonnas test e2e --only cli.journeys.declare-and-validate` (or directly with bash).
# Scaffolds a temp project, runs the built CLI's `journeys validate --json` on a clean features[] declaration (FEAT-001
# AC-14.4), then injects a default_enabled conflict and expects `feature-default-conflict` naming both journeys (AC-14.3).
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
CLI="$HERE/dist/bin/thonnas.js"
if [ ! -f "$CLI" ]; then
  echo "dist/bin/thonnas.js missing — run 'npm run build' first" >&2
  exit 2
fi

WORK="$HERE/test/e2e/.tmp/declare-and-validate-$$"
rm -rf "$WORK"; mkdir -p "$WORK/.thonnas" "$WORK/components/alpha" "$WORK/components/beta"  # .thonnas/ + components/ make $WORK the project root for findThonnasProjectRoot
trap 'rm -rf "$WORK"' EXIT

write_component() { # name journeys-json
  printf '{"name":"@e2e/%s","version":"1.0.0","thonnas":{"package_type":"component"}}' "$1" > "$WORK/components/$1/thonnas-package.json"
  printf '%s' "$2" > "$WORK/components/$1/thonnas-journeys.json"
}
journey() { # id features-json
  printf '{"journeys":[{"id":"%s","actor":{"type":"person"},"scope":"component","steps":[{"id":"s1","description":"d","feature":"promo_banner"}],"use_case_ids":[],"owned_paths":["src/**"],"status":"draft","features":%s}]}' "$1" "$2"
}

# 1. clean: both journeys list promo_banner (one with the default), same default elsewhere
write_component alpha "$(journey alpha.flow '[{"key":"promo_banner","default_enabled":true},"checkout_redesign"]')"
write_component beta  "$(journey beta.flow  '["promo_banner",{"key":"checkout_redesign","default_enabled":false}]')"
set +e
OUT="$(cd "$WORK" && node "$CLI" journeys validate --json)"
RC=$?
set -e
node -e '
  const rc = Number(process.argv[2]); let d;
  try { d = JSON.parse(process.argv[1]); } catch { console.error("clean run produced no JSON (rc=" + rc + "):", process.argv[1]); process.exit(1); }
  if (rc !== 0 || d.ok !== true || d.findings.length !== 0) { console.error("expected clean result, got rc=" + rc, JSON.stringify(d)); process.exit(1); }
  console.log("clean ok (" + d.journeys_checked + " journeys)");
' "$OUT" "$RC"

# 2. conflict: beta flips checkout_redesign's default while alpha now also sets it
write_component alpha "$(journey alpha.flow '[{"key":"promo_banner","default_enabled":true},{"key":"checkout_redesign","default_enabled":true}]')"
set +e
OUT="$(cd "$WORK" && node "$CLI" journeys validate --json)"
RC=$?
set -e
node -e '
  const d = JSON.parse(process.argv[1]); const rc = Number(process.argv[2]);
  const f = d.findings.filter((x) => x.category === "feature-default-conflict");
  if (rc === 0 || d.ok !== false || f.length !== 1) { console.error("expected one conflict and a nonzero exit, got rc=" + rc, JSON.stringify(d)); process.exit(1); }
  if (!f[0].message.includes("\"alpha.flow\"") || !f[0].message.includes("\"beta.flow\"")) { console.error("conflict must name both journeys:", f[0].message); process.exit(1); }
  console.log("conflict ok: " + f[0].message);
' "$OUT" "$RC"
echo "cli.journeys.declare-and-validate e2e passed"

