'use strict';

// FEAT-018 phase 7: verify scripts for api-medusa. Run with `node --test test/config/config-verify.test.js`.
// Canary secrets must never reach stdout/stderr; every canary check is paired with an assertion on the exit code.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');

const dir = path.join(__dirname, '..', '..', 'scripts', 'config');
const GOOD = 'rk_test_goodCANARY1234567890';
const BAD = 'rk_test_badCANARY12345678901';
const NOPERM = 'rk_test_noPermCANARY123456789';

let server;
let base;
test.before(async () => {
  server = http.createServer((req, res) => {
    const token = String(req.headers.authorization || '').replace('Bearer ', '');
    res.statusCode = req.url === '/v1/balance' ? (token === GOOD ? 200 : token === NOPERM ? 403 : 401) : 404;
    res.end('{}');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => new Promise((r) => server.close(r)));

const run = (script, env) =>
  new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(dir, script)], { env: { PATH: process.env.PATH, THONNAS_VERIFY_BASE_URL: base, ...env } });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    child.on('close', (status) => resolve({ status, stdout, stderr }));
  });
const clean = (r, ...canaries) => canaries.forEach((c) => assert.ok(!r.stdout.includes(c) && !r.stderr.includes(c), 'canary printed'));

test('stripe key: accepted exits 0, rejected 1, restricted-without-permission 2, never printed', async () => {
  const ok = await run('verify-stripe-key.js', { API_MEDUSA_STRIPE_API_KEY: GOOD });
  assert.equal(ok.status, 0);
  clean(ok, GOOD);
  const bad = await run('verify-stripe-key.js', { API_MEDUSA_STRIPE_API_KEY: BAD });
  assert.equal(bad.status, 1);
  clean(bad, BAD);
  const np = await run('verify-stripe-key.js', { API_MEDUSA_STRIPE_API_KEY: NOPERM });
  assert.equal(np.status, 2);
  clean(np, NOPERM);
});

test('stripe key: missing or malformed exits 1; unreachable and non-loopback override exit 2', async () => {
  assert.equal((await run('verify-stripe-key.js', {})).status, 1);
  assert.equal((await run('verify-stripe-key.js', { API_MEDUSA_STRIPE_API_KEY: 'not-a-key' })).status, 1);
  assert.equal((await run('verify-stripe-key.js', { API_MEDUSA_STRIPE_API_KEY: GOOD, THONNAS_VERIFY_BASE_URL: 'http://127.0.0.1:1' })).status, 2);
  assert.equal((await run('verify-stripe-key.js', { API_MEDUSA_STRIPE_API_KEY: GOOD, THONNAS_VERIFY_BASE_URL: 'http://example.invalid:9' })).status, 2);
});

const os = require('os');
const lanIp = Object.values(os.networkInterfaces()).flat().find((i) => i && i.family === 'IPv4' && !i.internal)?.address;
test('base-url override to a non-loopback address is never contacted (token stays home)', { skip: lanIp ? false : 'no non-loopback interface' }, async () => {
  let hits = 0;
  const other = http.createServer((req, res) => {
    hits += 1;
    res.statusCode = 200;
    res.end('{}');
  });
  await new Promise((r) => other.listen(0, '0.0.0.0', r));
  try {
    const r = await run('verify-stripe-key.js', { API_MEDUSA_STRIPE_API_KEY: GOOD, THONNAS_VERIFY_BASE_URL: `http://${lanIp}:${other.address().port}` });
    assert.equal(r.status, 2);
    assert.equal(hits, 0, 'request reached a non-loopback host');
    // positive control: the same server IS reached through the loopback address, so the counter works
    await run('verify-stripe-key.js', { API_MEDUSA_STRIPE_API_KEY: GOOD, THONNAS_VERIFY_BASE_URL: `http://127.0.0.1:${other.address().port}` });
    assert.equal(hits, 1);
  } finally {
    await new Promise((r) => other.close(r));
  }
});

test('stripe webhook secret: shape only', async () => {
  const good = 'whsec_CANARYwebhook0123456789abcdef';
  const r = await run('verify-stripe-webhook-secret.js', { API_MEDUSA_STRIPE_WEBHOOK_SECRET: good });
  assert.equal(r.status, 2);
  clean(r, good);
  assert.equal((await run('verify-stripe-webhook-secret.js', { API_MEDUSA_STRIPE_WEBHOOK_SECRET: 'nope' })).status, 1);
  assert.equal((await run('verify-stripe-webhook-secret.js', {})).status, 1);
});

const p8 = () => {
  const { privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  return privateKey.export({ type: 'pkcs8', format: 'pem' });
};
const apple = (over = {}) => ({
  API_MEDUSA_APPLE_IAP_ISSUER_ID: '57246542-96fe-1a63-e053-0824d011072a',
  API_MEDUSA_APPLE_IAP_KEY_ID: 'ABC123DEFG',
  API_MEDUSA_APPLE_IAP_BUNDLE_ID: 'com.example.app',
  API_MEDUSA_APPLE_IAP_PRIVATE_KEY: p8(),
  ...over,
});

test('apple iap: well-formed exits 2 and the key body is never printed; each malformed part exits 1', async () => {
  const env = apple();
  const body = env.API_MEDUSA_APPLE_IAP_PRIVATE_KEY.split('\n')[1];
  const r = await run('verify-apple-iap.js', env);
  assert.equal(r.status, 2, r.stdout);
  clean(r, body);
  for (const bad of [{ API_MEDUSA_APPLE_IAP_ISSUER_ID: 'x' }, { API_MEDUSA_APPLE_IAP_KEY_ID: 'short' }, { API_MEDUSA_APPLE_IAP_BUNDLE_ID: 'nodots' }, { API_MEDUSA_APPLE_IAP_PRIVATE_KEY: '-----BEGIN PRIVATE KEY-----\nCANARYBADKEY\n-----END PRIVATE KEY-----' }, { API_MEDUSA_APPLE_IAP_PRIVATE_KEY: '' }]) {
    const x = await run('verify-apple-iap.js', apple(bad));
    assert.equal(x.status, 1, JSON.stringify(Object.keys(bad)));
    clean(x, 'CANARYBADKEY');
  }
});

const play = (over = {}) => ({
  API_MEDUSA_GOOGLE_PLAY_PACKAGE_NAME: 'com.example.app',
  API_MEDUSA_GOOGLE_PLAY_SERVICE_ACCOUNT_JSON: JSON.stringify({ type: 'service_account', client_email: 'play@proj.iam.gserviceaccount.com', private_key: '-----BEGIN PRIVATE KEY-----\nCANARYPLAYKEY\n-----END PRIVATE KEY-----\n' }),
  ...over,
});

test('google play: well-formed exits 2 without printing the key; malformed exits 1', async () => {
  const r = await run('verify-google-play.js', play());
  assert.equal(r.status, 2, r.stdout);
  clean(r, 'CANARYPLAYKEY');
  for (const bad of [{ API_MEDUSA_GOOGLE_PLAY_PACKAGE_NAME: 'x' }, { API_MEDUSA_GOOGLE_PLAY_SERVICE_ACCOUNT_JSON: '{ not json CANARYPLAYKEY' }, { API_MEDUSA_GOOGLE_PLAY_SERVICE_ACCOUNT_JSON: JSON.stringify({ type: 'authorized_user' }) }, { API_MEDUSA_GOOGLE_PLAY_SERVICE_ACCOUNT_JSON: 'null' }, { API_MEDUSA_GOOGLE_PLAY_SERVICE_ACCOUNT_JSON: '0' }]) {
    const x = await run('verify-google-play.js', play(bad));
    assert.equal(x.status, 1);
    clean(x, 'CANARYPLAYKEY');
  }
});

