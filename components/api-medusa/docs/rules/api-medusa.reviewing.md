# api-medusa — reviewing

**WHEN** reviewing api-medusa or tm-ecommerce API diffs.

## FLAG

- `x-publishable-api-key` on `/store/ecommerce`
- Medusa product/order types exported from the module barrel
- New unprefixed secrets (`STRIPE_API_KEY` as the *export* name instead of `API_MEDUSA_STRIPE_API_KEY` + `cloneTo`)
- Git-root `docker-compose.yml` / Caddyfile
- Image rebuild for config/CORS-only changes
- Admin login email without a TLD documented as `admin@local`
- IAP/Stripe sales expected on Medusa Admin **Orders** (wrong store — use `purchases`)
- Entitlements 403 for another user (must be 200 with that subject’s ids)
- Omitting wrapped JSON arrays (send `[]`; omit is not empty)

## PASS when

- Dual-write module files match host `src/modules/tm-ecommerce/`
- `thonnas-secrets.json` user-provided Stripe/IAP/admin keys still prompt on `thonnas config setup`
- `ssl: false` for compose Postgres hostnames

