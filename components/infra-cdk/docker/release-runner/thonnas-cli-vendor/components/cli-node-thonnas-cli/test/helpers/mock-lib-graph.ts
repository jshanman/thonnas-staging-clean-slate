import * as fs from 'fs-extra';
import * as path from 'path';

export const MOCK_CORE_KEY = 'mock-core';
export const MOCK_PROVIDER_KEY = 'mock-provider';
export const MOCK_CORE_NAME = '@thonnas/mock-core';
export const MOCK_PROVIDER_NAME = '@thonnas/mock-provider';
export const MOCK_DEFAULT_MODEL = 'mock-1';

// @intent Write a fake @thonnas/mock-core package tree for CLI sibling-install tests
export async function writeMockCorePackage(dir: string): Promise<void> {
  await fs.ensureDir(path.join(dir, 'dist'));
  await fs.writeJson(path.join(dir, 'package.json'), {
    name: MOCK_CORE_NAME,
    version: '1.0.0',
    main: 'dist/index.js',
  });
  await fs.writeJson(path.join(dir, 'thonnas-package.json'), {
    name: MOCK_CORE_NAME,
    version: '1.0.0',
    thonnas: { key: MOCK_CORE_KEY, package_type: 'lib' },
  });
  await fs.writeFile(
    path.join(dir, 'dist', 'index.js'),
    "module.exports = { marker: 'core' };\n",
  );
}

// @intent Write a fake provider that requires @thonnas/mock-core (no nested node_modules)
export async function writeMockProviderPackage(dir: string): Promise<void> {
  await fs.ensureDir(path.join(dir, 'dist'));
  await fs.writeJson(path.join(dir, 'package.json'), {
    name: MOCK_PROVIDER_NAME,
    version: '1.0.0',
    main: 'dist/runtime.js',
    dependencies: { [MOCK_CORE_NAME]: '^1.0.0' },
  });
  await fs.writeJson(path.join(dir, 'thonnas-package.json'), {
    name: MOCK_PROVIDER_NAME,
    version: '1.0.0',
    dependencies: { [MOCK_CORE_NAME]: '^1.0.0' },
    thonnas: {
      key: MOCK_PROVIDER_KEY,
      package_type: 'lib',
      lib_type: 'ai-provider',
      ai_provider: { default_model: MOCK_DEFAULT_MODEL, runtime_entry: 'dist/runtime.js' },
    },
  });
  await fs.writeFile(
    path.join(dir, 'dist', 'runtime.js'),
    [
      `const core = require('${MOCK_CORE_NAME}');`,
      'function factory(opts) {',
      '  opts = opts || {};',
      '  return {',
      `    defaultModel: opts.model || '${MOCK_DEFAULT_MODEL}',`,
      '    coreMarker: core.marker,',
      '    isAvailable: async () => true,',
      '    merge: async () => ({ ok: true, mergedContent: core.marker }),',
      '  };',
      '}',
      'module.exports = factory;',
      'module.exports.default = factory;',
      '',
    ].join('\n'),
  );
}

