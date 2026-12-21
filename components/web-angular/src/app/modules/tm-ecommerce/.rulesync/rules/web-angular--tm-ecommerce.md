---
root: false
targets: ["*"]
globs:
  - "components/web-angular/src/app/modules/tm-ecommerce/**"
---

# web-angular tm-ecommerce

Digital storefront. `example_ui.id` `tm-ecommerce`, landing `/tm-ecommerce`.

YOU MUST:
- Dual-write this folder to the tm-ecommerce module repo
- HTTP origin from `API_MEDUSA_EXTERNAL_*` / `ecommerce.apiBaseUrl` — never Nest `apiBaseUrl`, never `http://api-medusa:9000`
- Never send `x-publishable-api-key`
- `standalone` / `OnPush` / `inject()` / Signals; Stripe **fixture** locally (no PAN, no Stripe.js until live keys)
- Do not label entitlements granted without JWT + `permissionIds`
- Do not add `commerce.iap` or OpenIAP here

After install: this slice `docs/after-install.md` and `components/api-medusa/docs/after-install.md`. Angular: module `docs/angular-storefront.md`.

