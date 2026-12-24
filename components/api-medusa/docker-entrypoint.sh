#!/bin/sh
set -e
# @intent Create dedicated DB on the shared dbt-postgres cluster, then migrate and listen.
# Compose DATABASE_URL from dbt-postgres secrets when present. config resolve often leaves
# DATABASE_URL empty (cloneFrom runs before the export is written) and the static default
# uses password "postgres", which does not match SECRET__DBT_POSTGRES_PASSWORD.
export DATABASE_URL="$(node <<'NODE'
const user =
  process.env.THONNAS_RELATIONAL_USERNAME ||
  process.env.SECRET__DBT_POSTGRES_USERNAME ||
  process.env.DBT_POSTGRES_USERNAME ||
  'postgres';
const pass =
  process.env.THONNAS_RELATIONAL_PASSWORD ||
  process.env.SECRET__DBT_POSTGRES_PASSWORD ||
  process.env.DBT_POSTGRES_PASSWORD;
const host =
  process.env.THONNAS_RELATIONAL_HOST ||
  process.env.DBT_POSTGRES_INTERNAL_HOST ||
  'dbt-postgres';
const port =
  process.env.THONNAS_RELATIONAL_PORT || process.env.DBT_POSTGRES_INTERNAL_PORT || '5432';
const db =
  process.env.API_MEDUSA_DATABASE_NAME ||
  process.env.DB_NAME ||
  'thonnas_ecommerce';
if (pass) {
  const useSsl =
    process.env.THONNAS_RELATIONAL_TLS === 'true' ||
    /\.rds\.amazonaws\.com$|\.docdb\.amazonaws\.com$/.test(host) ||
    process.env.THONNAS_ENV === 'staging' ||
    process.env.THONNAS_ENV === 'production';
  process.stdout.write(
    'postgres://' +
      encodeURIComponent(user) +
      ':' +
      encodeURIComponent(pass) +
      '@' +
      host +
      ':' +
      port +
      '/' +
      encodeURIComponent(db) +
      (useSsl ? '?sslmode=require' : '')
  );
} else {
  process.stdout.write(process.env.DATABASE_URL || process.env.API_MEDUSA_DATABASE_URL || '');
}
NODE
)"
if [ -z "$DATABASE_URL" ]; then
  echo "DATABASE_URL is required (or THONNAS_RELATIONAL_* / SECRET__DBT_POSTGRES_PASSWORD + host/db name)" >&2
  exit 1
fi
node <<'NODE'
const { Client } = require('pg');
const raw = process.env.DATABASE_URL;
if (!raw) {
  console.error('DATABASE_URL is required');
  process.exit(1);
}
const parsed = new URL(raw);
const db = decodeURIComponent(parsed.pathname.replace(/^\//, ''));
if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(db)) {
  console.error('Refusing to create database with unsafe name:', db);
  process.exit(1);
}
parsed.pathname = '/postgres';
(async () => {
  const host = parsed.hostname || '';
  const useSsl = /\.rds\.amazonaws\.com$|\.docdb\.amazonaws\.com$/.test(host) || process.env.THONNAS_ENV === 'staging' || process.env.THONNAS_ENV === 'production';
  if (useSsl && !parsed.searchParams.has('sslmode')) {
    parsed.searchParams.set('sslmode', 'require');
  }
  const client = new Client({
    connectionString: parsed.toString(),
    ssl: useSsl ? { rejectUnauthorized: false } : false,
  });
  await client.connect();
  const found = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [db]);
  if (!found.rowCount) {
    await client.query(`CREATE DATABASE ${db}`);
    console.log('Created database ' + db);
  }
  await client.end();
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
NODE
# @intent Medusa's own default modules (subscription/renewal/cancellation) declare links this
# project's medusa-config.ts never enables, so "sync links" always finds them "removed" -- even
# on a brand-new database that never had them -- and `medusa db:migrate` prompts interactively to
# confirm deleting their backing tables. With no TTY attached (every container start, local or
# ECS) that prompt hangs forever and the service never becomes healthy. `--execute-safe-links`
# auto-approves only the non-destructive sync actions, which is all a fresh/unused-module DB ever
# needs here.
npx medusa db:migrate --execute-safe-links
# @intent tm-ecommerce's authoritative ledger migration lives at
# components/dbt-postgres/modules/tm-ecommerce/migrations/001_ledger.up.sql and runs for real via
# `thonnas db-migrate up --db dbt-postgres` (the dbt-postgres-init one-shot container). That
# container only depends_on dbt-postgres being healthy -- the same as this component -- so it
# races this component's own startup; there is no compose-level guarantee it finishes first.
# api-medusa's own Docker build context is also just components/api-medusa, so it can never read
# that file even if it waited. This inline copy is the deliberate safety net that covers the race
# (CREATE TABLE/INDEX IF NOT EXISTS, safe to run redundantly) -- it is not a fallback for a
# missing file, there is no file to find here. Keep this in sync by hand if the real migration's
# schema changes.
node <<'NODE'
const { Client } = require('pg');
const raw = process.env.DATABASE_URL;
const parsed = new URL(raw);
const host = parsed.hostname || '';
const useSsl =
  /\.rds\.amazonaws\.com$|\.docdb\.amazonaws\.com$/.test(host) ||
  process.env.THONNAS_ENV === 'staging' ||
  process.env.THONNAS_ENV === 'production';
const sql = `CREATE TABLE IF NOT EXISTS purchases (
  id UUID PRIMARY KEY,
  email TEXT NOT NULL,
  user_id TEXT NULL,
  sku TEXT NOT NULL,
  channel TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('one_time', 'subscription')),
  provider TEXT NOT NULL,
  provider_ref TEXT NOT NULL,
  status TEXT NOT NULL,
  confirmation_secret_hash TEXT NOT NULL,
  UNIQUE (provider, provider_ref)
);
CREATE TABLE IF NOT EXISTS subscriptions (
  id UUID PRIMARY KEY,
  purchase_id UUID NOT NULL REFERENCES purchases (id),
  email TEXT NOT NULL,
  user_id TEXT NULL,
  sku TEXT NOT NULL,
  status TEXT NOT NULL,
  current_period_end TIMESTAMPTZ NULL,
  UNIQUE (purchase_id)
);
CREATE TABLE IF NOT EXISTS entitlements (
  id UUID PRIMARY KEY,
  user_id TEXT NOT NULL,
  permission_id TEXT NOT NULL,
  source_purchase_id UUID NULL REFERENCES purchases (id),
  source_subscription_id UUID NULL REFERENCES subscriptions (id),
  UNIQUE (user_id, permission_id, source_purchase_id, source_subscription_id),
  CHECK (source_purchase_id IS NOT NULL OR source_subscription_id IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS purchases_email_idx ON purchases (email);
CREATE INDEX IF NOT EXISTS purchases_user_id_idx ON purchases (user_id);
CREATE INDEX IF NOT EXISTS purchases_secret_hash_idx ON purchases (confirmation_secret_hash);
CREATE INDEX IF NOT EXISTS subscriptions_user_status_idx ON subscriptions (user_id, status);
CREATE INDEX IF NOT EXISTS entitlements_user_id_idx ON entitlements (user_id);
`;
(async () => {
  const client = new Client({
    connectionString: raw,
    ssl: useSsl ? { rejectUnauthorized: false } : false,
  });
  await client.connect();
  await client.query(sql);
  await client.end();
  console.log('tm-ecommerce ledger tables ensured');
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
NODE
# medusa exec of the .ts path resolves ../modules/*.js against src/ (files are .ts).
# Use the compiled seed from `npx medusa build` so subscriber/module .js imports resolve.
SEED_SCRIPT="./.medusa/server/src/modules/tm-ecommerce/seed-catalog.js"
if [ ! -f "$SEED_SCRIPT" ]; then
  SEED_SCRIPT="./src/modules/tm-ecommerce/seed-catalog.ts"
fi
npx medusa exec "$SEED_SCRIPT" || echo "WARN: catalog seed failed; continuing to start"
# @intent medusa start uses {cwd}/public/admin; build writes .medusa/server/public/admin
if [ ! -f public/admin/index.html ] && [ -f .medusa/server/public/admin/index.html ]; then
  mkdir -p public
  cp -a .medusa/server/public/admin public/admin
fi
exec npx medusa start

