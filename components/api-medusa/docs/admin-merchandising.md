# Admin merchandising (Medusa Admin)

After install: [after-install.md](./after-install.md). Merchant catalog work happens in **Medusa Admin**, not on the public shopper API (AC-13.4).

- Admin UI: `http://localhost:9000/app`
- Admin API: `/admin/*` (authenticated). Do not POST/PUT products on `/store/ecommerce/*`.

## Create a digital one-time product (AC-13.1)

1. Open Admin → Products → Create.
2. Title, description, thumbnail.
3. Status: Published.
4. Metadata JSON:
   - `thonnasProductType`: `"digital"`
5. Add a variant with SKU.
6. Variant metadata JSON:
   - `thonnasPaymentKind`: `"one_time"`
   - `thonnasChannels`: `["web","ios","android"]` (subset as needed)
   - `thonnasChannelPrices`: `{ "web": 999, "ios": 1099, "android": 999 }` (minor units)
   - `thonnasStoreIds`: `{ "web": { "stripePriceId": "price_..." }, "ios": { "appleProductId": "..." }, "android": { "googleProductId": "..." } }` (IAP verify/restore resolve `appleProductId` / `googleProductId`)
   - `thonnasPermissionIds`: `["tm.starter"]` (unlock ids granted after a paid claim or IAP verify)

## Create a digital subscription product

Same as above, with:

- `thonnasPaymentKind`: `"subscription"`
- `thonnasInterval`: `"week"` | `"month"` | `"year"`

## Assign channels and prices (AC-13.2)

1. On the product, assign sales channels named **`web`**, **`ios`**, and/or **`android`** (create them if missing; the Thonnas seed creates these).
2. Keep per-channel prices and store ids on **variant metadata** for Phase 2 (not dbt ledger tables).
3. A SKU omitted from `thonnasChannelPrices` for a channel is not sold on that channel.

## Storefront without a code change (AC-13.3)

`GET /store/ecommerce/products` reads live Medusa products. After you publish and assign channels, list/search/detail update on the next request. No storefront deploy.

## Physical products

Set `thonnasProductType` to `"physical"` if you still need the SKU in Admin. The shopper facade hides physical products (AC-3.4).

## Local seed

`thonnas start` runs `seed-catalog.ts` after migrate (idempotent). Use Admin to add more SKUs on top of the seed.

