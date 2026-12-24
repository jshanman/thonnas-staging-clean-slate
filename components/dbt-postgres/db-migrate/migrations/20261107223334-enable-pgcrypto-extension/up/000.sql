-- @intent Postgres migration template (up)

-- @intent Enable pgcrypto so any component storing data in dbt-postgres can use
-- gen_random_uuid()/digest() without a separate extension migration of its own.
CREATE EXTENSION IF NOT EXISTS pgcrypto;

