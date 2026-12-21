'use strict';

// @intent Verify API_MEDUSA_STRIPE_API_KEY with one read-only call (GET /v1/balance). Exit 0 valid, 1 invalid, 2 could not verify.
// A restricted key without "Balance: read" answers 403, which cannot prove the key is bad, so it exits 2.
const { envValue, httpGet, ok, invalid, unverified, run } = require('./verify-common');

run(async () => {
  const key = envValue('API_MEDUSA_STRIPE_API_KEY');
  if (!key) invalid('API_MEDUSA_STRIPE_API_KEY is not set');
  if (!/^(sk|rk)_(test|live)_[A-Za-z0-9]{8,}$/.test(key)) invalid('The value does not look like a Stripe secret or restricted key (sk_... or rk_...)');
  const mode = key.includes('_live_') ? 'live' : 'test';
  const res = await httpGet('https://api.stripe.com/v1/balance', { authorization: `Bearer ${key}`, 'user-agent': 'thonnas-config-verify' });
  if (res.error === 'timeout') unverified('Stripe did not answer in time');
  if (res.error) unverified('Stripe is not reachable (network?)');
  if (res.status === 401) invalid('Stripe rejected the key');
  if (res.status === 403) unverified('Stripe accepted the key but it lacks "Balance: read", so it was not fully checked');
  if (res.status !== 200) unverified(`Stripe answered HTTP ${res.status}`);
  ok(`Stripe accepted the ${mode}-mode key`);
});

