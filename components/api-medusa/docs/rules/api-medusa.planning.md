# api-medusa — planning

**WHEN** planning a feature that sells, unlocks, or merchandises digital products.

## After install (consumer project)

1. Follow [after-install.md](../after-install.md). `thonnas config setup` without `--ni` — Stripe/Apple/Google/admin prompts; Enter skips for local fixtures. Ask the human; do not invent keys.
2. `thonnas config resolve --env development`
3. `thonnas start` (infra-docker). Do not add a git-root Compose file.
4. Health: `GET http://localhost:9000/health`
5. Admin: `http://localhost:9000/app` — email needs a TLD (`admin@example.com`, not `admin@local`).

## Non-negotiable ACs

- Shopper HTTP is `/store/ecommerce/*` with **no** `x-publishable-api-key`.
- Catalog/cart/checkout/IAP responses are Thonnas DTOs (`ThonnasCommerce`), never Medusa types in Angular/Flutter/other modules.
- Merchandising is Medusa Admin (`/app`, `/admin/*`). Shopper API must not create products.
- Web digital = Stripe (fixture locally). Flutter digital = IAP fixture. Do not mix payment kinds in one cart (409).
- Entitlements = JWT + `permissionIds` only. Isolation is HTTP **200** (empty list OK), not 403. Missing Bearer is 401.
- Secrets stay `API_MEDUSA_*` with `cloneTo` (`JWT_SECRET`, `STRIPE_*`, `APPLE_IAP_*`, `GOOGLE_PLAY_*`). No `gh secret set`. No hand-written `.github/workflows`.
- Sales live in ledger table `purchases` (`thonnas_ecommerce`). They do **not** appear as Medusa Admin Orders.

## Out unless explicitly in scope

Live Stripe.js Payment Element, live App Store / Play HTTP, Nest/Go adapters, file-download unlocks, k6.

