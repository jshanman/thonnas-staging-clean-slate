# api-medusa — implementing

**WHEN** adding routes, seeds, or wiring tm-ecommerce on this host. Consumer playbook: [after-install.md](../after-install.md).

## Secrets (`thonnas config setup`)

JWT/cookie secrets are **generated**. Stripe, Apple IAP, Google Play, and admin invite password are **user-provided** (`required: false`).

1. Run **`thonnas config setup`** without `--ni` / `--non-interactive`.
2. YOU MUST **ask the human** for each prompt. Do not invent `sk_`, `whsec_`, or PEM values.
3. Enter = skip. Local Stripe checkout and IAP verify use **fixtures** and work with empty keys.
4. Then `thonnas config resolve --env development` and restart api-medusa (**no `--build`** unless `src/api` or `src/modules` changed).
5. Never `gh secret set`. Never commit `.env` / `.env.development`.

cloneTo: `JWT_SECRET`, `COOKIE_SECRET`, `STRIPE_API_KEY`, `STRIPE_WEBHOOK_SECRET`, `APPLE_IAP_*`, `GOOGLE_PLAY_*`, `MEDUSA_ADMIN_INVITE_PASSWORD`.

## Create products (merchants)

Do **not** POST `/store/ecommerce/products`. Use Admin → Products. Metadata:

- Product: `thonnasProductType: digital`
- Variant: `thonnasPaymentKind` (`one_time` | `subscription`), `thonnasChannels`, `thonnasChannelPrices` (minor units), `thonnasStoreIds`, `thonnasPermissionIds`
- Sales channels: `web` / `ios` / `android` (seed creates these)

Full JSON: [admin-merchandising.md](../admin-merchandising.md). Seed SKUs: Starter Pack `TM-STARTER` / Pro Monthly `TM-PRO-MONTH`.

## Shopper API

No publishable key. Channel required on catalog.

| Use | Method | Path |
|-----|--------|------|
| List/search | GET | `/store/ecommerce/products?channel=web` |
| Detail | GET | `/store/ecommerce/products/:id?channel=web` |
| Cart | POST/GET | `/store/ecommerce/carts` |
| Web pay | POST | `/checkout/one-time` or `/checkout/subscription` then `/hooks/stripe` |
| Status | GET | `/status` + `x-confirmation-secret` |
| Entitlements | GET | `/entitlements` + `Authorization: Bearer` |
| IAP | POST | `/iap/verify`, `/iap/restore`, `/hooks/apple`, `/hooks/google` |

Local Stripe fixture: `{ "type": "payment_intent.succeeded", "confirmationSecret" }` or `invoice.paid`. Do not post PAN/CVC.

Local IAP fixture: `{ "type": "iap.verified", "channel": "ios", "sku": "TM-STARTER", "providerRef": "txn-1", "kind": "one_time" }`. Restore must send `storePayload` (`[]` if none). Rejected → 402, no row.

## Web Angular

Origin from **`API_MEDUSA_EXTERNAL_*`** (browser `http://localhost:9000`), never Nest `:3000`, never `http://api-medusa:9000`. `STORE_CORS` must include `http://localhost:4200`. After CORS change: config setup/resolve + restart, no rebuild.

## Flutter

Channel `ios`/`android`. Digital pay is IAP fixture, not Stripe. Dual-write Dart into the module repo.

## Ledger vs Admin Orders

Paid Stripe and IAP rows go to `purchases` (provider `stripe` | `apple` | `google`). Medusa Admin **Orders** stays empty unless you use Medusa’s own checkout (out of scope).

## Dual-write / rebuild

Every file under `src/modules/tm-ecommerce/` → also `tm-ecommerce` module repo. Rebuild image iff host `src/api` or `src/modules` changed.

