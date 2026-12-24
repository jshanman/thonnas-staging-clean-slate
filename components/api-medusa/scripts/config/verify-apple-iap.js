'use strict';

// @intent Offline structural check of the App Store Server API credentials (issuer id, key id, bundle id, .p8 private key). Never contacts Apple,
// so well-formed values exit 2 ("not verified online"), never 0. The private key is parsed locally and never printed.
const crypto = require('crypto');
const { envValue, invalid, unverified, run } = require('./verify-common');

run(async () => {
  const issuer = envValue('API_MEDUSA_APPLE_IAP_ISSUER_ID');
  const keyId = envValue('API_MEDUSA_APPLE_IAP_KEY_ID');
  const bundle = envValue('API_MEDUSA_APPLE_IAP_BUNDLE_ID');
  const pem = envValue('API_MEDUSA_APPLE_IAP_PRIVATE_KEY');
  const problems = [];
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(issuer)) problems.push('issuer id is not a UUID');
  if (!/^[A-Z0-9]{10}$/.test(keyId)) problems.push('key id is not 10 letters or digits');
  if (!/^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/.test(bundle)) problems.push('bundle id is not reverse-DNS (com.example.app)');
  if (!/BEGIN PRIVATE KEY/.test(pem)) {
    problems.push('private key is not a PEM "BEGIN PRIVATE KEY" block');
  } else {
    try {
      const key = crypto.createPrivateKey(pem.replace(/\\n/g, '\n'));
      if (key.asymmetricKeyType !== 'ec') problems.push('private key is not an EC key');
    } catch {
      problems.push('private key does not parse');
    }
  }
  if (problems.length) invalid(problems.join('; '));
  unverified('the Apple IAP values are well formed; they were not tested against Apple');
});

