import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';

import { buildExportsMap, resolveRequiredEnv } from '../env-resolver';

describe('env-resolver', () => {
  let tempDir: string;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'env-resolver-test-'));
  });

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  describe('buildExportsMap', () => {
    it('should find exports from thonnas-config.json', async () => {
      // Create a component with config exports
      const componentDir = path.join(tempDir, 'components', 'test-component');
      await fs.mkdir(componentDir, { recursive: true });

      await fs.writeFile(
        path.join(componentDir, 'thonnas-package.json'),
        JSON.stringify({ name: '@thonnas/test-component', version: '0.0.0', thonnas: { key: 'test-component', package_type: 'component' } }),
      );

      await fs.writeFile(
        path.join(componentDir, 'thonnas-config.json'),
        JSON.stringify({
          exports: [
            { name: 'TEST_VAR_1', description: 'Test variable 1' },
            { name: 'TEST_VAR_2', description: 'Test variable 2' },
          ],
        }),
      );

      const exportsMap = await buildExportsMap(tempDir);

      expect(exportsMap.has('TEST_VAR_1')).toBe(true);
      expect(exportsMap.has('TEST_VAR_2')).toBe(true);
      expect(exportsMap.get('TEST_VAR_1')?.componentKey).toBe('test-component');
      expect(exportsMap.get('TEST_VAR_1')?.isSecret).toBe(false);
    });

    it('should find exports from thonnas-secrets.json with isSecret=true', async () => {
      const componentDir = path.join(tempDir, 'components', 'test-component');
      await fs.mkdir(componentDir, { recursive: true });

      await fs.writeFile(
        path.join(componentDir, 'thonnas-package.json'),
        JSON.stringify({ name: '@thonnas/test-component', version: '0.0.0', thonnas: { key: 'test-component', package_type: 'component' } }),
      );

      await fs.writeFile(
        path.join(componentDir, 'thonnas-secrets.json'),
        JSON.stringify({
          exports: [{ name: 'SECRET_VAR', description: 'A secret variable' }],
        }),
      );

      const exportsMap = await buildExportsMap(tempDir);

      expect(exportsMap.has('SECRET_VAR')).toBe(true);
      expect(exportsMap.get('SECRET_VAR')?.isSecret).toBe(true);
    });

    it('should handle multiple components', async () => {
      // Component A
      const componentA = path.join(tempDir, 'components', 'component-a');
      await fs.mkdir(componentA, { recursive: true });
      await fs.writeFile(
        path.join(componentA, 'thonnas-package.json'),
        JSON.stringify({ name: '@thonnas/component-a', version: '0.0.0', thonnas: { key: 'component-a', package_type: 'component' } }),
      );
      await fs.writeFile(
        path.join(componentA, 'thonnas-config.json'),
        JSON.stringify({ exports: [{ name: 'VAR_A' }] }),
      );

      // Component B
      const componentB = path.join(tempDir, 'components', 'component-b');
      await fs.mkdir(componentB, { recursive: true });
      await fs.writeFile(
        path.join(componentB, 'thonnas-package.json'),
        JSON.stringify({ name: '@thonnas/component-b', version: '0.0.0', thonnas: { key: 'component-b', package_type: 'component' } }),
      );
      await fs.writeFile(
        path.join(componentB, 'thonnas-config.json'),
        JSON.stringify({ exports: [{ name: 'VAR_B' }] }),
      );

      const exportsMap = await buildExportsMap(tempDir);

      expect(exportsMap.get('VAR_A')?.componentKey).toBe('component-a');
      expect(exportsMap.get('VAR_B')?.componentKey).toBe('component-b');
    });

    it('should find exports from nested module directories', async () => {
      // Create a component with a nested module that has its own config
      const componentDir = path.join(tempDir, 'components', 'web-angular');
      const moduleDir = path.join(componentDir, 'src', 'app', 'modules', 'tm-feature-flags');
      await fs.mkdir(moduleDir, { recursive: true });

      // Component-level thonnas-package.json with module_path so module configs are discovered
      await fs.writeFile(
        path.join(componentDir, 'thonnas-package.json'),
        JSON.stringify({ name: '@thonnas/web-angular', version: '0.0.0', thonnas: { key: 'web-angular', package_type: 'component', module_path: 'src/app/modules' } }),
      );

      // Module-level thonnas-config.json (no thonnas-package.json at module level)
      await fs.writeFile(
        path.join(moduleDir, 'thonnas-config.json'),
        JSON.stringify({ imports: [{ name: 'MODULE_CONFIG_VAR' }] }),
      );

      // Also add a module that exports something
      const moduleWithExport = path.join(componentDir, 'src', 'app', 'modules', 'tm-auth');
      await fs.mkdir(moduleWithExport, { recursive: true });
      await fs.writeFile(
        path.join(moduleWithExport, 'thonnas-config.json'),
        JSON.stringify({ exports: [{ name: 'AUTH_MODULE_VAR', description: 'Exported from module' }] }),
      );

      const exportsMap = await buildExportsMap(tempDir);

      // Module export should be associated with the parent component
      expect(exportsMap.has('AUTH_MODULE_VAR')).toBe(true);
      expect(exportsMap.get('AUTH_MODULE_VAR')?.componentKey).toBe('web-angular');
      // componentDir should be the component root, not the module directory
      expect(exportsMap.get('AUTH_MODULE_VAR')?.componentDir).toBe(componentDir);
    });

    it('should resolve module exports from component .env file', async () => {
      // Create a component with a nested module
      const componentDir = path.join(tempDir, 'components', 'api-nest');
      const moduleDir = path.join(componentDir, 'src', 'modules', 'tm-feature-flags');
      await fs.mkdir(moduleDir, { recursive: true });

      // Component-level thonnas-package.json with module_path so module config is discovered
      await fs.writeFile(
        path.join(componentDir, 'thonnas-package.json'),
        JSON.stringify({ name: '@thonnas/api-nest', version: '0.0.0', thonnas: { key: 'api-nest', package_type: 'component', module_path: 'src/modules' } }),
      );

      // Module-level thonnas-config.json exports a variable
      await fs.writeFile(
        path.join(moduleDir, 'thonnas-config.json'),
        JSON.stringify({ exports: [{ name: 'FEATURE_FLAGS_API_KEY' }] }),
      );

      // .env file is at component level, not module level
      await fs.writeFile(path.join(componentDir, '.env.development'), 'FEATURE_FLAGS_API_KEY=module-key-value\n');

      const result = await resolveRequiredEnv(['FEATURE_FLAGS_API_KEY'], 'development', tempDir);

      expect(result.resolved.get('FEATURE_FLAGS_API_KEY')).toBe('module-key-value');
      expect(result.missing).toHaveLength(0);
    });
  });

  describe('resolveRequiredEnv', () => {
    it('should resolve vars from process.env first', async () => {
      const originalEnv = process.env.TEST_PROCESS_VAR;
      process.env.TEST_PROCESS_VAR = 'from-process-env';

      try {
        const result = await resolveRequiredEnv(['TEST_PROCESS_VAR'], 'development', tempDir);

        expect(result.resolved.get('TEST_PROCESS_VAR')).toBe('from-process-env');
        expect(result.missing).toHaveLength(0);
      } finally {
        if (originalEnv === undefined) {
          delete process.env.TEST_PROCESS_VAR;
        } else {
          process.env.TEST_PROCESS_VAR = originalEnv;
        }
      }
    });

    it('should resolve vars from component .env files', async () => {
      // Setup component with export and .env file
      const componentDir = path.join(tempDir, 'components', 'provider-component');
      await fs.mkdir(componentDir, { recursive: true });

      await fs.writeFile(
        path.join(componentDir, 'thonnas-package.json'),
        JSON.stringify({ name: '@thonnas/provider-component', version: '0.0.0', thonnas: { key: 'provider-component', package_type: 'component' } }),
      );

      await fs.writeFile(
        path.join(componentDir, 'thonnas-config.json'),
        JSON.stringify({ exports: [{ name: 'COMPONENT_VAR' }] }),
      );

      await fs.writeFile(path.join(componentDir, '.env.development'), 'COMPONENT_VAR=from-env-file\n');

      const result = await resolveRequiredEnv(['COMPONENT_VAR'], 'development', tempDir);

      expect(result.resolved.get('COMPONENT_VAR')).toBe('from-env-file');
      expect(result.missing).toHaveLength(0);
    });

    it('should resolve secrets with SECRET__ prefix', async () => {
      const componentDir = path.join(tempDir, 'components', 'secrets-component');
      await fs.mkdir(componentDir, { recursive: true });

      await fs.writeFile(
        path.join(componentDir, 'thonnas-package.json'),
        JSON.stringify({ name: '@thonnas/secrets-component', version: '0.0.0', thonnas: { key: 'secrets-component', package_type: 'component' } }),
      );

      await fs.writeFile(
        path.join(componentDir, 'thonnas-secrets.json'),
        JSON.stringify({ exports: [{ name: 'MY_SECRET' }] }),
      );

      await fs.writeFile(path.join(componentDir, '.env.development'), 'SECRET__MY_SECRET=secret-value\n');

      const result = await resolveRequiredEnv(['MY_SECRET'], 'development', tempDir);

      expect(result.resolved.get('MY_SECRET')).toBe('secret-value');
      expect(result.missing).toHaveLength(0);
    });

    it('should report missing vars that have no exporter', async () => {
      const result = await resolveRequiredEnv(['NONEXISTENT_VAR'], 'development', tempDir);

      expect(result.resolved.has('NONEXISTENT_VAR')).toBe(false);
      expect(result.missing).toContain('NONEXISTENT_VAR');
      expect(result.warnings.length).toBeGreaterThan(0);
      expect(result.warnings[0]).toContain('not found in any component exports');
    });

    it('should warn when export exists but .env file missing value', async () => {
      const componentDir = path.join(tempDir, 'components', 'missing-env');
      await fs.mkdir(componentDir, { recursive: true });

      await fs.writeFile(
        path.join(componentDir, 'thonnas-package.json'),
        JSON.stringify({ name: '@thonnas/missing-env', version: '0.0.0', thonnas: { key: 'missing-env', package_type: 'component' } }),
      );

      await fs.writeFile(
        path.join(componentDir, 'thonnas-config.json'),
        JSON.stringify({ exports: [{ name: 'MISSING_VALUE' }] }),
      );

      // .env file exists but doesn't contain the variable
      await fs.writeFile(path.join(componentDir, '.env.development'), 'OTHER_VAR=something\n');

      const result = await resolveRequiredEnv(['MISSING_VALUE'], 'development', tempDir);

      expect(result.missing).toContain('MISSING_VALUE');
      expect(result.warnings.some((w) => w.includes("Run 'thonnas config resolve' first"))).toBe(true);
    });

    it('should use cached exports map when provided', async () => {
      const componentDir = path.join(tempDir, 'components', 'cached-component');
      await fs.mkdir(componentDir, { recursive: true });

      await fs.writeFile(
        path.join(componentDir, 'thonnas-package.json'),
        JSON.stringify({ name: '@thonnas/cached-component', version: '0.0.0', thonnas: { key: 'cached-component', package_type: 'component' } }),
      );

      await fs.writeFile(
        path.join(componentDir, 'thonnas-config.json'),
        JSON.stringify({ exports: [{ name: 'CACHED_VAR' }] }),
      );

      await fs.writeFile(path.join(componentDir, '.env.development'), 'CACHED_VAR=cached-value\n');

      // Build the map once
      const exportsMap = await buildExportsMap(tempDir);

      // Use it for multiple resolutions
      const result1 = await resolveRequiredEnv(['CACHED_VAR'], 'development', tempDir, exportsMap);
      const result2 = await resolveRequiredEnv(['CACHED_VAR'], 'development', tempDir, exportsMap);

      expect(result1.resolved.get('CACHED_VAR')).toBe('cached-value');
      expect(result2.resolved.get('CACHED_VAR')).toBe('cached-value');
    });

    it('should handle multiple required vars from different components', async () => {
      // Component A with a config var
      const componentA = path.join(tempDir, 'components', 'comp-a');
      await fs.mkdir(componentA, { recursive: true });
      await fs.writeFile(
        path.join(componentA, 'thonnas-package.json'),
        JSON.stringify({ name: '@thonnas/comp-a', version: '0.0.0', thonnas: { key: 'comp-a', package_type: 'component' } }),
      );
      await fs.writeFile(
        path.join(componentA, 'thonnas-config.json'),
        JSON.stringify({ exports: [{ name: 'VAR_FROM_A' }] }),
      );
      await fs.writeFile(path.join(componentA, '.env.development'), 'VAR_FROM_A=value-a\n');

      // Component B with a secret var
      const componentB = path.join(tempDir, 'components', 'comp-b');
      await fs.mkdir(componentB, { recursive: true });
      await fs.writeFile(
        path.join(componentB, 'thonnas-package.json'),
        JSON.stringify({ name: '@thonnas/comp-b', version: '0.0.0', thonnas: { key: 'comp-b', package_type: 'component' } }),
      );
      await fs.writeFile(
        path.join(componentB, 'thonnas-secrets.json'),
        JSON.stringify({ exports: [{ name: 'VAR_FROM_B' }] }),
      );
      await fs.writeFile(path.join(componentB, '.env.development'), 'SECRET__VAR_FROM_B=value-b\n');

      const result = await resolveRequiredEnv(['VAR_FROM_A', 'VAR_FROM_B'], 'development', tempDir);

      expect(result.resolved.get('VAR_FROM_A')).toBe('value-a');
      expect(result.resolved.get('VAR_FROM_B')).toBe('value-b');
      expect(result.missing).toHaveLength(0);
    });

    it('should handle env files without trailing newlines', async () => {
      const componentDir = path.join(tempDir, 'components', 'no-newline');
      await fs.mkdir(componentDir, { recursive: true });

      await fs.writeFile(
        path.join(componentDir, 'thonnas-package.json'),
        JSON.stringify({ name: '@thonnas/no-newline', version: '0.0.0', thonnas: { key: 'no-newline', package_type: 'component' } }),
      );

      await fs.writeFile(
        path.join(componentDir, 'thonnas-config.json'),
        JSON.stringify({ exports: [{ name: 'NO_NEWLINE_VAR' }] }),
      );

      // No trailing newline
      await fs.writeFile(path.join(componentDir, '.env.development'), 'NO_NEWLINE_VAR=no-newline-value');

      const result = await resolveRequiredEnv(['NO_NEWLINE_VAR'], 'development', tempDir);

      expect(result.resolved.get('NO_NEWLINE_VAR')).toBe('no-newline-value');
    });

    it('should skip comments in .env files', async () => {
      const componentDir = path.join(tempDir, 'components', 'with-comments');
      await fs.mkdir(componentDir, { recursive: true });

      await fs.writeFile(
        path.join(componentDir, 'thonnas-package.json'),
        JSON.stringify({ name: '@thonnas/with-comments', version: '0.0.0', thonnas: { key: 'with-comments', package_type: 'component' } }),
      );

      await fs.writeFile(
        path.join(componentDir, 'thonnas-config.json'),
        JSON.stringify({ exports: [{ name: 'COMMENT_VAR' }] }),
      );

      await fs.writeFile(
        path.join(componentDir, '.env.development'),
        '# This is a comment\nCOMMENT_VAR=actual-value\n# Another comment\n',
      );

      const result = await resolveRequiredEnv(['COMMENT_VAR'], 'development', tempDir);

      expect(result.resolved.get('COMMENT_VAR')).toBe('actual-value');
    });
  });
});

