# tm-ecommerce (web-angular)

Example storefront: catalog, cart, Stripe **fixture** checkout, confirmation, entitlements.

- Landing: `/tm-ecommerce`
- Channel: `web`
- HTTP: `/store/ecommerce` from `API_MEDUSA_EXTERNAL_*` (thonnas-config). Never Nest `apiBaseUrl`. Never `x-publishable-api-key`.
- After install: this slice `docs/after-install.md` plus `components/api-medusa/docs/after-install.md`. Local run: **`thonnas start`** via infra-docker. Then `npm run config:generate` if you change `thonnas-config.json`.
- Unlocks: tm-user Bearer + `permissionIds`. The example UI does not paste JWTs.
- Admin lock: `docs/admin-ingress.md`. Merchandising: `docs/admin-merchandising.md`.
- Full contract: `docs/angular-storefront.md`.

`implements_strategies`: `ui.angular` only.

