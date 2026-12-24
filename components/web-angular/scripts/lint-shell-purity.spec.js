const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const { lintShellPurity } = require('./lint-shell-purity');

// @intent Create isolated shell lint fixtures for script tests.
function withFixture(callback) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'web-angular-shell-lint-'));

  try {
    fs.mkdirSync(path.join(root, 'src', 'app', 'bootstrap'), { recursive: true });
    fs.mkdirSync(path.join(root, 'src', 'app', 'modules', 'tm-example'), { recursive: true });
    return callback(root);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

test('passes when shell code is module agnostic', () => withFixture((root) => {
  fs.writeFileSync(path.join(root, 'src', 'app', 'app.component.ts'), "import { Component } from '@angular/core';\n");
  fs.writeFileSync(path.join(root, 'src', 'app', 'app.component.html'), '<router-outlet />\n');
  fs.writeFileSync(path.join(root, 'src', 'app', 'bootstrap', 'installed-modules.ts'), "import '../modules/tm-example';\n");
  fs.writeFileSync(path.join(root, 'src', 'app', 'modules', 'tm-example', 'index.ts'), "export const ok = true;\n");

  assert.deepEqual(lintShellPurity({ projectRoot: root }), []);
}));

test('fails when shell TypeScript imports a concrete module', () => withFixture((root) => {
  fs.writeFileSync(path.join(root, 'src', 'app', 'app.component.ts'), "import { ExampleService } from './modules/tm-example';\n");

  const violations = lintShellPurity({ projectRoot: root });

  assert.equal(violations.length, 1);
  assert.match(violations[0], /imports a concrete tm-\* module/);
}));

test('fails when shell HTML names a concrete module', () => withFixture((root) => {
  fs.writeFileSync(path.join(root, 'src', 'app', 'app.component.html'), '<span>tm-example</span>\n');

  const violations = lintShellPurity({ projectRoot: root });

  assert.equal(violations.length, 1);
  assert.match(violations[0], /names a concrete tm-\* module/);
}));

