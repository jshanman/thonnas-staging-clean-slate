#!/usr/bin/env bash
# @intent FEAT-015 Phase 1 (T-1.1, AC-1.5) -- drop and recreate the dedicated `thonnas_e2e`
# database so dbt-postgres's live-proof e2e scripts (run-live-proof.sh) always start from a
# clean, isolated slate, never colliding with any other FEAT-013/FEAT-015 proof artifact in
# the same Postgres instance. Idempotent -- safe to rerun before every proof run, per the
# clarifying-question decision that this e2e suite must be rerunnable, not one-shot.
#
# Usage:
#   bash e2e/reset.sh                 # local dev Postgres (uses existing PG* env, if set)
#   PGHOST=... PGPORT=... PGUSER=... PGPASSWORD=... bash e2e/reset.sh   # --live (burner account)
set -euo pipefail

E2E_DB="${E2E_DB:-thonnas_e2e}"

# @intent Must connect to a database OTHER than the one being dropped (Postgres refuses
# `DROP DATABASE` on the database the connection is currently using) -- the server's own
# always-present `postgres` maintenance database is the standard target for this.
PGDATABASE=postgres psql -v ON_ERROR_STOP=1 -q -c \
  "DROP DATABASE IF EXISTS \"${E2E_DB}\";" >/dev/null
PGDATABASE=postgres psql -v ON_ERROR_STOP=1 -q -c \
  "CREATE DATABASE \"${E2E_DB}\";" >/dev/null

echo "[e2e/reset.sh] dbt-postgres: ${E2E_DB} dropped and recreated."

