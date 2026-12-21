#!/usr/bin/env node
/**
 * Run the BUILT global sync (backup, manifest, cleanup) and print the result as one `RESULT:<json>` line.
 * Usage: THONNAS_GLOBAL_HOME=<temp dir> node run-global-sync.js '<json options>'
 * Options may include `yes`, `dryRun`, `check`, `targets`, `features`, `excludeLibKeys`, `verifiedFeatures`.
 */
const path = require('path');

const { runGlobalSync } = require(path.join(__dirname, '..', '..', 'dist', 'lib', 'ai-sync', 'global-sync'));

const options = JSON.parse(process.argv[2] || '{}');
runGlobalSync({ quiet: true, ...options })
  .then((result) => {
    console.log('RESULT:' + JSON.stringify(result));
  })
  .catch((error) => {
    console.error(error && error.message ? error.message : String(error));
    process.exit(1);
  });

