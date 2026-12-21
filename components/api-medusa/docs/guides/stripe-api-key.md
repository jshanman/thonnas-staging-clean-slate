# Stripe API key (`API_MEDUSA_STRIPE_API_KEY`)

Used by api-medusa for Stripe checkout. It is optional: when it is empty, a local checkout uses the Stripe fixture and nothing is charged.

## Steps

1. Create or sign in to a [Stripe](https://dashboard.stripe.com) account. Use **test mode** for every non-production environment.
2. Developers → API keys → **Create restricted key** (preferred over the full secret key). Grant only what checkout needs: Checkout Sessions / Payment Intents write, Customers write, and **Balance: read** (needed only so `thonnas config doctor` can check the key). Copy the key (`rk_test_...`). A full secret key (`sk_test_...`) also works.
3. Store it (the value is stored by your project's active secret manager):

```
thonnas config set-secret API_MEDUSA_STRIPE_API_KEY --env development
```

Use `sk_live_` / `rk_live_` keys only for the production environment, never for local or beta. Never put the key in `.env` or commit it.

## Which trigger and environment it serves

It is read when api-medusa starts (local `thonnas start`) and by the deployed service for its environment. Each environment has its own key.

## Check it

`thonnas config doctor --env development` runs `scripts/config/verify-stripe-key.js`: one read-only request, `GET /v1/balance`. A rejected key (401) is invalid. A restricted key without "Balance: read" answers 403, which proves nothing, so it reports "could not verify". The key is never printed.

