#!/usr/bin/env bash
# @intent FEAT-015 Phase 1 (T-1.7). Rerunnable live-proof driver for dbt-mongo, mirroring
# dbt-postgres's e2e/run-live-proof.sh (T-1.3) -- same --mode flag shape, same --live/
# PROJECT_ROOT contract, same KNOWN LIMITATIONS. See that script's header for full detail;
# summarized here for this engine.
#
# KNOWN LIMITATION: --live requires $PROJECT_ROOT to point at an installed thonnas project
# with dbt-mongo as a dependency (this component's own bare repo root cannot resolve a
# dbmigrate-thonnas handler -- same class of limitation as scripts/test-state-backend.sh).
#
# KNOWN LIMITATION: the real release-runner's releaseCommand
# ("thonnas db-migrate up --db dbt-mongo --env $THONNAS_ENV") is a fixed string -- true
# `thonnas_e2e` isolation while going through it additionally requires the deployed
# release-runner task's own environment to already have DBT_MONGO_DATABASE=thonnas_e2e
# configured.
#
# Usage:
#   bash e2e/run-live-proof.sh --mode sequence                 # local Mongo, direct CLI
#   PROJECT_ROOT=/c/code/tmp-feat013-phase3-live-proof \
#     bash e2e/run-live-proof.sh --mode sequence --live         # real release-runner dispatch
set -euo pipefail

MODE=""
LIVE=0
while [ $# -gt 0 ]; do
  case "$1" in
    --mode) MODE="${2:-}"; shift 2 ;;
    --live) LIVE=1; shift ;;
    *) echo "Unknown argument: $1" >&2; exit 2 ;;
  esac
done

case "$MODE" in
  sequence) ;;
  rollback|failure-injection)
    echo "[run-live-proof] --mode $MODE is not yet implemented -- see FEAT-015 Phase 2/3." >&2
    exit 1
    ;;
  *)
    echo "Usage: run-live-proof.sh --mode {sequence|rollback|failure-injection} [--live]" >&2
    exit 2
    ;;
esac

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
COMPONENT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
FIXTURES_DIR="$SCRIPT_DIR/fixtures/migrations"
THONNAS_BIN="${THONNAS_BIN:-thonnas}"
E2E_ENV="${E2E_ENV:-staging}"
E2E_DB="${E2E_DB:-thonnas_e2e}"

FIXTURE_1="20261111160000-e2e-proof-step1"
FIXTURE_2="20261111160001-e2e-proof-step2"
FIXTURE_3="20261111160002-e2e-proof-step3"

if [ "$LIVE" = "1" ]; then
  if [ -z "${PROJECT_ROOT:-}" ]; then
    echo "[run-live-proof] --live requires PROJECT_ROOT pointing at an installed thonnas" >&2
    echo "  project with dbt-mongo as a dependency -- see this script's own header." >&2
    exit 2
  fi
else
  PROJECT_ROOT="${PROJECT_ROOT:-$COMPONENT_DIR}"
fi

TARGET_MIGRATIONS_DIR="$PROJECT_ROOT/components/dbt-mongo/db-migrate/migrations"
if [ ! -d "$TARGET_MIGRATIONS_DIR" ]; then
  TARGET_MIGRATIONS_DIR="$COMPONENT_DIR/db-migrate/migrations"
fi

add_fixture() {
  cp -r "$FIXTURES_DIR/$1" "$TARGET_MIGRATIONS_DIR/$1"
}

remove_fixture() {
  rm -rf "$TARGET_MIGRATIONS_DIR/$1"
}

dispatch_and_status() {
  local label="$1"
  echo "=== $label ==="
  if [ "$LIVE" = "1" ]; then
    (cd "$PROJECT_ROOT" && "$THONNAS_BIN" release --env "$E2E_ENV" --target-component dbt-mongo --yes)
    (cd "$PROJECT_ROOT" && "$THONNAS_BIN" db-migrate status --env "$E2E_ENV" --db dbt-mongo)
  else
    (cd "$PROJECT_ROOT" && DBT_MONGO_DATABASE="$E2E_DB" "$THONNAS_BIN" db-migrate up --env "$E2E_ENV" --db dbt-mongo)
    (cd "$PROJECT_ROOT" && DBT_MONGO_DATABASE="$E2E_DB" "$THONNAS_BIN" db-migrate status --env "$E2E_ENV" --db dbt-mongo)
  fi
}

cleanup() {
  remove_fixture "$FIXTURE_1"
  remove_fixture "$FIXTURE_2"
  remove_fixture "$FIXTURE_3"
}
trap cleanup EXIT

add_fixture "$FIXTURE_1"
dispatch_and_status "step 1: migration 1 only (AC-1.1)"

add_fixture "$FIXTURE_2"
dispatch_and_status "step 2: migration 1 (skip) + migration 2 (new) (AC-1.2)"

add_fixture "$FIXTURE_3"
dispatch_and_status "step 3: migration 1,2 (skip) + migration 3 (new) (AC-1.3, AC-1.4)"

echo "[run-live-proof] sequence proof complete. Confirm no .state/{env}.json exists (AC-1.5):"
find "$PROJECT_ROOT" -path '*dbmigrate-thonnas/.state/*.json' 2>/dev/null && \
  echo "[run-live-proof] WARNING: found a .state file above -- AC-1.5 failed" || \
  echo "[run-live-proof] no .state file found (AC-1.5 holds)."

