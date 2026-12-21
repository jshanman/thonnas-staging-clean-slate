'use strict';

/**
 * Minimal lint checker for patch-merge-verify fixtures.
 * Exits non-zero when merged content still contains LINT_FAIL_MARKER.
 */

const fs = require('fs');

const filePath = process.argv[2];
if (!filePath) {
  console.error('usage: node lint-file.js <file>');
  process.exit(2);
}

const content = fs.readFileSync(filePath, 'utf8');
if (content.includes('LINT_FAIL_MARKER')) {
  console.error(`${filePath}: LINT_FAIL_MARKER present — merge must fix lint before apply`);
  process.exit(1);
}

if (!content.includes('export class AppModule')) {
  console.error(`${filePath}: missing AppModule export`);
  process.exit(1);
}

process.exit(0);

