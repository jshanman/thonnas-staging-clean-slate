#!/usr/bin/env node
/**
 * Run the BUILT global rulesync pass and print the result as one `RESULT:<json>` line.
 * Usage: THONNAS_GLOBAL_HOME=<temp dir> node run-global-rulesync.js '<json options>'
 *
 * Real rulesync cannot be required inside Jest (its ESM dependencies), so integration tests and the smoke
 * script run the built runner in a child process through this helper.
 */
const path = require('path');

const runnerPath = path.join(__dirname, '..', '..', 'dist', 'lib', 'ai-sync', 'rulesync-runner');
const { runGlobalRulesync } = require(runnerPath);

const options = JSON.parse(process.argv[2] || '{}');
runGlobalRulesync({ quiet: true, ...options })
  .then((result) => {
    console.log('RESULT:' + JSON.stringify(result));
  })
  .catch((error) => {
    console.error(error && error.message ? error.message : String(error));
    process.exit(1);
  });

