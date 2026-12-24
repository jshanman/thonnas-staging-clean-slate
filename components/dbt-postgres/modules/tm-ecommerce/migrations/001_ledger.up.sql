-- @usecase Entitlement@1.0.0 [7c4d8e2f-1a90-4b3c-8d5e-6f7a8b9c0d1e]
-- Thonnas ledger on thonnas_ecommerce (same DB as Medusa). No sku_store_ids this phase.

CREATE TABLE IF NOT EXISTS purchases (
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

