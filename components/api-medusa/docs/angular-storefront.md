# Angular storefront (tm-ecommerce)

After install: [after-install.md](./after-install.md). Example UI at `/tm-ecommerce` (`example_ui.id` `tm-ecommerce`). Dual-written to the web-angular host. Channel is **`web`**.

## Runtime

Use **`thonnas start`** via `@thonnas/infra-docker` (api-medusa + dbt-postgres + optional web-angular). Do not start a git-root Compose file. Optional `ng serve` is extra confidence, not a gate.

Browser origin for Medusa comes from **thonnas-config**, not Nest `apiBaseUrl`:

- Module `thonnas-config.json` imports `API_MEDUSA_EXTERNAL_HOST`, `API_MEDUSA_EXTERNAL_PORT`, `API_MEDUSA_EXTERNAL_URL`
- Defaults: `localhost` / `9000` / `http://localhost:9000` (browser origin, never `http://api-medusa:9000`)
- After adding or changing the module config: `npm run config:generate` (or `thonnas config setup`) so `module-configs.ts` picks up `ecommerce.apiBaseUrl`

`API_MEDUSA_STORE_CORS` must include `http://localhost:4200` (and `WEB_ANGULAR_PUBLIC_ORIGIN` when generated). See `docs/admin-ingress.md`.

## HTTP

All shopper calls are `/store/ecommerce`. **Do not** send `x-publishable-api-key`.

Optional wrapped arrays: send `[]`. Omitting a field is not empty (L-39). Do not call IAP restore from Angular.

Pin catalog SKUs by **name** (`Starter Pack`, `Pro Monthly`) or `TM-STARTER` / `TM-PRO-MONTH`.

## Stripe fixture checkout

Local/dev payment is the Phase 3/4 fixture. Do **not** add `@stripe/stripe-js` unless live keys exist later. Never post PAN/CVC to `/store/ecommerce`.

1. `POST /store/ecommerce/checkout/one-time` or `/checkout/subscription` with `{ cartId, email }`
2. `POST /store/ecommerce/hooks/stripe` with:

```json
{ "type": "payment_intent.succeeded", "confirmationSecret": "<secret>" }
```

or `payment_intent.payment_failed`, `invoice.paid`, `invoice.payment_failed`.

Replay on the same cart is HTTP 409. Failed first charge does not activate a subscription.

## Identity and entitlements

Shopper Bearer comes from **tm-user** login (HS256 `sub` + `email`). The example UI does not paste tokens. The module interceptor adds `Authorization: Bearer` **only** for the ecommerce origin from config, when a token is present on `EcommerceSession`.

Do **not** label entitlements granted until Bearer is present **and** `GET /entitlements` returns `permissionIds`. Guest checkout may persist a purchase; unlocks require identity. Isolation is HTTP **200** with that subject’s ids (empty is OK), not 403.

Missing Bearer on entitlements is 401.

## Admin

Merchandising is Medusa Admin (`/app`, `/admin/*`), not the shopper API. Deploy lock is infra-docker reverse-proxy — see `docs/admin-ingress.md`.

## Tests

Widget / component tests mock HTTP. They are **not** grant/revoke coverage. Live `:9000` smokes own persist.

`implements_strategies` stays `ui.angular` only. Do not add `commerce.iap`. Do not hand-write `.github/workflows`.

