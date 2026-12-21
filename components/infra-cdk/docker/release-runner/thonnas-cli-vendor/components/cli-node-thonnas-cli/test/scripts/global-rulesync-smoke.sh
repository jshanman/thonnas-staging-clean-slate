#!/usr/bin/env bash
# FEAT-017 Phase 2 smoke test: the BUILT global rulesync pass against a temp THONNAS_GLOBAL_HOME.
# Installs the fixture lib `fx-rules` with `install -g`, runs the built runner (plan, then real, then check),
# and asserts the written files, the demoted root rule, and that the real home directories thonnas could
# write (~/.thonnas and rules/commands/skills/agents under ~/.claude and ~/.cursor) are unchanged.
# Usage: bash test/scripts/global-rulesync-smoke.sh
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CLI_DIR="$(cd "$HERE/../.." && pwd)"
CLI="node $CLI_DIR/dist/bin/thonnas.js"
BUILD="node $HERE/build-global-lib-fixtures.js"
RUN="node $HERE/run-global-rulesync.js"

H="$(mktemp -d)"
export THONNAS_GLOBAL_HOME="$H"
export THONNAS_SKIP_UPDATE_NOTIFIER=true
REG="$H/.thonnas/packages/mocks/@thonnas"

fail() { echo "FAIL: $*" >&2; exit 1; }
json_has() { node -e "const j=JSON.parse(require('fs').readFileSync(0,'utf8'));process.exit(($1)?0:1)"; }
result_line() { grep '^RESULT:' | sed 's/^RESULT://'; }

# Portable snapshot (node, no GNU find/sha256sum) of only the real-home dirs a global sync could write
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

# 1. install the fixture lib globally with the built CLI
$CLI install @thonnas/fx-rules -g --use-local-packages --quiet
[ -f "$H/.thonnas/libs/fx-rules/.rulesync/rules/overview.md" ] || fail "fx-rules not installed globally"

# 2. plan (dry-run): lists files, writes nothing
PLAN="$($RUN '{"dryRun":true}' | result_line)"
echo "$PLAN" | json_has "j.dryRun===true&&j.plan.length>=10&&j.plan.every(e=>require('path').isAbsolute(e.path))" || fail "plan wrong: $PLAN"
[ ! -e "$H/.claude" ] && [ ! -e "$H/.cursor" ] || fail "dry-run wrote tool files"

# 3. real run for claudecode and cursor
OUT="$($RUN '{}' | result_line)"
for f in \
  ".claude/rules/fx-rules--style.md" ".claude/rules/fx-rules--scoped.md" ".claude/rules/fx-rules--overview.md" \
  ".claude/rules/thonnas-global-lib-registry.md" ".claude/commands/fx-plan.md" ".claude/skills/fx-skill/SKILL.md" \
  ".claude/agents/fx-agent.md" ".cursor/commands/fx-plan.md" ".cursor/skills/fx-skill/SKILL.md" ".cursor/agents/fx-agent.md"; do
  [ -f "$H/$f" ] || fail "missing $f"
  echo "  wrote $f"
done
[ ! -e "$H/.claude/CLAUDE.md" ] || fail "a root CLAUDE.md was written (root rule not demoted)"
[ ! -e "$H/.cursor/rules" ] || fail "Cursor got global rules"
echo "$OUT" | json_has "j.perTarget.claudecode.rules>=3&&!j.perTarget.cursor.rules&&j.warnings.some(w=>w.includes('root: true'))" || fail "result summary wrong: $OUT"

# 4. check mode: no diff right after a run
$RUN '{"check":true}' | result_line | json_has "j.hasDiff===false" || fail "check reports a diff right after a run"

# 5. a hand-written ~/.claude/CLAUDE.md is never replaced
echo "# mine" > "$H/.claude/CLAUDE.md"
$RUN '{}' >/dev/null
[ "$(cat "$H/.claude/CLAUDE.md")" = "# mine" ] || fail "hand-written CLAUDE.md was replaced"

AFTER="$(real_snapshot)"
[ "$BEFORE" = "$AFTER" ] || fail "real home directories changed during the smoke test"
rm -rf "$H"
echo "OK: global-rulesync smoke"

