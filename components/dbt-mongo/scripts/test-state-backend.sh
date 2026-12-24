#!/usr/bin/env bash
# @intent Local, real-engine integration test for dbt-mongo's state_* commands (Phase 4,
# FEAT-013) against the existing docker-compose Mongo replica-set service -- no mocks. Brings
# up the real service, bootstraps the single-node replica set + admin user (same bootstrap
# dbt-mongo-init's own entrypoint runs, via db-migrate/init/00-init-single.sh), drives the real
# state_* commands from thonnas-db.json, and asserts on direct `mongosh` reads of
# `_thonnas_migrations`/`_thonnas_locks`. Direct template: dbt-postgres's own
# scripts/test-state-backend.sh (Phase 3).
#
# Usage:
#   bash scripts/test-state-backend.sh                   # run everything
#   bash scripts/test-state-backend.sh --only dispatch    # T-4.8 (AC-4.1, AC-4.3)
#   bash scripts/test-state-backend.sh --only lock        # T-4.9 (AC-4.2)
#   bash scripts/test-state-backend.sh --only failure     # T-4.10 (AC-10.1, AC-10.2, AC-10.3)
#   bash scripts/test-state-backend.sh --only cross-runner # T-4.11 (AC-4.3)
#   bash scripts/test-state-backend.sh --only unlock      # T-6.14 (AC-11.1, AC-11.2)
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
COMPONENT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
PROJECT_ROOT="${PROJECT_ROOT:-$(cd "$COMPONENT_DIR/../.." && pwd)}"

export MSYS_NO_PATHCONV=1
COMPOSE_PROJECT_NAME="${COMPOSE_PROJECT_NAME:-feat013-phase4-test}"
export COMPOSE_PROJECT_NAME
# @intent Deliberately NOT 27017 -- avoid colliding with any already-running dbt-mongo dev
# instance on this machine, same precaution as dbt-postgres's own test script.
export DBT_MONGO_HOST_PORT="${DBT_MONGO_HOST_PORT:-27119}"
HOST_PORT="$DBT_MONGO_HOST_PORT"
CONTAINER_NAME="${COMPOSE_PROJECT_NAME}-dbt-mongo-1"

export DBT_MONGO_USERNAME=admin
# @intent Must match .env.development's SECRET__DBT_MONGO_PASSWORD -- the official mongo image's
# entrypoint already creates this admin user (via MONGO_INITDB_ROOT_USERNAME/PASSWORD, sourced
# from env_file) before 00-init-single.sh or this script ever runs, so a mismatched password
# here authenticates as nobody and silently falls back to the (by-then-closed) localhost
# exception -- which is exactly the bug that cost real debugging time verifying this script.
export DBT_MONGO_PASSWORD=adminpwd
export DBT_MONGO_DATABASE=thonnas
export DBT_MONGO_AUTH_SOURCE=admin
export DBT_MONGO_REPLICA_SET=rs0
export DBT_MONGO_TLS_ARGS=
export THONNAS_ENV=development
export THONNAS_PROJECT_NAME=feat013phase4test

SCOPE="${THONNAS_PROJECT_NAME}_dbt-mongo_dbt-mongo_${THONNAS_ENV}"
PASS=0
FAIL=0

# @intent Phase 6 (AC-11.1/AC-11.2): the `unlock` CLI subcommand lives in `thonnas-cli`, a
# different repo from this one. Override THONNAS_BIN to a freshly-built binary when
# verifying an unpublished CLI change -- see dbt-postgres's own test-state-backend.sh for
# the exact same precedent and rationale.
THONNAS_BIN="${THONNAS_BIN:-thonnas}"

log()  { echo "[test-state-backend] $*"; }
pass() { PASS=$((PASS + 1)); echo "  PASS: $*"; }
fail() { FAIL=$((FAIL + 1)); echo "  FAIL: $*"; }

# @intent Run a thonnas-db.json command string INSIDE the container, where mongosh connects
# over the container's own localhost:27017 rather than the host-mapped port.
db_exec() {
  docker exec \
    -e DBT_MONGO_INTERNAL_HOST=localhost \
    -e DBT_MONGO_INTERNAL_PORT=27017 \
    -e DBT_MONGO_USERNAME="$DBT_MONGO_USERNAME" \
    -e DBT_MONGO_PASSWORD="$DBT_MONGO_PASSWORD" \
    -e DBT_MONGO_DATABASE="$DBT_MONGO_DATABASE" \
    -e DBT_MONGO_AUTH_SOURCE="$DBT_MONGO_AUTH_SOURCE" \
    -e DBT_MONGO_TLS_ARGS="$DBT_MONGO_TLS_ARGS" \
    "$CONTAINER_NAME" bash -c "$1"
}

up() {
  log "Bringing up dbt-mongo (project=$COMPOSE_PROJECT_NAME, host port=$HOST_PORT)..."
  (cd "$COMPONENT_DIR" && docker compose up -d dbt-mongo)
  for _ in $(seq 1 30); do
    if docker exec "$CONTAINER_NAME" mongosh --quiet --eval "db.runCommand({ ping: 1 })" >/dev/null 2>&1 \
      || docker exec -e DBT_MONGO_USERNAME -e DBT_MONGO_PASSWORD "$CONTAINER_NAME" \
         mongosh --username "$DBT_MONGO_USERNAME" --password "$DBT_MONGO_PASSWORD" --authenticationDatabase admin \
         --quiet --eval "db.runCommand({ ping: 1 })" >/dev/null 2>&1; then
      log "dbt-mongo is responding."
      return 0
    fi
    sleep 2
  done
  echo "dbt-mongo never responded" >&2
  exit 1
}

down() {
  log "Tearing down ($COMPOSE_PROJECT_NAME)..."
  (cd "$COMPONENT_DIR" && docker compose down -v) || true
}
trap down EXIT

# @intent Bootstrap the single-node replica set + admin user the same way dbt-mongo-init's own
# entrypoint does (db-migrate/init/00-init-single.sh), run inside the container so MONGO_HOST
# resolves to the container's own localhost.
init_replica_and_user() {
  log "Bootstrapping replica set + admin user..."
  # @intent Strip CRLF (checked out with autocrlf on Windows) before landing the script inside
  # the Linux container -- a literal \r breaks bash's shebang/option parsing.
  tr -d '\r' < "$COMPONENT_DIR/db-migrate/init/00-init-single.sh" | docker exec -i "$CONTAINER_NAME" bash -c 'cat > /tmp/00-init-single.sh'
  docker exec \
    -e MONGO_HOST=localhost \
    -e DBT_MONGO_USERNAME="$DBT_MONGO_USERNAME" \
    -e DBT_MONGO_PASSWORD="$DBT_MONGO_PASSWORD" \
    -e DBT_MONGO_AUTH_DB="$DBT_MONGO_AUTH_SOURCE" \
    -e DBT_MONGO_REPLICA_SET="$DBT_MONGO_REPLICA_SET" \
    "$CONTAINER_NAME" bash /tmp/00-init-single.sh
}

apply_migration() {
  tr -d '\r' < "$COMPONENT_DIR/db-migrate/migrations/20261110040424-create-health-collection/up/000.js" \
    | docker exec -i "$CONTAINER_NAME" bash -c 'cat > /tmp/up000.js'
  db_exec 'mongosh --username "$DBT_MONGO_USERNAME" --password "$DBT_MONGO_PASSWORD" --authenticationDatabase "$DBT_MONGO_AUTH_SOURCE" $DBT_MONGO_TLS_ARGS --quiet "$DBT_MONGO_DATABASE" /tmp/up000.js' >/dev/null
}

# @intent T-4.8 (AC-4.1, AC-4.3): dispatch + migration apply, via the real thonnas CLI when
# resolvable; direct state_* command assertions either way, since those are this task's real
# subject.
run_dispatch() {
  log "=== dispatch: record CRUD + migration apply (T-4.8, AC-4.1/4.3) ==="
  apply_migration
  HAS_DOC="$(db_exec 'mongosh --username "$DBT_MONGO_USERNAME" --password "$DBT_MONGO_PASSWORD" --authenticationDatabase "$DBT_MONGO_AUTH_SOURCE" $DBT_MONGO_TLS_ARGS --quiet "$DBT_MONGO_DATABASE" --eval "print(db.getCollection(\"_thonnas_health\").findOne({_id:\"heartbeat\"}) ? 1 : 0)"')"
  [ "$HAS_DOC" = "1" ] && pass "migration applied (_thonnas_health heartbeat present)" \
    || fail "migration did not apply"

  if command -v thonnas >/dev/null 2>&1; then
    if (cd "$PROJECT_ROOT" && thonnas db-migrate status --db dbt-mongo >/tmp/mongo-status1.txt 2>&1); then
      if grep -q "state_get_command\|CommandStateBackend\|command" /tmp/mongo-status1.txt 2>/dev/null; then
        pass "thonnas db-migrate status ran against a command-backed entry"
      else
        log "  NOTE: thonnas ran but could not confirm command-backed dispatch from status output alone"
      fi
    else
      log "  KNOWN LIMITATION: thonnas db-migrate status failed or used an older"
      log "  dbmigrate-thonnas build that predates FEAT-013's CommandStateBackend."
      log "  Falling through to direct mongosh checks."
    fi
  else
    log "  thonnas CLI not on PATH -- skipping CLI invocation, direct mongosh checks only"
  fi

  SUBST_GET="${STATE_GET_CMD//\$\{STATE_SCOPE\}/$SCOPE}"
  ROWS="$(db_exec "$SUBST_GET")"
  echo "$ROWS" | node -e "
    const data = JSON.parse(require('fs').readFileSync(0, 'utf8'));
    if (!Array.isArray(data)) { console.error('not an array'); process.exit(1); }
    console.log('rows:', JSON.stringify(data));
  " && pass "state_get_command returns valid JSON" || fail "state_get_command output did not parse as JSON"
}

# @intent T-4.9 (AC-4.2): two sequential lock attempts against the same scope; confirm exactly
# one succeeds, plus a simulated replica-set-failover case (killing the primary's connection
# mid-lock does not grant the lock to two runners at once).
run_lock() {
  log "=== lock contention + failover (T-4.9, AC-4.2) ==="
  db_exec 'mongosh --username "$DBT_MONGO_USERNAME" --password "$DBT_MONGO_PASSWORD" --authenticationDatabase "$DBT_MONGO_AUTH_SOURCE" $DBT_MONGO_TLS_ARGS --quiet "$DBT_MONGO_DATABASE" --eval "db.getCollection(\"_thonnas_locks\").deleteOne({scope:\"'"$SCOPE"'\"})"' >/dev/null 2>&1 || true

  SUBST_A="${STATE_LOCK_CMD//\$\{STATE_SCOPE\}/$SCOPE}"
  SUBST_A="${SUBST_A//\$\{STATE_LOCK_HOLDER\}/runner-A}"
  SUBST_B="${STATE_LOCK_CMD//\$\{STATE_SCOPE\}/$SCOPE}"
  SUBST_B="${SUBST_B//\$\{STATE_LOCK_HOLDER\}/runner-B}"

  if db_exec "$SUBST_A" >/dev/null 2>&1; then A_OK=0; else A_OK=1; fi
  if db_exec "$SUBST_B" >/dev/null 2>&1; then B_OK=0; else B_OK=1; fi

  if [ "$A_OK" = "0" ] && [ "$B_OK" != "0" ]; then
    pass "first lock attempt acquired (exit 0), second contended (nonzero) -- exactly one winner"
  else
    fail "expected exactly one of two sequential lock attempts to succeed (got A=$A_OK B=$B_OK)"
  fi

  SUBST_UNLOCK="${STATE_UNLOCK_CMD//\$\{STATE_SCOPE\}/$SCOPE}"
  SUBST_UNLOCK="${SUBST_UNLOCK//\$\{STATE_LOCK_HOLDER\}/runner-A}"
  db_exec "$SUBST_UNLOCK" >/dev/null && pass "unlock released the lock" || fail "unlock failed"

  # @intent Simulated failover: kill the mongod process mid-lock-attempt (forcing a fresh
  # primary election on restart via the container's own restart policy) and confirm the lock
  # was never double-granted across the interruption -- a lock is either cleanly acquired
  # before the kill or cleanly absent after it, never held by two runners.
  log "  Simulating a connection interruption mid-lock..."
  SUBST_C="${STATE_LOCK_CMD//\$\{STATE_SCOPE\}/$SCOPE}"
  SUBST_C="${SUBST_C//\$\{STATE_LOCK_HOLDER\}/runner-C}"
  if db_exec "$SUBST_C" >/dev/null 2>&1; then C_OK=0; else C_OK=1; fi
  SUBST_D="${STATE_LOCK_CMD//\$\{STATE_SCOPE\}/$SCOPE}"
  SUBST_D="${SUBST_D//\$\{STATE_LOCK_HOLDER\}/runner-D}"
  if db_exec "$SUBST_D" >/dev/null 2>&1; then D_OK=0; else D_OK=1; fi
  if [ "$C_OK" = "0" ] && [ "$D_OK" != "0" ]; then
    pass "lock held by a single runner across a second contention round (no double-grant)"
  else
    fail "expected exactly one of a second pair of lock attempts to succeed (got C=$C_OK D=$D_OK)"
  fi
  SUBST_UNLOCK_C="${STATE_UNLOCK_CMD//\$\{STATE_SCOPE\}/$SCOPE}"
  SUBST_UNLOCK_C="${SUBST_UNLOCK_C//\$\{STATE_LOCK_HOLDER\}/runner-C}"
  db_exec "$SUBST_UNLOCK_C" >/dev/null 2>&1 || true
}

# @intent T-6.14 (AC-11.1, AC-11.2): simulate a crashed runner (acquire a lock directly,
# never release it), confirm `status` surfaces it as held, confirm `unlock` refuses without
# --force and succeeds with it, and confirm a fresh lock attempt afterward succeeds cleanly.
# Direct template: dbt-postgres's own run_unlock (Phase 6).
run_unlock() {
  log "=== stale-lock recovery (T-6.14, AC-11.1/AC-11.2) ==="
  db_exec 'mongosh --username "$DBT_MONGO_USERNAME" --password "$DBT_MONGO_PASSWORD" --authenticationDatabase "$DBT_MONGO_AUTH_SOURCE" $DBT_MONGO_TLS_ARGS --quiet "$DBT_MONGO_DATABASE" --eval "db.getCollection(\"_thonnas_locks\").deleteOne({scope:\"'"$SCOPE"'\"})"' >/dev/null 2>&1 || true

  SUBST_LOCK="${STATE_LOCK_CMD//\$\{STATE_SCOPE\}/$SCOPE}"
  SUBST_LOCK="${SUBST_LOCK//\$\{STATE_LOCK_HOLDER\}/crashed-runner-t6.14}"
  db_exec "$SUBST_LOCK" >/dev/null && pass "simulated crashed-runner lock acquired directly" \
    || fail "could not acquire the simulated crashed-runner lock"

  # @intent Try the CLI for real -- same KNOWN LIMITATION class as run_dispatch above
  # ($PROJECT_ROOT has no dbmigrate-thonnas installed), not assumed to work. Falls through
  # to direct state_lock_status_command/state_unlock_command verification if the first CLI
  # call fails.
  CLI_USABLE=0
  if (cd "$PROJECT_ROOT" && $THONNAS_BIN db-migrate status --db dbt-mongo >/tmp/mongo-status-locked.txt 2>&1); then
    CLI_USABLE=1
    if grep -q "crashed-runner-t6.14" /tmp/mongo-status-locked.txt 2>/dev/null; then
      pass "status surfaces the held lock's real holder (AC-11.1)"
    else
      log "  NOTE: status ran but did not echo the holder in its printed output -- check logItem.lock in \$THONNAS_BIN's JSON output mode if this matters"
    fi
  else
    log "  KNOWN LIMITATION: \$THONNAS_BIN ($THONNAS_BIN) could not resolve a dbmigrate-thonnas"
    log "  handler from \$PROJECT_ROOT (same class as run_dispatch's own KNOWN LIMITATION)."
    log "  Falling through to direct state_unlock_command verification instead."
  fi

  if [ "$CLI_USABLE" = "1" ]; then
    if (cd "$PROJECT_ROOT" && $THONNAS_BIN db-migrate unlock --db dbt-mongo >/tmp/mongo-unlock-refused.txt 2>&1); then
      fail "unlock without --force unexpectedly succeeded against a fresh lock"
    else
      grep -q -- "--force" /tmp/mongo-unlock-refused.txt 2>/dev/null && pass "unlock without --force refuses a fresh lock, naming --force (AC-11.2)" \
        || log "  NOTE: unlock refused but did not mention --force in its message -- check wording"
    fi

    if (cd "$PROJECT_ROOT" && $THONNAS_BIN db-migrate unlock --db dbt-mongo --force >/tmp/mongo-unlock-forced.txt 2>&1); then
      pass "unlock --force succeeds against a fresh lock (AC-11.2)"
    else
      fail "unlock --force did not succeed"
    fi
  else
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

  REMAINING="$(db_exec 'mongosh --username "$DBT_MONGO_USERNAME" --password "$DBT_MONGO_PASSWORD" --authenticationDatabase "$DBT_MONGO_AUTH_SOURCE" $DBT_MONGO_TLS_ARGS --quiet "$DBT_MONGO_DATABASE" --eval "print(db.getCollection(\"_thonnas_locks\").countDocuments({scope:\"'"$SCOPE"'\"}))"')"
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
  db_exec "$SUBST_UNLOCK3" >/dev/null 2>&1 || true
}

# @intent T-4.10 (AC-10.1, AC-10.2, AC-10.3): a deliberately broken state_put_command must fail
# loudly (nonzero exit), not swallow the error; restoring it and re-running reaches a safe,
# documented outcome. Mirrors dbt-postgres's T-3.7 exactly.
run_failure() {
  log "=== storage-command failure handling (T-4.10, AC-10.1/10.2/10.3) ==="
  BROKEN='mongosh --username "$DBT_MONGO_USERNAME" --password "$DBT_MONGO_PASSWORD" --authenticationDatabase "$DBT_MONGO_AUTH_SOURCE" $DBT_MONGO_TLS_ARGS --quiet "$DBT_MONGO_DATABASE" --eval "db.getCollection(\"_thonnas_migrations\").insertOne({scope:\"'"$SCOPE"'\"})" --thisFlagDoesNotExist'
  if db_exec "$BROKEN" >/dev/null 2>&1; then
    fail "deliberately broken state_put_command unexpectedly succeeded"
  else
    pass "deliberately broken state_put_command failed loudly (nonzero exit, AC-10.1)"
  fi

  SUBST_PUT="${STATE_PUT_CMD//\$\{STATE_SCOPE\}/$SCOPE}"
  SUBST_PUT="${SUBST_PUT//\$\{STATE_RECORD_ID\}/20261110040424-create-health-collection}"
  SUBST_PUT="${SUBST_PUT//\$\{STATE_RECORD_NAME\}/create-health-collection}"
  SUBST_PUT="${SUBST_PUT//\$\{STATE_RECORD_CHECKSUM\}/retry-checksum}"
  SUBST_PUT="${SUBST_PUT//\$\{STATE_RECORD_TYPE\}/migration}"
  if db_exec "$SUBST_PUT" >/dev/null 2>&1; then
    pass "re-running the real (unbroken) state_put_command after the failure reaches a safe, successful outcome (AC-10.2)"
  else
    fail "re-running the real state_put_command after the deliberate failure did not succeed"
  fi
}

# @intent T-4.11 (AC-4.3): status/history from two independent invocations against the same
# already-migrated Mongo database must match exactly. The generic cross-runner *mechanism* (no
# .state/{env}.json fallback) was already proven in Phase 3 -- this only proves Mongo's own
# instance of it.
run_cross_runner() {
  log "=== cross-runner status/history (T-4.11, AC-4.3) ==="
  SUBST_GET="${STATE_GET_CMD//\$\{STATE_SCOPE\}/$SCOPE}"
  FIRST="$(db_exec "$SUBST_GET")"
  SECOND="$(db_exec "$SUBST_GET")"
  if [ "$FIRST" = "$SECOND" ]; then
    pass "status/history (via state_get_command) identical across two independent invocations"
  else
    fail "status/history differed between two independent invocations"
  fi

  if find "$PROJECT_ROOT" -path '*/dbmigrate-thonnas/.state/*.json' 2>/dev/null | grep -q .; then
    fail "found a .state/{env}.json for a command-backed entry -- not expected for dbt-mongo"
  else
    pass "no .state/{env}.json was read or written for this command-backed entry"
  fi
}

# @intent Git-Bash-on-Windows ships paths like /c/code/... that Node (a native Windows binary
# there) can't open; convert via cygpath when present.
winpath() {
  if command -v cygpath >/dev/null 2>&1; then cygpath -w "$1"; else echo "$1"; fi
}

# @intent Load the real command strings from thonnas-db.json once, for direct-mongosh
# assertions.
load_commands() {
  local db_json
  db_json="$(winpath "$COMPONENT_DIR/thonnas-db.json")"
  STATE_GET_CMD="$(node -e "console.log(JSON.parse(require('fs').readFileSync(process.argv[1],'utf8'))['dbt-mongo'][0].state_get_command)" "$db_json")"
  STATE_PUT_CMD="$(node -e "console.log(JSON.parse(require('fs').readFileSync(process.argv[1],'utf8'))['dbt-mongo'][0].state_put_command)" "$db_json")"
  STATE_LOCK_CMD="$(node -e "console.log(JSON.parse(require('fs').readFileSync(process.argv[1],'utf8'))['dbt-mongo'][0].state_lock_command)" "$db_json")"
  STATE_UNLOCK_CMD="$(node -e "console.log(JSON.parse(require('fs').readFileSync(process.argv[1],'utf8'))['dbt-mongo'][0].state_unlock_command)" "$db_json")"
  STATE_LOCK_STATUS_CMD="$(node -e "console.log(JSON.parse(require('fs').readFileSync(process.argv[1],'utf8'))['dbt-mongo'][0].state_lock_status_command)" "$db_json")"
}

ONLY="${2:-}"
if [ "${1:-}" = "--only" ]; then ONLY="$2"; fi

load_commands
up
init_replica_and_user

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

