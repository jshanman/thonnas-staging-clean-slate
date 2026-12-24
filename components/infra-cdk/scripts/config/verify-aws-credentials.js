'use strict';

// @intent Verify AWS keys with sts get-caller-identity; exit 0 valid, 1 invalid, 2 unverifiable
const { envValue, runTool, finish } = require('./verify-common');

const AUTH_FAILURE = /InvalidClientTokenId|SignatureDoesNotMatch|AuthFailure|AccessDenied|ExpiredToken|UnrecognizedClient|InvalidAccessKeyId/i;

async function main() {
  const keyId = envValue('AWS_ACCESS_KEY_ID');
  const secret = envValue('AWS_SECRET_ACCESS_KEY');
  if (!keyId || !secret) {
    finish(1, 'AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY must both be set');
  }
  // @intent Pass keys only through the child environment, dropping SECRET__ duplicates and session tokens
  const env = { ...process.env, AWS_ACCESS_KEY_ID: keyId, AWS_SECRET_ACCESS_KEY: secret };
  delete env.AWS_SESSION_TOKEN;
  delete env.AWS_PROFILE;
  env.AWS_PAGER = '';
  const result = await runTool('aws', ['sts', 'get-caller-identity', '--output', 'json'], env);
  if (result.missing) finish(2, 'Could not verify: the aws CLI was not found on PATH');
  if (result.timedOut) finish(2, 'Could not verify: aws timed out (network?)');
  if (result.code === 0) {
    let arn = '';
    try {
      arn = String(JSON.parse(result.stdout).Arn || '');
    } catch {
      // fall through
    }
    if (arn) finish(0, `Authenticated as ${arn}`);
    finish(2, 'Could not verify: unexpected aws output');
  }
  if (AUTH_FAILURE.test(result.stderr)) finish(1, 'AWS rejected the credentials');
  finish(2, 'Could not verify: aws failed (network or configuration problem)');
}

main().catch(() => finish(2, 'Could not verify: unexpected error'));

