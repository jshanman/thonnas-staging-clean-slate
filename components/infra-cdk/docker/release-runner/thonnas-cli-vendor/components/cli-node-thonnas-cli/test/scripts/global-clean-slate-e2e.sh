#!/usr/bin/env bash
# FEAT-017 Phase 5 clean-slate E2E (local, real tools): the whole machine-wide lib lifecycle in a brand-new throwaway home,
# with the built CLI and real rulesync: install -g, lib list -g, ai sync in a project and from outside it, a second ai sync
# (no changes), doctor (clean), a user edit and a deleted output (doctor warns, exit 0), ai sync (restored),
# lib remove -g (cleanup keeps the edited file), doctor again, and the real home directories unchanged.
# POSIX shell only, so it can run on macOS and Linux as well (AC-8.3).
# Usage: bash test/scripts/global-clean-slate-e2e.sh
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

# a brand-new project and a lib (with its dependency) in the mock registry
printf '{"name":"p","version":"1.0.0","thonnas":{"package_type":"project"}}' > "$P/thonnas-package.json"
$BUILD "$REG" >/dev/null

# 1. install -g (a lib with its dependency, and a rules lib) and list
CWD="$O" thonnas install @thonnas/fx-lib -g --use-local-packages --quiet
CWD="$O" thonnas install @thonnas/fx-rules -g --use-local-packages --quiet
CWD="$O" thonnas lib list -g --json | json_has "j.scope==='global'&&j.libs.map(l=>l.key).sort().join()==='fx-dep,fx-lib,fx-rules'" || fail "lib list -g does not show the installed libs"

# 2. sync in the project and from outside it, then again (no changes)
CWD="$P" thonnas --json ai sync | last_json | json_has "j.ok===true&&j.passes.global.status==='ok'&&j.global.files.length>=8" || fail "first sync failed"
[ -f "$H/.claude/commands/fx-plan.md" ] || fail "global command not applied"
CWD="$O" thonnas --json ai sync | last_json | json_has "j.ok===true&&j.projectRoot===null&&j.global.files.every(f=>f.action==='unchanged')" || fail "outside-project sync changed files"
CWD="$P" thonnas --json ai sync | last_json | json_has "j.global.files.every(f=>f.action==='unchanged')&&j.global.backups.length===0&&j.global.cleaned.length===0" || fail "second sync was not a no-op"

# 3. doctor is clean
CWD="$P" thonnas --json doctor | json_has "j.global&&j.global.libs.length>=1&&j.global.outputs.length>=8&&j.global.outputs.every(o=>o.state==='ok')&&j.global.outOfDate.checked===true" || fail "doctor should be clean after a sync"
CWD="$P" thonnas doctor | grep -q "all global outputs match" || fail "doctor text should say all global outputs match"

# 4. a user edit and a deleted output: doctor warns and still exits 0; ai sync restores
printf '\nmy own edit\n' >> "$H/.cursor/agents/fx-agent.md"
rm -f "$H/.claude/commands/fx-plan.md"
CWD="$P" thonnas --json doctor | json_has "j.summary.status==='pass'&&j.global.outputs.some(o=>o.path==='.claude/commands/fx-plan.md'&&o.state==='missing')&&j.global.outputs.some(o=>o.path==='.cursor/agents/fx-agent.md'&&o.state==='edited')" || fail "doctor did not warn about the missing and edited outputs"
set +e
CWD="$P" thonnas doctor >/dev/null 2>&1
CODE=$?
set -e
[ "$CODE" = "0" ] || fail "doctor warnings must exit 0, got $CODE"
CWD="$P" thonnas --json ai sync | last_json | json_has "j.ok===true" || fail "restoring sync failed"
[ -f "$H/.claude/commands/fx-plan.md" ] || fail "missing output was not restored"
CWD="$P" thonnas --json doctor | json_has "j.global.outputs.every(o=>o.state==='ok')&&j.global.backups.length>=1" || fail "doctor should be clean again with a backup of the edited file"

# 5. removing the lib cleans its outputs; the user's later edit would be kept
printf '\nanother edit\n' >> "$H/.claude/commands/fx-plan.md"
CWD="$O" thonnas lib remove fx-rules -g --json | json_has "j.sync.ran===true" || fail "remove -g did not clean up"
[ -f "$H/.claude/commands/fx-plan.md" ] || fail "an edited output must be kept on removal"
[ ! -e "$H/.cursor/agents/fx-agent.md" ] || fail "an unchanged output of the removed lib must be cleaned"
# the kept edited file is yours now (dropped from the manifest); fx-lib and its dependency remain, fx-rules is gone
CWD="$P" thonnas --json doctor | json_has "j.global.libs.map(l=>l.key).sort().join()==='fx-dep,fx-lib'&&!j.global.outputs.some(o=>o.sourceLib==='fx-rules')" || fail "doctor should list only the remaining libs and none of the removed lib's outputs"

AFTER="$(real_snapshot)"
[ "$BEFORE" = "$AFTER" ] || fail "real home directories changed during the E2E"
rm -rf "$T"
echo "OK: global clean-slate e2e"

