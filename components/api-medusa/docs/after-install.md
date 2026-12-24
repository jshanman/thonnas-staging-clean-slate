# After install — api-medusa + tm-ecommerce

A Thonnas project that just installed `@thonnas/api-medusa` and `@thonnas/tm-ecommerce`. AI: do these use cases, then [api-medusa.implementing.md](./rules/api-medusa.implementing.md). **Ask the human** for every secret. Do not invent `sk_`, `whsec_`, or PEM values.

## 1. Secrets and start

```bash
thonnas config setup                 # interactive — do not pass --ni / --non-interactive
thonnas config resolve --env development
thonnas start                        # infra-docker; not git-root Compose
```

`config setup` **prompts** each user-provided export (Enter skips). JWT/cookie are **generated**. Local Stripe and IAP use **fixtures** and work with empty payment keys.

| Prompt (`api-medusa.<name>`) | cloneTo in `.env` | Skip? |
|---|---|---|
| `API_MEDUSA_STRIPE_API_KEY` | `STRIPE_API_KEY` | yes — fixture checkout |
| `API_MEDUSA_STRIPE_WEBHOOK_SECRET` | `STRIPE_WEBHOOK_SECRET` | yes — POST `/hooks/stripe` |
| `API_MEDUSA_APPLE_IAP_*` | `APPLE_IAP_*` | yes — fixture IAP |
| `API_MEDUSA_GOOGLE_PLAY_*` | `GOOGLE_PLAY_*` | yes — fixture IAP |
| `API_MEDUSA_ADMIN_INVITE_PASSWORD` | `MEDUSA_ADMIN_INVITE_PASSWORD` | yes — create the user with `npx medusa user` |

Values land in the api-medusa secret provider **and** `components/api-medusa/.env.development` (prefixed name + cloneTo). Compose injects them. Never `gh secret set`. Never commit `.env`.

Config-only change (CORS, keys): setup + resolve + **restart** api-medusa. Rebuild the image only after host `src/api` or `src/modules` change.

Prove: http://localhost:9000/health and http://localhost:9000/store/ecommerce/products?channel=web — **no** `x-publishable-api-key`.

Admin: http://localhost:9000/app — email **must** have a TLD (`admin@example.com`, not `admin@local`):

```bash
docker exec api-medusa-api-medusa-1 npx medusa user -e admin@example.com -p '<password>'
```

## 2. Create products

Do **not** POST `/store/ecommerce/products`. Seed already has Starter Pack (`TM-STARTER`, `tm.starter`) and Pro Monthly (`TM-PRO-MONTH`, `tm.pro`).

Admin → Products → Create → Published. Product metadata: `{ "thonnasProductType": "digital" }`. Assign sales channels `web` / `ios` / `android` (seed creates these). Variant metadata:

```json
{
  "thonnasPaymentKind": "one_time",
  "thonnasChannels": ["web", "ios", "android"],
  "thonnasChannelPrices": { "web": 999, "ios": 1099, "android": 999 },
  "thonnasStoreIds": {
    "web": { "stripePriceId": "price_..." },
    "ios": { "appleProductId": "ios.starter" },
    "android": { "googleProductId": "android.starter" }
  },
  "thonnasPermissionIds": ["tm.starter"]
}
```

Subscription: `"thonnasPaymentKind": "subscription"` plus `"thonnasInterval": "month"`. Prices are **minor units**. Catalog updates on the next GET — no storefront deploy. Full: [admin-merchandising.md](./admin-merchandising.md).

## 3. Web (Angular)

1. Marketplace install registers `registerTmEcommerceModule()` and a side-effect import in host-only `installed-modules.ts`. Landing `/tm-ecommerce`.
2. `npm run config:generate` so `ecommerce.apiBaseUrl` is `http://localhost:9000` from `API_MEDUSA_EXTERNAL_*`. Never Nest `apiBaseUrl`. Never `http://api-medusa:9000`.
3. `API_MEDUSA_STORE_CORS` includes `http://localhost:4200`. Then restart api-medusa (no `--build`). Open **localhost**, not `127.0.0.1`.
4. List → detail → cart → checkout. Local pay is the **Stripe fixture**: `POST /checkout/one-time` (or `/checkout/subscription`) then `POST /store/ecommerce/hooks/stripe` with `{ "type": "payment_intent.succeeded", "confirmationSecret": "<secret>" }` (or `invoice.paid`). No PAN. No `@stripe/stripe-js` until live keys exist.
5. Unlocks need a tm-user access token (`sub` + `email`) on `GET /entitlements`. The example UI does not paste JWTs. Guest checkout is not a grant.

[angular-storefront.md](./angular-storefront.md)

## 4. Flutter

Example UI `/tm-ecommerce`. Channel `ios`/`android`. Digital pay = **IAP fixture**, not Stripe. Restore body must include `storePayload` (`[]` if none — omit is not empty). Local verify: `{ "type": "iap.verified", "channel": "ios", "sku": "TM-STARTER", "providerRef": "txn-1", "kind": "one_time" }`. Rejected → 402, no row. [flutter-iap.md](./flutter-iap.md)

## 5. Entitlements and sales

`GET /store/ecommerce/entitlements` + Bearer. Isolation is **200** (empty list OK), not 403. Missing Bearer is 401. Unlock MVP is `permissionIds` only. [entitlements.md](./entitlements.md)

Sales: `purchases` on `thonnas_ecommerce` (`provider` `stripe` \| `apple` \| `google`). Medusa Admin **Orders** stays empty — that is expected.

## 6. Ingress

Public: `/health`, `/store/ecommerce/*`. Lock `/app` + `/admin` on deploy via infra-docker reverse-proxy. [admin-ingress.md](./admin-ingress.md)

