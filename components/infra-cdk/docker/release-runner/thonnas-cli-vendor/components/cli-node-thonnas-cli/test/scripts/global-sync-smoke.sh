#!/usr/bin/env bash
# FEAT-017 Phase 3 smoke test: the BUILT global sync (backup, manifest, cleanup) and `lib remove -g`.
# Installs fx-rules with `install -g`, syncs through the built runner, replaces a user command with a backup,
# re-syncs (no-op), removes the lib with --no-sync (outputs stay) and then with the sync (owned outputs go,
# edited ones stay), and asserts the real home directories thonnas could write are unchanged.
# Usage: bash test/scripts/global-sync-smoke.sh
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CLI_DIR="$(cd "$HERE/../.." && pwd)"
CLI="node $CLI_DIR/dist/bin/thonnas.js"
BUILD="node $HERE/build-global-lib-fixtures.js"
SYNC="node $HERE/run-global-sync.js"

H="$(mktemp -d)"
export THONNAS_GLOBAL_HOME="$H"
export THONNAS_SKIP_UPDATE_NOTIFIER=true
REG="$H/.thonnas/packages/mocks/@thonnas"

fail() { echo "FAIL: $*" >&2; exit 1; }
json_has() { node -e "const j=JSON.parse(require('fs').readFileSync(0,'utf8'));process.exit(($1)?0:1)"; }
result_line() { grep '^RESULT:' | sed 's/^RESULT://'; }

# Portable snapshot of only the real-home dirs a global sync could write (never all of ~/.claude: sessions write it)
real_snapshot() {
  node -e '
    const fs = require("fs"), path = require("path"), crypto = require("crypto"), os = require("os");
    const home = os.homedir();
    const roots = [".thonnas/libs", ".thonnas/backups"].map((p) => path.join(home, p)); // not logs, caches or locks other sessions write
    for (const tool of [".claude", ".cursor"]) for (const d of ["rules", "commands", "skills", "agents"]) roots.push(path.join(home, tool, d));
    const rows = [];
    const walk = (dir) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, e.name);
        let st; try { st = fs.lstatSync(full); } catch { continue; }
        rows.push(full + ":" + st.size + ":" + st.mtimeMs);
        if (e.isDirectory()) walk(full);
      }
    };
    for (const r of roots) if (fs.existsSync(r)) { rows.push("dir:" + r); walk(r); }
    console.log(crypto.createHash("sha256").update(rows.sort().join("|")).digest("hex"));
  '
}

BEFORE="$(real_snapshot)"
$BUILD "$REG" --only fx-rules >/dev/null
$CLI install @thonnas/fx-rules -g --use-local-packages --quiet
[ -d "$H/.thonnas/libs/fx-rules" ] || fail "fx-rules not installed globally"

# A user-authored command and root file already exist where the sync will write
mkdir -p "$H/.claude/commands"
printf 'MY OWN COMMAND' > "$H/.claude/commands/fx-plan.md"
printf '# my own instructions\n' > "$H/.claude/CLAUDE.md"

# 1. first sync: writes, records a manifest, backs up the replaced command
OUT="$($SYNC '{}' | result_line)"
echo "$OUT" | json_has "j.status==='complete'&&j.files.length>=10&&j.backups.length===1&&j.backups[0].path==='.claude/commands/fx-plan.md'" || fail "first sync result wrong: $OUT"
BACKUP="$(echo "$OUT" | node -e "const j=JSON.parse(require('fs').readFileSync(0,'utf8'));console.log(j.backups[0].backup)")"
[ "$(cat "$BACKUP")" = "MY OWN COMMAND" ] || fail "backup does not hold the original bytes"
[ "$(cat "$H/.claude/CLAUDE.md")" = "# my own instructions" ] || fail "hand-written CLAUDE.md changed"
cat "$H/.thonnas/global-sync-manifest.json" | json_has "j.status==='complete'&&j.outputs.length>=10&&j.outputs.every(o=>o.sha256&&o.path.indexOf('/')>0&&o.path.indexOf(':')<0)" || fail "manifest wrong"

# 2. second sync: no changes, no backups
$SYNC '{}' | result_line | json_has "j.files.every(f=>f.action==='unchanged')&&j.backups.length===0" || fail "second sync was not a no-op"
$SYNC '{"check":true}' | result_line | json_has "j.hasDiff===false" || fail "check reports a diff right after a sync"

# 3. the user edits one output
printf 'edited by me' > "$H/.cursor/commands/fx-plan.md"

# 4. remove with --no-sync: outputs stay
$CLI lib remove fx-rules -g --no-sync --json | json_has "j.sync.ran===false&&j.sync.skippedReason==='--no-sync'" || fail "--no-sync did not skip the sync"
[ -f "$H/.claude/rules/fx-rules--style.md" ] || fail "--no-sync removed outputs"
[ ! -d "$H/.thonnas/libs/fx-rules" ] || fail "lib not removed"

# 5. reinstall and remove again with the sync: owned outputs go, the edited one stays
$CLI install @thonnas/fx-rules -g --use-local-packages --quiet
$CLI lib remove fx-rules -g --json | json_has "j.sync.ran===true&&j.sync.status==='complete'&&j.sync.cleaned.length>=8&&j.sync.keptEdited.includes('.cursor/commands/fx-plan.md')" || fail "removal sync result wrong"
[ ! -e "$H/.claude/rules/fx-rules--style.md" ] || fail "owned output not cleaned"
[ ! -e "$H/.claude/skills/fx-skill" ] || fail "emptied skill directory not pruned"
[ "$(cat "$H/.cursor/commands/fx-plan.md")" = "edited by me" ] || fail "user-edited output was deleted"
[ "$(cat "$H/.claude/CLAUDE.md")" = "# my own instructions" ] || fail "hand-written CLAUDE.md changed"

AFTER="$(real_snapshot)"
[ "$BEFORE" = "$AFTER" ] || fail "real home directories changed during the smoke test"
rm -rf "$H"
echo "OK: global-sync smoke"

