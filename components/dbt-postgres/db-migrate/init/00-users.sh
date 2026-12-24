#!/bin/bash
set -euo pipefail

# @intent Create a single superuser with full access (env-driven, component-level init)

SUPERUSER="${DBT_POSTGRES_SUPERUSER:-thonnas_root}"
SUPERPASS="${DBT_POSTGRES_SUPERPASS:-thonnas_root_password}"

psql --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<EOF
DO \$\$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = '${SUPERUSER}') THEN
    CREATE ROLE ${SUPERUSER} WITH LOGIN SUPERUSER CREATEDB CREATEROLE REPLICATION PASSWORD '${SUPERPASS}';
  ELSE
    ALTER ROLE ${SUPERUSER} WITH LOGIN SUPERUSER CREATEDB CREATEROLE REPLICATION PASSWORD '${SUPERPASS}';
  END IF;
END
\$\$;
EOF

# @intent Provision dedicated databases required by consuming components (idempotent; CREATE DATABASE can't run inside DO blocks)
for db in signoz; do
  EXISTS=$(psql --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" -tAc "SELECT 1 FROM pg_database WHERE datname = '${db}'")
  if [ "$EXISTS" != "1" ]; then
    # @intent Quote the owner as a SQL identifier: a randomly generated POSTGRES_USER can start
    # with a digit, which an unquoted identifier here parses as a numeric literal (syntax error).
    psql --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" -c "CREATE DATABASE ${db} OWNER \"${POSTGRES_USER}\";"
  fi
done


