# api-medusa — troubleshooting

**WHEN** health, Admin, CORS, checkout, or entitlements fail.

| Symptom | First check |
|---------|-------------|
| `/health` down | `thonnas start` from a project with infra-docker. Do not `docker compose` at git root. Do not stop other compose projects to free `:80`. |
| Admin “Invalid email” | Email needs a TLD. Use `admin@example.com`, not `admin@local`. Create: `docker exec api-medusa-api-medusa-1 npx medusa user -e admin@example.com -p <password>` |
| Admin Vite `504 Outdated Optimize Dep` / `@fs/.../login-*.js` | Hard refresh (`Ctrl+Shift+R`) or clear site data for `localhost:9000`. Compose `NODE_ENV=development` serves Admin via Vite. |
| Angular catalog HTTP 0 / CORS | Open `http://localhost:4200` not `127.0.0.1` unless both origins are in `STORE_CORS`. Apply `thonnas config setup` + resolve + **restart** api-medusa (no `--build`). |
| Checkout does not grant | Fixture webhook required. Then JWT + `GET /entitlements`. Guest persist-by-email is not an unlock. |
| IAP 400 on restore | Send `storePayload: []` (omit is not empty). |
| Entitlements 403 | Wrong. Other user must be **200** with their ids only. Missing Bearer is 401. |
| Empty Admin Orders | Expected. Sales are `SELECT * FROM purchases` on `thonnas_ecommerce`. |
| `db:migrate` TLS timeout | Keep `databaseDriverOptions.connection.ssl = false`. Rebuild after that config change. |
| Secrets empty after `--ni` | Optional Stripe/IAP keys are skipped in non-interactive setup. Re-run `thonnas config setup` without `--ni` and ask the human. |

