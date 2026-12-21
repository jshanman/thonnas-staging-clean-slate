#!/usr/bin/env node
// @intent The beacon scripts must never run `npm run build` with THONNAS_BEACON_SECRET in the environment (the build runs `npm install` and
// its lifecycle scripts). When the build output is missing this script builds it in a child process whose environment has the secret removed;
// the beacon command that follows still gets the secret from the original environment.
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const required = ['dist/bin/infra-provider.js', 'dist/beacon/app-main.js', 'dist/beacon-handler/index.js'];
const missing = () => required.filter((file) => !fs.existsSync(path.join(root, file)));

if (missing().length) {
  console.error(`[beacon] build output missing (${missing().join(', ')}); building without the beacon secret in the environment`);
  const env = { ...process.env };
  delete env.THONNAS_BEACON_SECRET;
  const built = spawnSync('npm run build', { cwd: root, env, shell: true, stdio: 'inherit' });
  if (built.status !== 0 || missing().length) {
    console.error('Beacon is not built and the automatic build failed. Run "npm run build" in components/infra-cdk (without THONNAS_BEACON_SECRET set).');
    process.exit(1);
  }
}

