#!/usr/bin/env bash
# @intent FEAT-015 Phase 1 (T-1.3). Rerunnable live-proof driver for dbt-postgres, built with
# a --mode flag covering all 3 upcoming live-proof phases from the start (per the
# clarifying-question decision) -- `sequence` is implemented now (US-1, AC-1.1-1.4);
# `rollback`/`failure-injection` are recognized flag values reserved for Phase 2/3, not
# silently ignored.
#
# KNOWN LIMITATION (same class as scripts/test-state-backend.sh's own documented limitation):
# `thonnas db-migrate`/`thonnas release` can only resolve a dbmigrate-thonnas handler from a
# real installed thonnas PROJECT (one with dbt-postgres as a declared dependency) -- never from
# this component's own bare repo root. --live mode therefore REQUIRES $PROJECT_ROOT to point at
# such a project (e.g. /c/code/tmp-feat013-phase3-live-proof, which already has dbt-postgres,
# dbt-mongo, and infra-cdk installed). Default (local, non --live) mode falls back to this
# component's own repo root, which only works for the direct `db-migrate up/status` path (no
# VPC boundary to cross locally) -- it does NOT exercise the real release-runner.
#
# KNOWN LIMITATION (--live + dedicated e2e database): the real release-runner's `releaseCommand`
# ("thonnas db-migrate up --db dbt-postgres --env $THONNAS_ENV", from thonnas-infra.json) is a
# fixed string dispatched by infra-cdk's own ECS task -- it does not accept a PGDATABASE
# override from this script. True `thonnas_e2e` database isolation while going through the real
# release-runner therefore additionally requires the deployed release-runner task's own
# environment to already have PGDATABASE=thonnas_e2e configured for this proof. Absent that,
# --live mode's dispatch exercises whatever database the release-runner is actually configured
# for -- document which one before treating AC-1.5's "no .state file" check as sufficient
# isolation evidence on its own.
#
# Usage:
#   bash e2e/run-live-proof.sh --mode sequence                 # local Postgres, direct CLI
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
    echo "  project with dbt-postgres as a dependency -- see this script's own header." >&2
    exit 2
  fi
else
  PROJECT_ROOT="${PROJECT_ROOT:-$COMPONENT_DIR}"
fi

TARGET_MIGRATIONS_DIR="$PROJECT_ROOT/components/dbt-postgres/db-migrate/migrations"
if [ ! -d "$TARGET_MIGRATIONS_DIR" ]; then
  # @intent Local, non---live mode against this component's own bare repo root: migrations
  # already live at db-migrate/migrations directly (no components/dbt-postgres/ nesting).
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
    (cd "$PROJECT_ROOT" && "$THONNAS_BIN" release --env "$E2E_ENV" --target-component dbt-postgres --yes)
    (cd "$PROJECT_ROOT" && "$THONNAS_BIN" db-migrate status --env "$E2E_ENV" --db dbt-postgres)
  else
    (cd "$PROJECT_ROOT" && PGDATABASE="$E2E_DB" "$THONNAS_BIN" db-migrate up --env "$E2E_ENV" --db dbt-postgres)
    (cd "$PROJECT_ROOT" && PGDATABASE="$E2E_DB" "$THONNAS_BIN" db-migrate status --env "$E2E_ENV" --db dbt-postgres)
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

