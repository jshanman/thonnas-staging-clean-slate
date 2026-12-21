'use strict';

// @intent Shape check for API_MEDUSA_STRIPE_WEBHOOK_SECRET (whsec_...). Stripe offers no way to test a signing secret without a signed event,
// so a well-formed value exits 2 ("not verified"), never 0.
const { envValue, invalid, unverified, run } = require('./verify-common');

run(async () => {
  const v = envValue('API_MEDUSA_STRIPE_WEBHOOK_SECRET');
  if (!v) invalid('API_MEDUSA_STRIPE_WEBHOOK_SECRET is not set');
  if (!/^whsec_[A-Za-z0-9+/=_-]{16,}$/.test(v)) invalid('The value does not look like a Stripe webhook signing secret (whsec_...)');
  unverified('the value has the right shape; Stripe cannot check a signing secret without a signed event');
});

