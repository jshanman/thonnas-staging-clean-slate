'use strict';

// Shared helpers for verify scripts. Contract: exit 0 valid, 1 invalid, 2 could not verify;
// the first stdout line is one short human message; secret values are never printed.
// Reference copy for FEAT-018 phase 6: every lib copies this file unchanged to scripts/config/verify-common.js.
const http = require('http');
const https = require('https');

const DEFAULT_TIMEOUT_MS = 25000;

// @intent Read a value from env, also accepting the SECRET__ prefixed form
function envValue(name) {
  const direct = process.env[name];
  if (direct && String(direct).trim()) return String(direct).trim();
  const prefixed = process.env[`SECRET__${name}`];
  if (prefixed && String(prefixed).trim()) return String(prefixed).trim();
  return '';
}

// @intent Verify timeout from THONNAS_VERIFY_TIMEOUT_MS, else a default under the runner's 30 s
function timeoutMs() {
  const n = Number(process.env.THONNAS_VERIFY_TIMEOUT_MS);
  return Number.isFinite(n) && n > 0 ? n : DEFAULT_TIMEOUT_MS;
}

// @intent Remove every known secret value (and its URL-encoded form) from text before it can be printed
function redact(text, values) {
  let out = String(text);
  for (const v of values || []) {
    if (!v || String(v).length < 4) continue;
    out = out.split(String(v)).join('***');
    out = out.split(encodeURIComponent(String(v))).join('***');
  }
  return out;
}

// @intent Print one message line (never secrets) and exit with the contract code
function finish(code, message) {
  process.stdout.write(`${String(message).split(/\r?\n/)[0]}\n`);
  process.exit(code);
}
const ok = (message) => finish(0, message);
const invalid = (message) => finish(1, message);
const unverified = (message) => finish(2, `Could not verify: ${message}`);

// @intent Wrap main so a crash is "could not verify" (exit 2), never "invalid" (exit 1) (design P8)
function run(main) {
  Promise.resolve()
    .then(main)
    .catch(() => unverified('unexpected error'));
}

// @intent One GET; resolves { status, body } or { error: 'timeout' | 'network' }. Header values are never logged.
// THONNAS_VERIFY_BASE_URL (tests only) replaces the origin of the URL so tests can use a local fake server.
function httpGet(url, headers = {}, timeout = timeoutMs()) {
  return new Promise((resolve) => {
    let target;
    try {
      target = new URL(url);
      const base = process.env.THONNAS_VERIFY_BASE_URL;
      if (base) {
        const b = new URL(base);
        // Test-only override: honoured for loopback hosts only, so a stray variable can never redirect a real token elsewhere.
        if (!['127.0.0.1', '[::1]', 'localhost'].includes(b.hostname)) return resolve({ error: 'network' });
        target = new URL(`${b.origin}${target.pathname}${target.search}`);
      }
    } catch {
      return resolve({ error: 'network' });
    }
    const lib = target.protocol === 'http:' ? http : https;
    const req = lib.request(
      { hostname: target.hostname, port: target.port || undefined, path: `${target.pathname}${target.search}`, method: 'GET', headers, timeout },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => resolve({ status: res.statusCode || 0, body: Buffer.concat(chunks).toString('utf8') }));
      },
    );
    req.on('timeout', () => {
      req.destroy();
      resolve({ error: 'timeout' });
    });
    req.on('error', () => resolve({ error: 'network' }));
    req.end();
  });
}

module.exports = { envValue, timeoutMs, redact, finish, ok, invalid, unverified, run, httpGet };

