/**
 * Tests for generate-module-configs.js
 *
 * Run with: node --test scripts/generate-module-configs.spec.js
 * Or: npm run test:scripts
 */
const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert');
const fs = require('fs/promises');
const path = require('path');
const os = require('os');

const { ModuleConfigGenerator } = require('./generate-module-configs.js');

describe('ModuleConfigGenerator', () => {
  describe('environmentKeyFromModuleName', () => {
    it('should derive key from module folder name', () => {
      const generator = new ModuleConfigGenerator(__dirname);
      assert.strictEqual(generator.environmentKeyFromModuleName('tm-user'), 'user');
      assert.strictEqual(
        generator.environmentKeyFromModuleName('tm-feature-flags'),
        'featureFlags'
      );
      assert.strictEqual(
        generator.environmentKeyFromModuleName('tm-my-custom-module'),
        'myCustomModule'
      );
      assert.strictEqual(
        generator.environmentKeyFromModuleName('tm-api-client'),
        'apiClient'
      );
    });
  });

  describe('fieldNameFromImportPath', () => {
    it('should use the last path segment as the generated field name', () => {
      const generator = new ModuleConfigGenerator(__dirname);
      assert.strictEqual(generator.fieldNameFromImportPath('auth.apiBaseUrl'), 'apiBaseUrl');
      assert.strictEqual(generator.fieldNameFromImportPath('clientKey'), 'clientKey');
      assert.strictEqual(generator.fieldNameFromImportPath(''), 'value');
    });
  });

  describe('inferType', () => {
    it('should infer number from numeric value', () => {
      const generator = new ModuleConfigGenerator(__dirname);
      assert.strictEqual(generator.inferType(42, 'foo'), 'number');
    });

    it('should infer boolean from boolean value', () => {
      const generator = new ModuleConfigGenerator(__dirname);
      assert.strictEqual(generator.inferType(true, 'foo'), 'boolean');
      assert.strictEqual(generator.inferType(false, 'bar'), 'boolean');
    });

    it('should infer string from string value', () => {
      const generator = new ModuleConfigGenerator(__dirname);
      assert.strictEqual(generator.inferType('hello', 'foo'), 'string');
    });

    it('should infer number from field name containing "port" or "timeout"', () => {
      const generator = new ModuleConfigGenerator(__dirname);
      assert.strictEqual(generator.inferType(undefined, 'serverPort'), 'number');
      assert.strictEqual(generator.inferType(undefined, 'apiTimeout'), 'number');
    });

    it('should infer boolean from common boolean field name patterns', () => {
      const generator = new ModuleConfigGenerator(__dirname);
      assert.strictEqual(generator.inferType(undefined, 'featureEnabled'), 'boolean');
      assert.strictEqual(generator.inferType(undefined, 'useSsl'), 'boolean');
      assert.strictEqual(generator.inferType(undefined, 'isActive'), 'boolean');
    });

    it('should default to string for unknown patterns', () => {
      const generator = new ModuleConfigGenerator(__dirname);
      assert.strictEqual(generator.inferType(undefined, 'apiUrl'), 'string');
      assert.strictEqual(generator.inferType(undefined, null), 'string');
    });
  });

  describe('getDefaultForImport', () => {
    it('should return value from nested config path', () => {
      const generator = new ModuleConfigGenerator(__dirname);
      const thonnasConfig = {
        config: {
          default: {
            auth: {
              apiBaseUrl: 'http://localhost:3000'
            }
          }
        }
      };
      const imp = { path: 'auth.apiBaseUrl' };
      assert.strictEqual(generator.getDefaultForImport(imp, thonnasConfig), 'http://localhost:3000');
    });

    it('should return undefined for missing path or config.default', () => {
      const generator = new ModuleConfigGenerator(__dirname);
      assert.strictEqual(generator.getDefaultForImport({}, { config: { default: { foo: 'bar' } } }), undefined);
      assert.strictEqual(generator.getDefaultForImport({ path: 'foo' }, { config: {} }), undefined);
    });
  });

  describe('extractModuleConfig', () => {
    it('should extract config from module folder name and import path', () => {
      const generator = new ModuleConfigGenerator(__dirname);
      const thonnasConfig = {
        config: {
          default: {
            clientId: 'test-client',
            apiTimeout: 30
          }
        },
        imports: [
          { name: 'API_HOST', path: 'apiBaseUrl' }
        ]
      };

      const result = generator.extractModuleConfig('tm-user', thonnasConfig);

      assert.strictEqual(result.moduleName, 'tm-user');
      assert.strictEqual(result.configKey, 'user');
      assert.strictEqual(result.envVars[0].fieldName, 'apiBaseUrl');
      assert.strictEqual(result.defaults.clientId, 'test-client');
    });

    it('should map env-named exports with selfImportPath to env readers', () => {
      const generator = new ModuleConfigGenerator(__dirname);
      const result = generator.extractModuleConfig('tm-google-analytics', {
        config: { default: { measurementId: '', requireConsent: true } },
        exports: [
          { name: 'ANALYTICS_FRONTEND_MEASUREMENT_ID', selfImportPath: 'measurementId' },
          { name: 'ANALYTICS_FRONTEND_REQUIRE_CONSENT', selfImportPath: 'requireConsent' }
        ]
      });

      assert.strictEqual(result.configKey, 'googleAnalytics');
      assert.deepStrictEqual(result.envVars.map((e) => [e.name, e.fieldName, e.type]), [
        ['ANALYTICS_FRONTEND_MEASUREMENT_ID', 'measurementId', 'string'],
        ['ANALYTICS_FRONTEND_REQUIRE_CONSENT', 'requireConsent', 'boolean']
      ]);
    });

    it('should return null if no imports and no defaults', () => {
      const generator = new ModuleConfigGenerator(__dirname);
      assert.strictEqual(generator.extractModuleConfig('tm-empty', {}), null);
    });
  });

  describe('serializeDefault', () => {
    it('should serialize values for generated TS output', () => {
      const generator = new ModuleConfigGenerator(__dirname);
      assert.strictEqual(generator.serializeDefault('hello', 'string'), "'hello'");
      assert.strictEqual(generator.serializeDefault(42, 'number'), '42');
      assert.strictEqual(generator.serializeDefault(true, 'boolean'), 'true');
      assert.strictEqual(generator.serializeDefault(undefined, 'string'), "''");
    });
  });
});

describe('ModuleConfigGenerator Integration', () => {
  let tmpDir;
  let generator;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'module-config-test-'));
    const srcDir = path.join(tmpDir, 'src');
    const modulesDir = path.join(srcDir, 'app', 'modules');
    const environmentsDir = path.join(srcDir, 'environments');

    await fs.mkdir(modulesDir, { recursive: true });
    await fs.mkdir(environmentsDir, { recursive: true });

    generator = new ModuleConfigGenerator(path.join(tmpDir, 'scripts'));
  });

  afterEach(async () => {
    if (tmpDir) {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('should scan modules and derive environment keys from folder names', async () => {
    const testModuleDir = path.join(generator.modulesDir, 'tm-test-module');
    await fs.mkdir(testModuleDir, { recursive: true });
    await fs.writeFile(
      path.join(testModuleDir, 'thonnas-config.json'),
      JSON.stringify({
        config: {
          default: {
            apiTimeout: 30
          }
        },
        imports: [
          { name: 'TEST_API_URL', path: 'apiUrl' }
        ]
      })
    );

    const configs = await generator.scanModuleConfigs();

    assert.strictEqual(configs.length, 1);
    assert.strictEqual(configs[0].moduleName, 'tm-test-module');
    assert.strictEqual(configs[0].configKey, 'testModule');
  });

  it('should handle multiple modules with distinct derived keys', async () => {
    const authDir = path.join(generator.modulesDir, 'tm-auth');
    await fs.mkdir(authDir, { recursive: true });
    await fs.writeFile(
      path.join(authDir, 'thonnas-config.json'),
      JSON.stringify({
        imports: [{ name: 'AUTH_URL', path: 'authUrl' }]
      })
    );

    const userDir = path.join(generator.modulesDir, 'tm-user');
    await fs.mkdir(userDir, { recursive: true });
    await fs.writeFile(
      path.join(userDir, 'thonnas-config.json'),
      JSON.stringify({
        imports: [{ name: 'USER_URL', path: 'apiBaseUrl' }]
      })
    );

    const configs = await generator.scanModuleConfigs();

    assert.strictEqual(configs.length, 2);
    const configKeys = configs.map(c => c.configKey).sort();
    assert.deepStrictEqual(configKeys, ['auth', 'user']);
  });
});

