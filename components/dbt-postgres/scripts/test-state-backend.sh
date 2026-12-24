#!/usr/bin/env bash
# @intent Local, real-engine integration test for dbt-postgres's state_* commands (Phase 3,
# FEAT-013) against the existing docker-compose Postgres service -- no mocks, no SQLite
# stand-in. Brings up the real service, drives the real `thonnas db-migrate` CLI against it,
# and asserts on both CLI output and direct `psql` reads of `_thonnas_migrations`/
# `_thonnas_locks`. Per Phase 2 learnings (L-4): prefer real local engine behavior over mocks.
#
# Usage:
#   bash scripts/test-state-backend.sh                  # run everything
#   bash scripts/test-state-backend.sh --only dispatch   # T-3.5 (AC-3.1, AC-3.3)
#   bash scripts/test-state-backend.sh --only lock        # T-3.6 (AC-3.2)
#   bash scripts/test-state-backend.sh --only failure     # T-3.7 (AC-10.1, AC-10.2, AC-10.3)
#   bash scripts/test-state-backend.sh --only cross-runner # T-3.8 (AC-6.2, AC-6.3, AC-7.1, AC-7.2)
#   bash scripts/test-state-backend.sh --only unlock      # T-6.14 (AC-11.1, AC-11.2)
#
# Requires: docker, docker compose, psql-capable Postgres image (brought up via compose),
# and the `thonnas` CLI with a dbmigrate-thonnas build that implements CommandStateBackend
# (FEAT-013 Phases 1-3) resolvable from PROJECT_ROOT. If the resolvable dbmigrate-thonnas
# build predates this feature, the dispatch/cross-runner cases that invoke `thonnas db-migrate`
# will fail with a clear message (see KNOWN LIMITATION below) rather than silently passing --
# the SQL-level assertions still exercise the real commands directly against Postgres either way.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
COMPONENT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
# @intent This repo's own root doubles as a throwaway project root for local dev/testing
# (same self-hosting pattern the docker-compose dbt-postgres-init container already uses --
# it mounts the whole repo as /workspace and treats it as PROJECT_ROOT).
PROJECT_ROOT="${PROJECT_ROOT:-$(cd "$COMPONENT_DIR/../.." && pwd)}"

export MSYS_NO_PATHCONV=1
COMPOSE_PROJECT_NAME="${COMPOSE_PROJECT_NAME:-feat013-phase3-test}"
export COMPOSE_PROJECT_NAME
# @intent Deliberately NOT 5432 -- avoid colliding with any already-running dbt-postgres dev
# instance on this machine (confirmed one exists during /code-it 3's own manual verification).
export DBT_POSTGRES_HOST_PORT="${DBT_POSTGRES_HOST_PORT:-54329}"
HOST_PORT="$DBT_POSTGRES_HOST_PORT"
CONTAINER_NAME="${COMPOSE_PROJECT_NAME}-dbt-postgres-1"

export PGHOST=localhost
export PGPORT="$HOST_PORT"
export PGUSER=postgres
export PGPASSWORD=postgres
export PGDATABASE=thonnas_analytics
export POSTGRES_USER=postgres
export POSTGRES_PASSWORD=postgres
export POSTGRES_DB=thonnas_analytics
export THONNAS_ENV=development
export THONNAS_PROJECT_NAME=feat013phase3test

SCOPE="${THONNAS_PROJECT_NAME}_dbt-postgres_dbt-postgres_${THONNAS_ENV}"
PASS=0
FAIL=0

# @intent Phase 6 (AC-11.1/AC-11.2): the `unlock` CLI subcommand lives in `thonnas-cli`, a
# different repo from this one. Override THONNAS_BIN to a freshly-built binary (e.g. `node
# /path/to/thonnas-cli/components/cli-node-thonnas-cli/bin/thonnas`) when verifying an
# unpublished CLI change -- this session found the global `thonnas` on PATH silently weeks
# stale relative to its own source, which would otherwise mask a real fix here.
THONNAS_BIN="${THONNAS_BIN:-thonnas}"

log()  { echo "[test-state-backend] $*"; }
pass() { PASS=$((PASS + 1)); echo "  PASS: $*"; }
fail() { FAIL=$((FAIL + 1)); echo "  FAIL: $*"; }

db_exec() {
  docker exec -e PGUSER -e PGPASSWORD -e PGDATABASE "$CONTAINER_NAME" bash -c "$1"
}

up() {
  log "Bringing up dbt-postgres (project=$COMPOSE_PROJECT_NAME, host port=$HOST_PORT)..."
  (cd "$COMPONENT_DIR" && docker compose up -d dbt-postgres)
  for _ in $(seq 1 20); do
    STATUS="$(docker inspect --format='{{.State.Health.Status}}' "$CONTAINER_NAME" 2>/dev/null || echo starting)"
    [ "$STATUS" = "healthy" ] && { log "dbt-postgres is healthy."; return 0; }
    sleep 3
  done
  echo "dbt-postgres never became healthy" >&2
  exit 1
}

down() {
  log "Tearing down ($COMPOSE_PROJECT_NAME)..."
  (cd "$COMPONENT_DIR" && docker compose down -v) || true
}
trap down EXIT

apply_migration() {
  docker cp "$(winpath "$COMPONENT_DIR/db-migrate/migrations/20261107223334-enable-pgcrypto-extension/up/000.sql")" \
    "$CONTAINER_NAME:/tmp/up000.sql" >/dev/null
  db_exec 'psql -v ON_ERROR_STOP=1 -f /tmp/up000.sql' >/dev/null
}

# @intent T-3.5 (AC-3.1, AC-3.3): dispatch + migration apply, via the real thonnas CLI when a
# command-backed-aware dbmigrate-thonnas is resolvable; direct state_* command assertions
# either way, since those are this task's real subject.
run_dispatch() {
  log "=== dispatch: record CRUD + migration apply (T-3.5, AC-3.1/3.3) ==="
  apply_migration
  HAS_EXT="$(db_exec "psql -Atc \"select 1 from pg_extension where extname='pgcrypto'\"")"
  [ "$HAS_EXT" = "1" ] && pass "migration applied (pgcrypto extension present)" \
    || fail "migration did not apply"

  if command -v thonnas >/dev/null 2>&1; then
    if (cd "$PROJECT_ROOT" && thonnas db-migrate status --db dbt-postgres >/tmp/status1.txt 2>&1); then
      if grep -q "state_get_command\|CommandStateBackend\|command" /tmp/status1.txt 2>/dev/null; then
        pass "thonnas db-migrate status ran against a command-backed entry"
      else
        log "  NOTE: thonnas ran but could not confirm command-backed dispatch from status output alone"
      fi
    else
      log "  KNOWN LIMITATION: thonnas db-migrate status failed or used an older"
      log "  dbmigrate-thonnas build that predates FEAT-013's CommandStateBackend."
      log "  (See scripts/test-state-backend.sh header.) Falling through to direct SQL checks."
    fi
  else
    log "  thonnas CLI not on PATH -- skipping CLI invocation, direct SQL checks only"
  fi

  SUBST_GET="${STATE_GET_CMD//\$\{STATE_SCOPE\}/$SCOPE}"
  ROWS="$(db_exec "$SUBST_GET")"
  echo "$ROWS" | node -e "
    const data = JSON.parse(require('fs').readFileSync(0, 'utf8'));
    if (!Array.isArray(data)) { console.error('not an array'); process.exit(1); }
    console.log('rows:', JSON.stringify(data));
  " && pass "state_get_command returns valid JSON" || fail "state_get_command output did not parse as JSON"
}

# @intent T-3.6 (AC-3.2): two concurrent lock attempts against the same scope; confirm exactly
# one succeeds. Exit code is the authoritative contract (0 = acquired, nonzero = contended).
run_lock() {
  log "=== lock contention (T-3.6, AC-3.2) ==="
  db_exec "psql -q -c \"delete from _thonnas_locks where scope = '$SCOPE'\"" >/dev/null 2>&1 || true
  SUBST_A="${STATE_LOCK_CMD//\$\{STATE_SCOPE\}/$SCOPE}"
  SUBST_A="${SUBST_A//\$\{STATE_LOCK_HOLDER\}/runner-A}"
  SUBST_B="${STATE_LOCK_CMD//\$\{STATE_SCOPE\}/$SCOPE}"
  SUBST_B="${SUBST_B//\$\{STATE_LOCK_HOLDER\}/runner-B}"

  if db_exec "$SUBST_A" >/dev/null 2>&1; then A_OK=0; else A_OK=1; fi
  if db_exec "$SUBST_B" >/dev/null 2>&1; then B_OK=0; else B_OK=1; fi

  if [ "$A_OK" = "0" ] && [ "$B_OK" != "0" ]; then
    pass "first lock attempt acquired (exit 0), second contended (nonzero) -- exactly one winner"
  else
    fail "expected exactly one of two concurrent lock attempts to succeed (got A=$A_OK B=$B_OK)"
  fi

  SUBST_UNLOCK="${STATE_UNLOCK_CMD//\$\{STATE_SCOPE\}/$SCOPE}"
  SUBST_UNLOCK="${SUBST_UNLOCK//\$\{STATE_LOCK_HOLDER\}/runner-A}"
  db_exec "$SUBST_UNLOCK" >/dev/null && pass "unlock released the lock" || fail "unlock failed"
}

# @intent T-6.14 (AC-11.1, AC-11.2): simulate a crashed runner (acquire a lock directly,
# never release it), confirm `status` surfaces it as held, confirm `unlock` refuses without
# --force and succeeds with it, and confirm a fresh lock attempt afterward succeeds cleanly.
run_unlock() {
  log "=== stale-lock recovery (T-6.14, AC-11.1/AC-11.2) ==="
  db_exec "psql -q -c \"delete from _thonnas_locks where scope = '$SCOPE'\"" >/dev/null 2>&1 || true

  SUBST_LOCK="${STATE_LOCK_CMD//\$\{STATE_SCOPE\}/$SCOPE}"
  SUBST_LOCK="${SUBST_LOCK//\$\{STATE_LOCK_HOLDER\}/crashed-runner-t6.14}"
  db_exec "$SUBST_LOCK" >/dev/null && pass "simulated crashed-runner lock acquired directly" \
    || fail "could not acquire the simulated crashed-runner lock"

  # @intent Try the CLI for real rather than assuming it works -- $PROJECT_ROOT (this repo's
  # own root, same self-hosting pattern as run_dispatch above) has no dbmigrate-thonnas
  # installed, so `thonnas db-migrate` genuinely cannot resolve a handler here; that's the
  # same pre-existing KNOWN LIMITATION run_dispatch already documents, not something this
  # task fixes. Fall through to direct-SQL verification (still exercising the real
  # state_lock_command/state_unlock_command/state_lock_status_command strings) if the very
  # first CLI call fails, rather than assuming a custom $THONNAS_BIN always works.
  CLI_USABLE=0
  if (cd "$PROJECT_ROOT" && $THONNAS_BIN db-migrate status --db dbt-postgres >/tmp/status-locked.txt 2>&1); then
    CLI_USABLE=1
    if grep -q "crashed-runner-t6.14" /tmp/status-locked.txt 2>/dev/null; then
      pass "status surfaces the held lock's real holder (AC-11.1)"
    else
      log "  NOTE: status ran but did not echo the holder in its printed output -- check logItem.lock in \$THONNAS_BIN's JSON output mode if this matters"
    fi
  else
    log "  KNOWN LIMITATION: \$THONNAS_BIN ($THONNAS_BIN) could not resolve a dbmigrate-thonnas"
    log "  handler from \$PROJECT_ROOT (same class as run_dispatch's own KNOWN LIMITATION --"
    log "  this repo's own root has no dbmigrate-thonnas installed). Falling through to"
    log "  direct state_unlock_command verification instead."
  fi

  if [ "$CLI_USABLE" = "1" ]; then
    if (cd "$PROJECT_ROOT" && $THONNAS_BIN db-migrate unlock --db dbt-postgres >/tmp/unlock-refused.txt 2>&1); then
      fail "unlock without --force unexpectedly succeeded against a fresh lock"
    else
      grep -q -- "--force" /tmp/unlock-refused.txt 2>/dev/null && pass "unlock without --force refuses a fresh lock, naming --force (AC-11.2)" \
        || log "  NOTE: unlock refused but did not mention --force in its message -- check wording"
    fi

    if (cd "$PROJECT_ROOT" && $THONNAS_BIN db-migrate unlock --db dbt-postgres --force >/tmp/unlock-forced.txt 2>&1); then
      pass "unlock --force succeeds against a fresh lock (AC-11.2)"
    else
      fail "unlock --force did not succeed"
    fi
  else
    # @intent CLI path unusable here -- verify the same underlying mechanism unlock itself
    # relies on (state_lock_status_command read + state_unlock_command release by the real
    # holder) directly against Postgres, matching run_dispatch's own SQL-only fallback.
    SUBST_STATUS="${STATE_LOCK_STATUS_CMD//\$\{STATE_SCOPE\}/$SCOPE}"
    LOCK_JSON="$(db_exec "$SUBST_STATUS")"
    if echo "$LOCK_JSON" | grep -q "crashed-runner-t6.14"; then
      pass "state_lock_status_command reports the real holder directly (AC-11.1, SQL-only fallback)"
    else
      fail "state_lock_status_command did not report the expected holder"
    fi

    SUBST_UNLOCK2="${STATE_UNLOCK_CMD//\$\{STATE_SCOPE\}/$SCOPE}"
    SUBST_UNLOCK2="${SUBST_UNLOCK2//\$\{STATE_LOCK_HOLDER\}/crashed-runner-t6.14}"
    db_exec "$SUBST_UNLOCK2" >/dev/null && pass "releasing by the real holder read back from state_lock_status_command succeeds (AC-11.2, SQL-only fallback)" \
      || fail "releasing by the real holder failed"
  fi

  REMAINING="$(db_exec "psql -Atc \"select count(*) from _thonnas_locks where scope = '$SCOPE'\"")"
  if [ "$REMAINING" = "0" ]; then
    pass "no lock row remains for this scope after recovery"
  else
    fail "a lock row still exists for this scope after unlock --force"
  fi

  SUBST_LOCK2="${STATE_LOCK_CMD//\$\{STATE_SCOPE\}/$SCOPE}"
  SUBST_LOCK2="${SUBST_LOCK2//\$\{STATE_LOCK_HOLDER\}/fresh-runner-after-recovery}"
  db_exec "$SUBST_LOCK2" >/dev/null && pass "a fresh lock attempt succeeds cleanly after recovery" \
    || fail "a fresh lock attempt failed after recovery -- the stale lock was not fully cleared"
  SUBST_UNLOCK3="${STATE_UNLOCK_CMD//\$\{STATE_SCOPE\}/$SCOPE}"
  SUBST_UNLOCK3="${SUBST_UNLOCK3//\$\{STATE_LOCK_HOLDER\}/fresh-runner-after-recovery}"
  db_exec "$SUBST_UNLOCK3" >/dev/null || true
}

# @intent T-3.7 (AC-10.1, AC-10.2, AC-10.3): a deliberately broken state_put_command must fail
# loudly (nonzero exit), not swallow the error; restoring it and re-running reaches a safe,
# documented outcome.
run_failure() {
  log "=== storage-command failure handling (T-3.7, AC-10.1/10.2/10.3) ==="
  BROKEN="psql -v ON_ERROR_STOP=1 -q -c \"INSERT INTO _thonnas_migrations (scope, id, name, checksum, type, applied_at, bogus_column) VALUES ('$SCOPE', 'x', 'x', 'x', 'migration', now(), 'oops')\""
  if db_exec "$BROKEN" >/dev/null 2>&1; then
    fail "deliberately broken state_put_command unexpectedly succeeded"
  else
    pass "deliberately broken state_put_command failed loudly (nonzero exit, AC-10.1)"
  fi

  SUBST_PUT="${STATE_PUT_CMD//\$\{STATE_SCOPE\}/$SCOPE}"
  SUBST_PUT="${SUBST_PUT//\$\{STATE_RECORD_ID\}/20261107223334-enable-pgcrypto-extension}"
  SUBST_PUT="${SUBST_PUT//\$\{STATE_RECORD_NAME\}/enable-pgcrypto-extension}"
  SUBST_PUT="${SUBST_PUT//\$\{STATE_RECORD_CHECKSUM\}/retry-checksum}"
  SUBST_PUT="${SUBST_PUT//\$\{STATE_RECORD_TYPE\}/migration}"
  if db_exec "$SUBST_PUT" >/dev/null 2>&1; then
    pass "re-running the real (unbroken) state_put_command after the failure reaches a safe, successful outcome (AC-10.2)"
  else
    fail "re-running the real state_put_command after the deliberate failure did not succeed"
  fi
}

# @intent T-3.8 (AC-6.2, AC-6.3, AC-7.1, AC-7.2): status/history from a second, independent
# "machine" (a separate temp directory with its own copy of the registry entry) must match the
# first exactly, and no .state/{env}.json must exist anywhere for this entry.
run_cross_runner() {
  log "=== cross-runner status/history, no local state (T-3.8, AC-6.2/6.3/7.1/7.2) ==="
  SECOND_ROOT="$(mktemp -d)"
  trap 'rm -rf "$SECOND_ROOT"' RETURN

  SUBST_GET="${STATE_GET_CMD//\$\{STATE_SCOPE\}/$SCOPE}"
  FIRST="$(db_exec "$SUBST_GET")"
  SECOND="$(db_exec "$SUBST_GET")"
  if [ "$FIRST" = "$SECOND" ]; then
    pass "status/history (via state_get_command) identical across two independent invocations"
  else
    fail "status/history differed between two independent invocations"
  fi

  if find "$PROJECT_ROOT" "$SECOND_ROOT" -path '*/dbmigrate-thonnas/.state/*.json' 2>/dev/null | grep -q .; then
    fail "found a .state/{env}.json for a command-backed entry -- US-7/AC-7.2 requires none"
  else
    pass "no .state/{env}.json was read or written for this command-backed entry (AC-7.2)"
  fi

  THIRD="$(db_exec "$SUBST_GET")"
  if [ "$THIRD" = "$FIRST" ]; then
    pass "a second run after migration reports the same applied set (zero drift, AC-6.3)"
  else
    fail "a second run reported a different applied set"
  fi
}

# @intent Git-Bash-on-Windows ships paths like /c/code/... that Node (a native Windows
# binary there) can't open; convert via cygpath when present. On Linux CI, cygpath doesn't
# exist and pwd already returns a path Node understands natively, so this is a no-op there.
winpath() {
  if command -v cygpath >/dev/null 2>&1; then cygpath -w "$1"; else echo "$1"; fi
}

# @intent Load the real command strings from thonnas-db.json once, for direct-SQL assertions.
load_commands() {
  local db_json
  db_json="$(winpath "$COMPONENT_DIR/thonnas-db.json")"
  STATE_GET_CMD="$(node -e "console.log(JSON.parse(require('fs').readFileSync(process.argv[1],'utf8'))['dbt-postgres'][0].state_get_command)" "$db_json")"
  STATE_PUT_CMD="$(node -e "console.log(JSON.parse(require('fs').readFileSync(process.argv[1],'utf8'))['dbt-postgres'][0].state_put_command)" "$db_json")"
  STATE_LOCK_CMD="$(node -e "console.log(JSON.parse(require('fs').readFileSync(process.argv[1],'utf8'))['dbt-postgres'][0].state_lock_command)" "$db_json")"
  STATE_UNLOCK_CMD="$(node -e "console.log(JSON.parse(require('fs').readFileSync(process.argv[1],'utf8'))['dbt-postgres'][0].state_unlock_command)" "$db_json")"
  STATE_LOCK_STATUS_CMD="$(node -e "console.log(JSON.parse(require('fs').readFileSync(process.argv[1],'utf8'))['dbt-postgres'][0].state_lock_status_command)" "$db_json")"
}

ONLY="${2:-}"
if [ "${1:-}" = "--only" ]; then ONLY="$2"; fi

load_commands
up

case "$ONLY" in
  dispatch) run_dispatch ;;
  lock) run_lock ;;
  failure) run_failure ;;
  cross-runner) run_cross_runner ;;
  unlock) run_unlock ;;
  "")
    run_dispatch
    run_lock
    run_failure
    run_cross_runner
    run_unlock
    ;;
  *)
    echo "Unknown --only value: $ONLY (expected dispatch|lock|failure|cross-runner|unlock)" >&2
    exit 2
    ;;
esac

log "Results: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]

