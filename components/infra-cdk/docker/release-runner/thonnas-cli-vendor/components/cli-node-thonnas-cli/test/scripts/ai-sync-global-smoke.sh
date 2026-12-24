#!/usr/bin/env bash
# FEAT-017 Phase 4 smoke test: `thonnas ai sync` runs the project pass and the machine-wide pass (built CLI).
# Installs fx-rules with `install -g`, syncs inside a project (skipping a lib the project also has), syncs again
# (no changes), syncs from outside any project, runs --no-global, removes the lib with `lib remove -g`, and asserts
# the real home directories thonnas could write are unchanged.
# Usage: bash test/scripts/ai-sync-global-smoke.sh
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CLI_DIR="$(cd "$HERE/../.." && pwd)"
CLI_BIN="$CLI_DIR/dist/bin/thonnas.js"
BUILD="node $HERE/build-global-lib-fixtures.js"

T="$(mktemp -d)"
H="$T/home"
P="$T/project"
O="$T/outside"
mkdir -p "$H" "$P" "$O"
export THONNAS_GLOBAL_HOME="$H"
export THONNAS_SKIP_UPDATE_NOTIFIER=true
REG="$H/.thonnas/packages/mocks/@thonnas"

fail() { echo "FAIL: $*" >&2; exit 1; }
json_has() { node -e "const j=JSON.parse(require('fs').readFileSync(0,'utf8'));process.exit(($1)?0:1)"; }
last_json() { grep '^{' | tail -n 1; }
thonnas() { (cd "$CWD" && node "$CLI_BIN" "$@"); }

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

# a project with its own copy of "dup" and a project command
printf '{"name":"p","version":"1.0.0","thonnas":{"package_type":"project"}}' > "$P/thonnas-package.json"
mkdir -p "$P/.rulesync/commands" "$P/.thonnas/libs/dup/.rulesync/commands"
printf -- '---\ndescription: Project command\n---\n\nproject\n' > "$P/.rulesync/commands/project-cmd.md"
printf '{"name":"@thonnas/dup","version":"1.0.0","thonnas":{"package_type":"lib","key":"dup"}}' > "$P/.thonnas/libs/dup/thonnas-package.json"
printf -- '---\ndescription: Dup project\n---\n\nproject copy\n' > "$P/.thonnas/libs/dup/.rulesync/commands/dup-cmd.md"

# machine-wide libs: fx-rules via install -g, and a global copy of "dup"
$BUILD "$REG" --only fx-rules >/dev/null
CWD="$O" thonnas install @thonnas/fx-rules -g --use-local-packages --quiet
mkdir -p "$H/.thonnas/libs/dup/.rulesync/commands"
printf '{"name":"@thonnas/dup","version":"1.0.0","thonnas":{"package_type":"lib","key":"dup"}}' > "$H/.thonnas/libs/dup/thonnas-package.json"
printf -- '---\ndescription: Dup global\n---\n\nglobal copy\n' > "$H/.thonnas/libs/dup/.rulesync/commands/dup-global.md"

# 1. inside the project: both passes; the shared key is skipped; the home notice is printed once
OUT="$(CWD="$P" thonnas --json ai sync | last_json)"
echo "$OUT" | json_has "j.ok===true&&j.passes.project.status==='ok'&&j.passes.global.status==='ok'&&j.global.files.length>=10&&j.global.excludedLibs.length===1&&j.global.excludedLibs[0].key==='dup'" || fail "first sync result wrong: $OUT"
[ -f "$H/.claude/commands/fx-plan.md" ] || fail "machine-wide command not applied"
[ ! -e "$H/.claude/commands/dup-global.md" ] || fail "project copy did not win"
[ -f "$P/.cursor/commands/dup-cmd.md" ] || fail "project output missing"
rm -rf "$H/.claude" "$H/.cursor" "$H/.thonnas/global-sync-manifest.json"
TEXT="$(CWD="$P" thonnas ai sync)"
echo "$TEXT" | grep -q "Skipped machine-wide lib \"dup\"" || fail "missing skipped-lib notice"
[ "$(echo "$TEXT" | grep -c "Also applied machine-wide libs")" = "1" ] || fail "home notice must print exactly once"

# 2. second sync changes nothing
CWD="$P" thonnas --json ai sync | last_json | json_has "j.global.files.every(f=>f.action==='unchanged')&&j.global.backups.length===0&&j.global.cleaned.length===0" || fail "second sync was not a no-op"

# 3. outside any project: only the global pass; no project files appear
CWD="$O" thonnas --json ai sync | last_json | json_has "j.ok===true&&j.projectRoot===null&&j.passes.project.status==='skipped'&&j.passes.global.status==='ok'" || fail "outside-project sync wrong"
[ ! -e "$O/AGENTS.md" ] || fail "a project pass ran outside a project"
[ -f "$H/.claude/commands/dup-global.md" ] || fail "global copy not applied outside the project"

# 4. flags
CWD="$P" thonnas --json ai sync --no-global | last_json | json_has "j.passes.global.reason==='--no-global'" || fail "--no-global did not skip"
set +e
CWD="$P" thonnas ai sync --no-global --global-only >/dev/null 2>&1
CODE=$?
set -e
[ "$CODE" = "2" ] || fail "flag conflict must exit 2, got $CODE"

# 5. removing the lib cleans its outputs (lib remove -g runs the cleanup-only sync)
CWD="$O" thonnas lib remove fx-rules -g --json | json_has "j.sync.ran===true&&j.sync.cleaned.length>=8" || fail "removal cleanup wrong"
[ ! -e "$H/.claude/commands/fx-plan.md" ] || fail "removed lib output still present"
[ -f "$H/.claude/commands/dup-global.md" ] || fail "other libs' outputs must stay"

AFTER="$(real_snapshot)"
[ "$BEFORE" = "$AFTER" ] || fail "real home directories changed during the smoke test"
rm -rf "$T"
echo "OK: ai-sync-global smoke"

