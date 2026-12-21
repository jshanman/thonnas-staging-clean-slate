# Stripe webhook signing secret (`API_MEDUSA_STRIPE_WEBHOOK_SECRET`)

Used to check the signature of events Stripe posts to `POST /store/ecommerce/hooks/stripe`. Optional: local fixture webhooks work without it.

## Steps

1. In the Stripe dashboard (test mode for non-production): Developers → Webhooks → Add endpoint, with your service's `/store/ecommerce/hooks/stripe` URL, then reveal the **Signing secret** (`whsec_...`).
2. For local development, run the Stripe CLI instead: `stripe listen --forward-to localhost:<port>/store/ecommerce/hooks/stripe` prints a `whsec_...` secret for that session.
3. Store it (stored by your project's active secret manager):

```
thonnas config set-secret API_MEDUSA_STRIPE_WEBHOOK_SECRET --env development
```

Each endpoint has its own secret; the `stripe listen` secret is for local use only. Never put it in `.env` or commit it.

## Which trigger and environment it serves

Read at service start for the environment whose endpoint it belongs to.

## Check it

`thonnas config doctor` runs `scripts/config/verify-stripe-webhook-secret.js`, which only checks the `whsec_` shape. Stripe cannot test a signing secret without a signed event, so a well-formed value reports "could not verify".

