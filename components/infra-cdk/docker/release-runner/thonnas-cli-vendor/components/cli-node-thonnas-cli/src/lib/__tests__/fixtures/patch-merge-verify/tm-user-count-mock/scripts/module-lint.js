'use strict';

const fs = require('fs');

const filePath = process.argv[2];
if (!filePath) {
  process.exit(2);
}

const content = fs.readFileSync(filePath, 'utf8');
if (content.includes('MODULE_LINT_FAIL')) {
  console.error('module lint failed');
  process.exit(1);
}

process.exit(0);

