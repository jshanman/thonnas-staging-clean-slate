# After install (web-angular tm-ecommerce)

Full playbook: `components/api-medusa/docs/after-install.md` (secrets, products, CORS, identity). Module copy: git-root `docs/after-install.md`.

YOU MUST:
1. Run `thonnas config setup` **without** `--ni`. Ask the human for Stripe keys. Enter skips — local checkout is the Stripe **fixture**.
2. `npm run config:generate` so `ecommerce.apiBaseUrl` is `http://localhost:9000` (`API_MEDUSA_EXTERNAL_*`). Never Nest `apiBaseUrl`.
3. `STORE_CORS` includes `http://localhost:4200`. Restart api-medusa (no `--build`). Open **localhost**.
4. Landing `/tm-ecommerce`. Pay: checkout then `POST /store/ecommerce/hooks/stripe`. No PAN. No Stripe.js until live keys.
5. Do not label entitlements granted without Bearer + `permissionIds`.

