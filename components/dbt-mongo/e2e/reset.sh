#!/usr/bin/env bash
# @intent FEAT-015 Phase 1 (T-1.5, AC-1.5) -- drop the dedicated `thonnas_e2e` database so
# dbt-mongo's live-proof e2e scripts (run-live-proof.sh) always start from a clean, isolated
# slate, never colliding with any other FEAT-013/FEAT-015 proof artifact in the same Mongo
# instance. Idempotent -- dropping a non-existent database is a no-op in Mongo, and a
# subsequent write recreates it implicitly, same as dbt-postgres's e2e/reset.sh intent but
# without needing an explicit CREATE DATABASE step (Mongo has none).
#
# Usage:
#   bash e2e/reset.sh                 # local dev Mongo (uses existing DBT_MONGO_* env, if set)
#   DBT_MONGO_INTERNAL_HOST=... ... bash e2e/reset.sh   # --live (burner account)
set -euo pipefail

E2E_DB="${E2E_DB:-thonnas_e2e}"

: "${DBT_MONGO_USERNAME:?required}"
: "${DBT_MONGO_PASSWORD:?required}"
: "${DBT_MONGO_INTERNAL_HOST:?required}"
: "${DBT_MONGO_INTERNAL_PORT:?required}"
: "${DBT_MONGO_AUTH_SOURCE:?required}"
: "${DBT_MONGO_REPLICA_SET:?required}"
TLS_ARGS="${DBT_MONGO_TLS_ARGS:-}"

mongosh "mongodb://$DBT_MONGO_INTERNAL_HOST:$DBT_MONGO_INTERNAL_PORT/${E2E_DB}?replicaSet=$DBT_MONGO_REPLICA_SET&authSource=$DBT_MONGO_AUTH_SOURCE${TLS_ARGS}" \
  -u "$DBT_MONGO_USERNAME" -p "$DBT_MONGO_PASSWORD" --quiet --eval "db.dropDatabase()" >/dev/null

echo "[e2e/reset.sh] dbt-mongo: ${E2E_DB} dropped."

