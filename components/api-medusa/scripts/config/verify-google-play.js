'use strict';

// @intent Offline structural check of the Google Play package name and the Play Developer API service-account JSON. Never contacts Google, so
// well-formed values exit 2, never 0. The private key is never printed.
const { envValue, invalid, unverified, run } = require('./verify-common');

run(async () => {
  const pkg = envValue('API_MEDUSA_GOOGLE_PLAY_PACKAGE_NAME');
  const raw = envValue('API_MEDUSA_GOOGLE_PLAY_SERVICE_ACCOUNT_JSON');
  const problems = [];
  if (!/^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$/.test(pkg)) problems.push('package name is not a valid Android application id');
  let json;
  try {
    json = JSON.parse(raw);
  } catch {
    problems.push('service-account value is not valid JSON');
  }
  if (json !== undefined && (typeof json !== 'object' || json === null)) {
    problems.push('service-account value is not a JSON object');
    json = undefined;
  }
  if (json) {
    if (json.type !== 'service_account') problems.push('service-account JSON has the wrong type');
    if (typeof json.client_email !== 'string' || !/@[^@\s]+\.iam\.gserviceaccount\.com$/.test(json.client_email)) problems.push('service-account JSON has no valid client_email');
    if (typeof json.private_key !== 'string' || !/BEGIN [A-Z ]*PRIVATE KEY/.test(json.private_key)) problems.push('service-account JSON has no private_key');
  }
  if (problems.length) invalid(problems.join('; '));
  unverified(`the Play values (service account ${json.client_email}) are well formed; they were not tested against Google`);
});

