---
root: false
targets: ["*"]
cursor:
  alwaysApply: true
---

# api-medusa

Medusa v2 ecommerce API. Dedicated DB `thonnas_ecommerce`. Shopper facade `/store/ecommerce` (no publishable key). Admin at `/app`.

**Root:** `components/api-medusa`
**Just installed?** [after-install.md](../../docs/after-install.md)

## Planning
WHEN planning shopper or catalog work, YOU MUST:
1. ☐ Use `/store/ecommerce` + Thonnas DTOs — never leak Medusa types
2. ☐ Create products in Medusa Admin, not POST on the shopper API

Full: [api-medusa.planning.md](../../docs/rules/api-medusa.planning.md)

## Reviewing
WHEN reviewing, YOU MUST FLAG:
1. ☐ `x-publishable-api-key` on `/store/ecommerce`
2. ☐ New unprefixed secrets or a git-root Compose file

Full: [api-medusa.reviewing.md](../../docs/rules/api-medusa.reviewing.md)

## Implementing
WHEN implementing, YOU MUST:
1. ☐ Dual-write `src/modules/tm-ecommerce/` into the module repo
2. ☐ `thonnas config setup` (no `--ni`) for Stripe/IAP; rebuild image only after `src/api` or `src/modules` change

Full: [api-medusa.implementing.md](../../docs/rules/api-medusa.implementing.md)

## Troubleshooting
WHEN debugging, FIRST:
1. ☐ `GET /health` via `thonnas start` (infra-docker)
2. ☐ Interactive `thonnas config setup` for Stripe/IAP/admin (Enter = fixture)

Full: [api-medusa.troubleshooting.md](../../docs/rules/api-medusa.troubleshooting.md)

