/**
 * E2E Test: Config Snapshot Persistence
 *
 * Tests that `thonnas config resolve` persists generated config values to a snapshot file
 * and that subsequent runs read from the snapshot (unless --regenerate is used).
 *
 * @see components/pm-thonnas/docs/features/FEAT-009/config-snapshot-persistence.tasks.md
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
const TEST_NAME = 'config-snapshot';
const TEST_WORKSPACE = path.join(TEST_WORKSPACE_ROOT, TEST_NAME);

const SKIP_E2E = process.env.RUN_E2E_TESTS !== 'true';
const describeE2E = SKIP_E2E ? describe.skip : describe;

const CLI_INVOCATION = resolveCliInvocation();

describeE2E('E2E: config snapshot persistence', () => {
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
    'creates project/config.json and component .env on first resolve and persists values',
    async () => {
      const baseEnv = {
        ...process.env,
        THONNAS_CONFIG_IMPLEMENTATION: 'config-thonnas',
      };

      // Step 1: Run config resolve to generate .env files and project config
      runCommand(
        CLI_INVOCATION.command,
        [...CLI_INVOCATION.baseArgs, 'config', 'resolve', '--env', 'development'],
        TEST_WORKSPACE,
        baseEnv,
      );

      // Generated values are persisted in project/config.json (config-thonnas convention)
      const projectConfigPath = path.join(TEST_WORKSPACE, 'project', 'config.json');
      expect(await fs.pathExists(projectConfigPath)).toBe(true);
      const projectConfig = await fs.readJson(projectConfigPath);
      expect(projectConfig.development).toBeDefined();
      expect(projectConfig.development.TEST_SDK_KEY).toBeDefined();
      expect(projectConfig.development.TEST_SDK_KEY).toMatch(/^sdk-/);

      // Component .env receives the resolved value
      const providerEnvPath = path.join(TEST_WORKSPACE, 'components', 'config-provider', '.env.development');
      expect(await fs.pathExists(providerEnvPath)).toBe(true);
      const envContent = await fs.readFile(providerEnvPath, 'utf-8');
      expect(envContent).toMatch(/TEST_SDK_KEY=sdk-[a-zA-Z0-9]+/);
    },
    60000,
  );

  it(
    'reads values from snapshot on subsequent resolve (no regeneration)',
    async () => {
      const baseEnv = {
        ...process.env,
        THONNAS_CONFIG_IMPLEMENTATION: 'config-thonnas',
      };

      // Step 1: First resolve
      runCommand(
        CLI_INVOCATION.command,
        [...CLI_INVOCATION.baseArgs, 'config', 'resolve', '--env', 'development'],
        TEST_WORKSPACE,
        baseEnv,
      );

      // Read first SDK key
      const providerEnvPath = path.join(TEST_WORKSPACE, 'components', 'config-provider', '.env.development');
      const firstEnv = await fs.readFile(providerEnvPath, 'utf-8');
      const firstKey = firstEnv.match(/TEST_SDK_KEY=([^\n]+)/)?.[1];

      // Step 2: Second resolve (should read from snapshot)
      runCommand(
        CLI_INVOCATION.command,
        [...CLI_INVOCATION.baseArgs, 'config', 'resolve', '--env', 'development'],
        TEST_WORKSPACE,
        baseEnv,
      );

      // Read second SDK key
      const secondEnv = await fs.readFile(providerEnvPath, 'utf-8');
      const secondKey = secondEnv.match(/TEST_SDK_KEY=([^\n]+)/)?.[1];

      // Verify keys are the same (read from snapshot)
      expect(secondKey).toBe(firstKey);
    },
    60000,
  );

  it(
    'regenerates all values with --regenerate all',
    async () => {
      const baseEnv = {
        ...process.env,
        THONNAS_CONFIG_IMPLEMENTATION: 'config-thonnas',
      };

      // Step 1: First resolve
      runCommand(
        CLI_INVOCATION.command,
        [...CLI_INVOCATION.baseArgs, 'config', 'resolve', '--env', 'development'],
        TEST_WORKSPACE,
        baseEnv,
      );

      // Read first SDK key
      const providerEnvPath = path.join(TEST_WORKSPACE, 'components', 'config-provider', '.env.development');
      const firstEnv = await fs.readFile(providerEnvPath, 'utf-8');
      const firstKey = firstEnv.match(/TEST_SDK_KEY=([^\n]+)/)?.[1];

      // Step 2: Resolve with --regenerate all
      runCommand(
        CLI_INVOCATION.command,
        [...CLI_INVOCATION.baseArgs, 'config', 'resolve', '--env', 'development', '--regenerate', 'all'],
        TEST_WORKSPACE,
        baseEnv,
      );

      // Read second SDK key
      const secondEnv = await fs.readFile(providerEnvPath, 'utf-8');
      const secondKey = secondEnv.match(/TEST_SDK_KEY=([^\n]+)/)?.[1];

      // Verify keys are different (regenerated)
      expect(secondKey).not.toBe(firstKey);
    },
    60000,
  );

  it(
    'regenerates only script values with --regenerate type:script',
    async () => {
      const baseEnv = {
        ...process.env,
        THONNAS_CONFIG_IMPLEMENTATION: 'config-thonnas',
      };

      // Step 1: First resolve
      runCommand(
        CLI_INVOCATION.command,
        [...CLI_INVOCATION.baseArgs, 'config', 'resolve', '--env', 'development'],
        TEST_WORKSPACE,
        baseEnv,
      );

      // Read first SDK key
      const providerEnvPath = path.join(TEST_WORKSPACE, 'components', 'config-provider', '.env.development');
      const firstEnv = await fs.readFile(providerEnvPath, 'utf-8');
      const firstKey = firstEnv.match(/TEST_SDK_KEY=([^\n]+)/)?.[1];

      // Step 2: Resolve with --regenerate type:script
      runCommand(
        CLI_INVOCATION.command,
        [...CLI_INVOCATION.baseArgs, 'config', 'resolve', '--env', 'development', '--regenerate', 'type:script'],
        TEST_WORKSPACE,
        baseEnv,
      );

      // Read second SDK key
      const secondEnv = await fs.readFile(providerEnvPath, 'utf-8');
      const secondKey = secondEnv.match(/TEST_SDK_KEY=([^\n]+)/)?.[1];

      // Verify script key was regenerated
      expect(secondKey).not.toBe(firstKey);
    },
    60000,
  );

  it(
    'shows help with --regenerate help',
    async () => {
      const baseEnv = {
        ...process.env,
        THONNAS_CONFIG_IMPLEMENTATION: 'config-thonnas',
      };

      const result = runCommandCapture(
        CLI_INVOCATION.command,
        [...CLI_INVOCATION.baseArgs, 'config', 'resolve', '--env', 'development', '--regenerate', 'help'],
        TEST_WORKSPACE,
        baseEnv,
      );

      expect(result.status).toBe(0);
      const output = result.stdout.toString();

      // Verify help content
      expect(output).toContain('Available regenerate filters');
      expect(output).toContain('type:<name>');
      expect(output).toContain('randomString, uuid, script');
      expect(output).toContain('component:<key>');
      expect(output).toContain('key:<pattern>');
    },
    60000,
  );

  it(
    'shows dry-run preview with --regenerate all --dry-run',
    async () => {
      const baseEnv = {
        ...process.env,
        THONNAS_CONFIG_IMPLEMENTATION: 'config-thonnas',
      };

      // First resolve to create snapshot
      runCommand(
        CLI_INVOCATION.command,
        [...CLI_INVOCATION.baseArgs, 'config', 'resolve', '--env', 'development'],
        TEST_WORKSPACE,
        baseEnv,
      );

      // Read first SDK key
      const providerEnvPath = path.join(TEST_WORKSPACE, 'components', 'config-provider', '.env.development');
      const beforeEnv = await fs.readFile(providerEnvPath, 'utf-8');
      const beforeKey = beforeEnv.match(/TEST_SDK_KEY=([^\n]+)/)?.[1];

      // Dry-run regenerate all
      const result = runCommandCapture(
        CLI_INVOCATION.command,
        [...CLI_INVOCATION.baseArgs, 'config', 'resolve', '--env', 'development', '--regenerate', 'all', '--dry-run'],
        TEST_WORKSPACE,
        baseEnv,
      );

      expect(result.status).toBe(0);
      const output = result.stdout.toString();

      // Verify dry-run output
      expect(output).toContain('Would regenerate');
      expect(output).toContain('TEST_SDK_KEY');
      expect(output).toContain('script');
      expect(output).toContain('would be regenerated');

      // Verify no actual changes were made (SDK key unchanged)
      const afterEnv = await fs.readFile(providerEnvPath, 'utf-8');
      const afterKey = afterEnv.match(/TEST_SDK_KEY=([^\n]+)/)?.[1];
      expect(afterKey).toBe(beforeKey);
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
      name: 'config-snapshot-e2e',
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

  // Create a provider component that exports generated values
  await createProviderComponent();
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

function resolveCliInvocation() {
  if (fs.existsSync(CLI_BIN)) {
    return { command: 'node', baseArgs: [CLI_BIN] };
  }
  return { command: 'npx', baseArgs: ['ts-node', CLI_SRC] };
}

