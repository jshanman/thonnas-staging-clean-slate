# Admin ingress (infra-docker)

Merchant merchandising stays in **Medusa Admin**. The shopper API must not create or update products (AC-13.4). See `docs/admin-merchandising.md`.

## Local vs deploy

Bring the stack up with **`thonnas start`** via `@thonnas/infra-docker`. Component compose files only (`components/*/docker-compose.yml`). Do **not** add a git-root Compose file or a git-root Caddyfile.

Local merchant Admin may stay reachable at `http://localhost:9000/app`. That is intentional for merchandising.

On deploy, lock Admin on the **infra-docker reverse-proxy** / `thonnas-infra.json` routes:

| Path | Public? |
|------|---------|
| `/health` | yes |
| `/store/ecommerce/*` (including `/hooks/*`) | yes (shopper + fixture webhooks) |
| `/app` | lock (merchant only) |
| `/admin` and `/admin/*` | lock (merchant only) |

Do **not** start the reverse-proxy if host `:80` is already taken (another compose project). That is not a blocker for local `:9000` work.

## STORE_CORS (Angular origin)

`API_MEDUSA_STORE_CORS` / `http.storeCors` must include the Angular origin:

- `http://localhost:4200`
- `WEB_ANGULAR_PUBLIC_ORIGIN` when generated for the environment

Config-only. After changing `thonnas-config.json`:

```bash
thonnas config setup
thonnas config resolve --env development
```

Then restart **api-medusa** (no `--build` unless host `src/api` or `src/modules` changed).

Do not add new unprefixed secrets. JWT and Stripe stay `API_MEDUSA_*` clones (`JWT_SECRET`, `STRIPE_*`) in `thonnas-secrets.json`. Do not `gh secret set`. CI stays `thonnas-cicd.json`.

