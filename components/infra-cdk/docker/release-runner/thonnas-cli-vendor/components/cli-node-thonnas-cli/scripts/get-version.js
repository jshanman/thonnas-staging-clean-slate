#!/usr/bin/env node
// @intent Output this component's version from thonnas-package.json or package.json for config-thonnas export
const fs = require('node:fs');
const path = require('node:path');

const componentDir = process.env.THONNAS_COMPONENT_DIR || path.resolve(__dirname, '..');
for (const file of ['thonnas-package.json', 'package.json']) {
  const p = path.join(componentDir, file);
  if (fs.existsSync(p)) {
    try {
      const data = JSON.parse(fs.readFileSync(p, 'utf-8'));
      const v = data.version;
      if (v != null) {
        process.stdout.write(String(v));
        process.exit(0);
      }
    } catch (_) { /* try next */ }
  }
}
console.error('Error: version not found in thonnas-package.json or package.json');
process.exit(1);

