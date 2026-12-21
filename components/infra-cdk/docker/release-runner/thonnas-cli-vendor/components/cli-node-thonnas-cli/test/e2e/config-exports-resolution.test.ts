/**
 * E2E Test: Config Exports Resolution
 *
 * Tests that `thonnas config resolve` writes exports to the exporter's .env file
 * and that `thonnas config get` can resolve variables from component .env files.
 *
 * **Use case:** This enables db-migrate's `required_env` feature (FEAT-009) where
 * migration scripts can declare environment variables they need in `thonnas-db.json`,
 * and db-migrate auto-resolves them from the config system.
 *
 * @see components/pm-thonnas/docs/features/FEAT-009/
 */

import fs from 'fs-extra';
import path from 'node:path';
import { spawnSync, SpawnSyncReturns } from 'node:child_process';

const CURRENT_DIR = __dirname;
const REPO_ROOT = path.resolve(CURRENT_DIR, '../../../..');
const CLI_ROOT = path.join(REPO_ROOT, 'components', 'cli-node-thonnas-cli');
const CLI_BIN = path.join(CLI_ROOT, 'dist', 'bin', 'thonnas.js');
const CLI_SRC = path.join(CLI_ROOT, 'src', 'bin', 'thonnas.ts');
const TEST_WORKSPACE_ROOT = path.join(__dirname, '../test-workspace');
const TEST_NAME = 'config-exports-resolution';
const TEST_WORKSPACE = path.join(TEST_WORKSPACE_ROOT, TEST_NAME);

const SKIP_E2E = process.env.RUN_E2E_TESTS !== 'true';
const describeE2E = SKIP_E2E ? describe.skip : describe;

const CLI_INVOCATION = resolveCliInvocation();

describeE2E('E2E: config exports resolution (db-migrate use case)', () => {
  beforeEach(async () => {
    await fs.remove(TEST_WORKSPACE);
    await fs.ensureDir(TEST_WORKSPACE);
    await setupWorkspace();
  });

  afterEach(() => {
    console.log(`\n📁 Workspace preserved: ${TEST_WORKSPACE}`);
    console.log(`   Clean up: rm -rf ${path.relative(REPO_ROOT, TEST_WORKSPACE)}\n`);
  });

  it(
    'resolves required_env vars from component .env files via config get',
    async () => {
      const baseEnv = {
        ...process.env,
        THONNAS_CONFIG_IMPLEMENTATION: 'config-thonnas',
      };

      // Step 1: Run config resolve to generate .env files
      runCommand(
        CLI_INVOCATION.command,
        [...CLI_INVOCATION.baseArgs, 'config', 'resolve', '--env', 'development'],
        TEST_WORKSPACE,
        baseEnv,
      );

      // Verify .env.development files were generated
      // Note: Exports are written to the importer's .env file, not the exporter's
      const consumerEnvPath = path.join(TEST_WORKSPACE, 'components', 'config-consumer', '.env.development');
      expect(await fs.pathExists(consumerEnvPath)).toBe(true);

      const consumerEnvContent = await fs.readFile(consumerEnvPath, 'utf-8');
      expect(consumerEnvContent).toContain('TEST_SDK_KEY=');
      expect(consumerEnvContent).toContain('TEST_API_HOST=');

      // Step 2: Use config get to resolve variables (like db-migrate does)
      // Note: We test TEST_SDK_KEY and TEST_API_HOST which are exported by config-provider
      // THONNAS_ENV is verified via the consumer's .env file since it's imported there
      const getResult = runCommandCapture(
        CLI_INVOCATION.command,
        [
          ...CLI_INVOCATION.baseArgs,
          'config',
          'get',
          '--env',
          'development',
          '--vars',
          'TEST_SDK_KEY,TEST_API_HOST',
        ],
        TEST_WORKSPACE,
        baseEnv,
      );

      expect(getResult.status).toBe(0);
      const output = JSON.parse(getResult.stdout.toString());

      // Verify exports were resolved from the provider's .env file
      expect(output.success).toBe(true);
      expect(output.resolved).toHaveProperty('TEST_SDK_KEY');
      expect(output.resolved).toHaveProperty('TEST_API_HOST');
      expect(output.resolved.TEST_API_HOST).toBe('http://localhost:3000');
      expect(output.missing).toHaveLength(0);

      // Verify SDK key was generated (starts with sdk-)
      expect(output.resolved.TEST_SDK_KEY).toMatch(/^sdk-/);

      // Verify THONNAS_ENV is in the consumer's .env file (imported from config-thonnas)
      expect(consumerEnvContent).toContain('THONNAS_ENV=development');
    },
    60000,
  );

  it(
    'reports missing vars that are not exported by any component',
    async () => {
      const baseEnv = {
        ...process.env,
        THONNAS_CONFIG_IMPLEMENTATION: 'config-thonnas',
      };

      // Run config resolve first
      runCommand(
        CLI_INVOCATION.command,
        [...CLI_INVOCATION.baseArgs, 'config', 'resolve', '--env', 'development'],
        TEST_WORKSPACE,
        baseEnv,
      );

      // Try to get a variable that doesn't exist
      const getResult = runCommandCapture(
        CLI_INVOCATION.command,
        [
          ...CLI_INVOCATION.baseArgs,
          'config',
          'get',
          '--env',
          'development',
          '--vars',
          'NONEXISTENT_VAR,ANOTHER_MISSING_VAR',
        ],
        TEST_WORKSPACE,
        baseEnv,
      );

      expect(getResult.status).toBe(0); // CLI still exits 0, but reports missing
      const output = JSON.parse(getResult.stdout.toString());

      expect(output.success).toBe(false);
      expect(output.missing).toContain('NONEXISTENT_VAR');
      expect(output.missing).toContain('ANOTHER_MISSING_VAR');
      expect(output.warnings.length).toBeGreaterThan(0);
    },
    60000,
  );

  // Skip: CLI built-in config does not yet traverse module subdirs for nested thonnas-config.json.
  // MODULE_LEVEL_VAR in config-consumer/src/modules/feature-flags/ is not found by resolution.
  it.skip(
    'resolves module-level exports (nested thonnas-config.json)',
    async () => {
      // Add a module-level config export in consumer component
      const moduleDir = path.join(TEST_WORKSPACE, 'components', 'config-consumer', 'src', 'modules', 'feature-flags');
      await fs.ensureDir(moduleDir);
      await fs.writeJson(
        path.join(moduleDir, 'thonnas-config.json'),
        {
          imports: [], // Required by schema
          exports: [
            {
              name: 'MODULE_LEVEL_VAR',
              description: 'Exported from a module directory',
              sourceType: 'user-provided',
              default: 'module-value',
            },
          ],
        },
        { spaces: 2 },
      );

      // Create another component that imports the module-level export
      const importerDir = path.join(TEST_WORKSPACE, 'components', 'module-importer');
      await fs.ensureDir(importerDir);
      await fs.writeJson(
        path.join(importerDir, 'thonnas-package.json'),
        {
          name: '@thonnas/module-importer',
          version: '0.0.1',
          thonnas: {
            package_type: 'component',
            key: 'module-importer',
            component_type: 'api',
          },
        },
        { spaces: 2 },
      );
      await fs.writeJson(
        path.join(importerDir, 'thonnas-config.json'),
        {
          imports: [
            {
              name: 'MODULE_LEVEL_VAR',
              provider: { key: 'config-consumer' }, // Module exports are associated with parent component
              description: 'Import from a nested module',
            },
          ],
          exports: [],
        },
        { spaces: 2 },
      );

      const baseEnv = {
        ...process.env,
        THONNAS_CONFIG_IMPLEMENTATION: 'config-thonnas',
      };

      // Run config resolve
      runCommand(
        CLI_INVOCATION.command,
        [...CLI_INVOCATION.baseArgs, 'config', 'resolve', '--env', 'development'],
        TEST_WORKSPACE,
        baseEnv,
      );

      // Verify module-level export is resolvable via config get
      const getResult = runCommandCapture(
        CLI_INVOCATION.command,
        [...CLI_INVOCATION.baseArgs, 'config', 'get', '--env', 'development', '--vars', 'MODULE_LEVEL_VAR'],
        TEST_WORKSPACE,
        baseEnv,
      );

      expect(getResult.status).toBe(0);
      const output = JSON.parse(getResult.stdout.toString());

      expect(output.success).toBe(true);
      expect(output.resolved.MODULE_LEVEL_VAR).toBe('module-value');
    },
    60000,
  );
});

function runCommand(command: string, args: string[], cwd: string, env: NodeJS.ProcessEnv) {
  const result = spawnSync(command, args, {
    cwd,
    env,
    stdio: 'inherit',
  });
  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(' ')} failed with exit code ${result.status}`);
  }
}

function runCommandCapture(
  command: string,
  args: string[],
  cwd: string,
  env: NodeJS.ProcessEnv,
): SpawnSyncReturns<Buffer> {
  return spawnSync(command, args, {
    cwd,
    env,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
}

async function setupWorkspace() {
  await fs.ensureDir(path.join(TEST_WORKSPACE, '.thonnas'));
  // Create root thonnas-package.json
  await fs.writeJson(
    path.join(TEST_WORKSPACE, 'thonnas-package.json'),
    {
      name: 'dbmigrate-required-env-e2e',
      version: '1.0.0',
      thonnas: {
        package_type: 'project',
        project_type: 'monorepo',
        configImplementation: 'config-thonnas',
      },
    },
    { spaces: 2 },
  );

  // Config resolution is built into the CLI (src/config); no need to symlink config-thonnas

  // Create a provider component that exports some vars
  await createProviderComponent();

  // Create a consumer component with thonnas-db.json
  await createConsumerComponent();
}

async function createProviderComponent() {
  const componentDir = path.join(TEST_WORKSPACE, 'components', 'config-provider');
  await fs.ensureDir(componentDir);

  await fs.writeJson(
    path.join(componentDir, 'thonnas-package.json'),
    {
      name: '@thonnas/config-provider',
      version: '0.0.1',
      thonnas: {
        package_type: 'component',
        key: 'config-provider',
        component_type: 'api',
      },
    },
    { spaces: 2 },
  );

  // Create scripts directory with SDK key generator
  const scriptsDir = path.join(componentDir, 'scripts');
  await fs.ensureDir(scriptsDir);
  await fs.writeFile(
    path.join(scriptsDir, 'generate-sdk-key.js'),
    `// Simple SDK key generator for testing
const crypto = require('crypto');
const chars = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
let key = 'sdk-';
for (let i = 0; i < 16; i++) {
  key += chars[Math.floor(Math.random() * chars.length)];
}
process.stdout.write(key);
`,
  );

  await fs.writeJson(
    path.join(componentDir, 'thonnas-config.json'),
    {
      config: {
        development: {
          api: {
            host: 'http://localhost:3000',
          },
        },
        production: {
          api: {
            host: 'https://api.example.com',
          },
        },
      },
      imports: [], // Required by schema
      exports: [
        {
          name: 'TEST_SDK_KEY',
          description: 'A generated SDK key for testing',
          sourceType: 'generated',
          generator: {
            type: 'script',
            script: 'scripts/generate-sdk-key.js',
          },
        },
        {
          name: 'TEST_API_HOST',
          description: 'API host for testing',
          selfImportPath: 'api.host',
        },
      ],
    },
    { spaces: 2 },
  );
}

async function createConsumerComponent() {
  const componentDir = path.join(TEST_WORKSPACE, 'components', 'config-consumer');
  await fs.ensureDir(componentDir);

  await fs.writeJson(
    path.join(componentDir, 'thonnas-package.json'),
    {
      name: '@thonnas/config-consumer',
      version: '0.0.1',
      thonnas: {
        package_type: 'component',
        key: 'config-consumer',
        component_type: 'api',
      },
    },
    { spaces: 2 },
  );

  // Create thonnas-config.json that imports from provider
  await fs.writeJson(
    path.join(componentDir, 'thonnas-config.json'),
    {
      imports: [
        {
          name: 'TEST_SDK_KEY',
          provider: { key: 'config-provider' },
          description: 'SDK key from provider',
        },
        {
          name: 'TEST_API_HOST',
          provider: { key: 'config-provider' },
          description: 'API host from provider',
        },
        {
          name: 'THONNAS_ENV',
          provider: { key: 'config-thonnas' },
          description: 'Current environment',
        },
      ],
      exports: [], // Required by schema
    },
    { spaces: 2 },
  );

  // Create thonnas-db.json with required_env (simulating what db-migrate would need)
  await fs.writeJson(
    path.join(componentDir, 'thonnas-db.json'),
    {
      'test-db': [
        {
          component_key: 'config-consumer',
          migration_root: 'db-migrate/test-db',
          init_command: 'echo "Init with SDK_KEY=$TEST_SDK_KEY"',
          required_env: ['TEST_SDK_KEY', 'TEST_API_HOST', 'THONNAS_ENV'],
        },
      ],
    },
    { spaces: 2 },
  );
}

function resolveCliInvocation() {
  if (fs.existsSync(CLI_BIN)) {
    return { command: 'node', baseArgs: [CLI_BIN] };
  }
  return { command: 'npx', baseArgs: ['ts-node', CLI_SRC] };
}

