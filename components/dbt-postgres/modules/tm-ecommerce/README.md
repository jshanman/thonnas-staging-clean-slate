# tm-ecommerce (dbt-postgres)

Ledger tables on dedicated database `thonnas_ecommerce` (same Postgres as Medusa). After install: module `docs/after-install.md`.

Apply with `psql` into `thonnas_ecommerce`. Do not start a second Postgres or a git-root Compose file.

```bash
docker exec -i api-medusa-dbt-postgres-1 psql -U postgres -d thonnas_ecommerce -v ON_ERROR_STOP=1 -f - \
  < components/dbt-postgres/modules/tm-ecommerce/migrations/001_ledger.up.sql
```

Tables: `purchases`, `subscriptions`, `entitlements`. `purchases.confirmation_secret_hash` lets claim/webhook survive an `api-medusa` rebuild. `sku_store_ids` is out this phase (store ids live on Medusa SKU metadata).

