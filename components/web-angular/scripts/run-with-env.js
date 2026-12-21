#!/usr/bin/env node
/**
 * Run beta build with THONNAS_ENV set so config:generate loads .env.beta (cross-platform).
 * Usage: node scripts/run-with-env.js <env> build:beta
 * We run config:generate first with env, then ng build directly, so prebuild does not
 * overwrite with .env.development when npm spawns the prebuild script.
 */
const { execSync } = require('child_process');
const env = process.argv[2];
const script = process.argv[3];
if (!env || !script) {
  console.error('Usage: node run-with-env.js <env> <npm-script>');
  process.exit(1);
}
process.env.THONNAS_ENV = env;
execSync('node scripts/generate-module-configs.js', { stdio: 'inherit', env: process.env });
execSync(`npx ng build --configuration=${env}`, { stdio: 'inherit', env: process.env });

