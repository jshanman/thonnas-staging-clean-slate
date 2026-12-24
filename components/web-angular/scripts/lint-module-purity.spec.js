const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const { lintModulePurity } = require('./lint-module-purity');

// @intent Create isolated module lint fixtures for script tests.
function withFixture(callback) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'web-angular-module-lint-'));

  try {
    fs.mkdirSync(path.join(root, 'src', 'app', 'modules'), { recursive: true });
    return callback(root);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

// @intent Write a minimal module manifest and source file for lint fixtures.
function writeModule(root, moduleName, manifest, source = '') {
  const moduleRoot = path.join(root, 'src', 'app', 'modules', moduleName);
  fs.mkdirSync(moduleRoot, { recursive: true });
  fs.writeFileSync(path.join(moduleRoot, 'thonnas-package.json'), JSON.stringify({
    name: `@thonnas/${moduleName}`,
    version: '0.1.0',
    dependencies: {},
    optionalDependencies: {},
    ...manifest
  }, null, 2));
  fs.writeFileSync(path.join(moduleRoot, 'index.ts'), source);
}

test('allows imports from declared dependencies', () => withFixture((root) => {
  writeModule(root, 'tm-shared', {});
  writeModule(root, 'tm-orders', {
    dependencies: { '@thonnas/tm-shared': '^0.1.0' }
  }, "import { SharedService } from '../tm-shared';\n");

  assert.deepEqual(lintModulePurity({ projectRoot: root }), []);
}));

test('allows imports from declared optional dependencies', () => withFixture((root) => {
  writeModule(root, 'tm-analytics', {});
  writeModule(root, 'tm-reports', {
    optionalDependencies: { '@thonnas/tm-analytics': '^0.1.0' }
  }, "import { AnalyticsService } from '@thonnas/tm-analytics';\n");

  assert.deepEqual(lintModulePurity({ projectRoot: root }), []);
}));

test('fails when a module imports another module without declaration', () => withFixture((root) => {
  writeModule(root, 'tm-shared', {});
  writeModule(root, 'tm-orders', {}, "import { SharedService } from '../tm-shared';\n");

  const violations = lintModulePurity({ projectRoot: root });

  assert.equal(violations.length, 1);
  assert.match(violations[0], /tm-orders.*imports tm-shared/);
}));

