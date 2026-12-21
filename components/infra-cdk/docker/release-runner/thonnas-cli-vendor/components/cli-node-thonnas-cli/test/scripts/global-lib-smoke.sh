#!/usr/bin/env bash
# FEAT-017 Phase 1 smoke test for `install -g`, `lib list -g`, `lib remove -g` with the BUILT CLI.
# Usage: bash test/scripts/global-lib-smoke.sh [roundtrip|reject]
# Always runs against a temp THONNAS_GLOBAL_HOME; asserts the real ~/.thonnas is unchanged.
set -euo pipefail

MODE="${1:-roundtrip}"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CLI_DIR="$(cd "$HERE/../.." && pwd)"
CLI="node $CLI_DIR/dist/bin/thonnas.js"
BUILD="node $HERE/build-global-lib-fixtures.js"

H="$(mktemp -d)"
export THONNAS_GLOBAL_HOME="$H"
export THONNAS_SKIP_UPDATE_NOTIFIER=true
REG="$H/.thonnas/packages/mocks/@thonnas"
LIBS="$H/.thonnas/libs"

# Portable (no GNU find -printf / sha256sum): hash path, size and mtime of every entry with node
real_snapshot() {
  node -e '
    const fs = require("fs"), path = require("path"), crypto = require("crypto");
    const real = path.join(process.env.HOME || process.env.USERPROFILE, ".thonnas", "libs"); // not logs, caches or locks other sessions write
    if (!fs.existsSync(real)) { console.log("absent"); process.exit(0); }
    const rows = [];
    (function walk(dir) {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, e.name);
        let st; try { st = fs.lstatSync(full); } catch { continue; }
        rows.push(full + ":" + st.size + ":" + st.mtimeMs);
        if (e.isDirectory()) walk(full);
      }
    })(real);
    console.log(crypto.createHash("sha256").update(rows.sort().join("\n")).digest("hex"));
  '
}

fail() { echo "FAIL: $*" >&2; exit 1; }
json_has() { node -e "const j=JSON.parse(require('fs').readFileSync(0,'utf8'));process.exit(($1)?0:1)"; }

BEFORE="$(real_snapshot)"
$BUILD "$REG" >/dev/null

case "$MODE" in
  reject)
    set +e
    OUT="$($CLI install @thonnas/fx-comp -g --use-local-packages 2>&1)"
    CODE=$?
    set -e
    [ "$CODE" -ne 0 ] || fail "installing a component with -g must exit non-zero"
    echo "$OUT" | grep -q "Only libs can be installed globally" || fail "missing libs-only message: $OUT"
    [ ! -e "$LIBS" ] || [ -z "$(ls -A "$LIBS")" ] || fail "nothing may be installed under $LIBS"
    ;;

  roundtrip)
    # 1. install -g: lib plus sibling dependency (AC-1.1, AC-1.2), JSON output (AC-1.5)
    $CLI install @thonnas/fx-lib -g --use-local-packages --json | json_has "j.ok===true&&j.scope==='global'&&j.count===2" \
      || fail "install -g --json did not report 2 installed libs"
    [ -f "$LIBS/fx-lib/thonnas-package.json" ] || fail "fx-lib not installed"
    [ -f "$LIBS/fx-dep/thonnas-package.json" ] || fail "sibling fx-dep not installed"

    # 2. no project files in the global root (AC-1.3)
    [ "$(ls -A "$H")" = ".thonnas" ] || fail "unexpected entries in global root: $(ls -A "$H")"
    [ -f "$H/.thonnas/installed-packages.json" ] || fail "global manifest missing"
    [ ! -e "$H/.thonnas/.lock" ] || fail "lock file left behind"

    # 3. lib list -g (AC-2.1)
    $CLI lib list -g --json | json_has "j.scope==='global'&&j.libs.map(l=>l.key).sort().join()==='fx-dep,fx-lib'" \
      || fail "lib list -g did not list both libs"

    # 4. discover cache cleared after install (AC-1.6)
    [ ! -e "$H/.thonnas/cache/discover" ] || fail "discover cache not cleared"

    # 5. re-install a newer version replaces files (AC-2.2)
    $BUILD "$REG" --version 2.0.0 --only fx-lib >/dev/null
    $CLI install @thonnas/fx-lib -g --use-local-packages --quiet
    [ -f "$LIBS/fx-lib/UPDATED.md" ] || fail "re-install did not replace fx-lib files"
    $CLI lib list -g --json | json_has "j.libs.find(l=>l.key==='fx-lib').version==='2.0.0'" || fail "fx-lib not at 2.0.0"

    # 6. dry-run remove changes nothing
    $CLI lib remove fx-lib -g --dry-run --json | json_has "j.dryRun===true&&j.removed.length===2" || fail "dry-run remove plan wrong"
    [ -d "$LIBS/fx-lib" ] || fail "dry-run removed files"

    # 7. remove prunes the orphaned dependency (AC-2.3)
    $CLI lib remove fx-lib -g --quiet
    [ ! -d "$LIBS/fx-lib" ] || fail "fx-lib still present"
    [ ! -d "$LIBS/fx-dep" ] || fail "orphan fx-dep not pruned"

    # 8. removing again fails naming the key and searched path (AC-2.5)
    set +e
    OUT="$($CLI lib remove fx-lib -g 2>&1)"
    CODE=$?
    set -e
    [ "$CODE" -ne 0 ] || fail "second remove must exit non-zero"
    echo "$OUT" | grep -q 'Lib "fx-lib" is not installed globally' || fail "missing not-installed message: $OUT"
    echo "$OUT" | grep -q "libs" || fail "message must name the searched path: $OUT"
    ;;

  *)
    echo "usage: $0 [roundtrip|reject]" >&2
    exit 2
    ;;
esac

AFTER="$(real_snapshot)"
[ "$BEFORE" = "$AFTER" ] || fail "real ~/.thonnas changed during the smoke test"
rm -rf "$H"
echo "OK: global-lib smoke ($MODE)"

