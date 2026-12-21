#!/usr/bin/env bash
# Journey: cli.global-lib.install-list-remove (FEAT-017 phase 1)
# Runs the BUILT CLI against a throwaway THONNAS_GLOBAL_HOME: install -g (lib + sibling dependency),
# lib list -g, ai sync (project + global pass), doctor (Global section), re-install (update), lib remove -g (orphan pruned), second remove fails, and the real
# ~/.thonnas is unchanged. Unit and integration coverage lives in Jest (src/commands/lib/__tests__,
# src/lib/__tests__/lib-remover.test.ts, test/integration/global-lib-install.test.ts).
set -u
COMPONENT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
cd "$COMPONENT_DIR" || exit 1
fail() { echo "FAIL: $*" >&2; exit 1; }

[ -f dist/bin/thonnas.js ] || npm run build >/dev/null 2>&1 || fail "build failed"
bash test/scripts/global-lib-smoke.sh reject || fail "libs-only rejection"
bash test/scripts/global-lib-smoke.sh roundtrip || fail "install/list/remove round trip"
bash test/scripts/global-rulesync-smoke.sh || fail "global rulesync pass"
bash test/scripts/global-sync-smoke.sh || fail "global sync and lib remove cleanup"
bash test/scripts/ai-sync-global-smoke.sh || fail "ai sync project plus global pass"
bash test/scripts/global-clean-slate-e2e.sh || fail "clean-slate lifecycle with doctor"
echo "cli.global-lib.install-list-remove: passed"

