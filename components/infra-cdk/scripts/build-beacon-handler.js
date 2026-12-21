#!/usr/bin/env node
// @intent FEAT-010: bundle the beacon Lambda (src/beacon/lambda-entry.ts) into dist/beacon-handler/index.js (the CDK asset directory).
// AWS SDK v3 is provided by the Node 22 Lambda runtime, so it stays external.
const path = require('node:path');
const { buildSync } = require('esbuild');

const root = path.resolve(__dirname, '..');
buildSync({
  entryPoints: [path.join(root, 'src', 'beacon', 'lambda-entry.ts')],
  outfile: path.join(root, 'dist', 'beacon-handler', 'index.js'),
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'cjs',
  external: ['@aws-sdk/*'],
  logLevel: 'info',
});

