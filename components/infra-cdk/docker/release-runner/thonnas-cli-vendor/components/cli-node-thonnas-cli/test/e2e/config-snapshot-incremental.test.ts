/**
 * E2E Test: Config Snapshot Incremental Resolution
 *
 * Tests that `thonnas config resolve` correctly handles incremental updates when
 * new components/modules are added to an existing project:
 * - Existing generated values are read from snapshot (unchanged)
 * - New components/exports generate fresh values
 * - Snapshot is updated with both old and new values
 *
 * This simulates the real-world workflow where a developer:
 * 1. Initializes a project with some components
 * 2. Runs config resolve (creates snapshot)
 * 3. Installs additional modules
 * 4. Runs config resolve again (should preserve existing values, add new ones)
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
const TEST_NAME = 'config-snapshot-incremental';
const TEST_WORKSPACE = path.join(TEST_WORKSPACE_ROOT, TEST_NAME);

const SKIP_E2E = process.env.RUN_E2E_TESTS !== 'true';
const describeE2E = SKIP_E2E ? describe.skip : describe;

const CLI_INVOCATION = resolveCliInvocation();

describeE2E('E2E: config snapshot incremental resolution', () => {
  beforeEach(async () => {
    await fs.remove(TEST_WORKSPACE);
    await fs.ensureDir(TEST_WORKSPACE);
    await setupInitialWorkspace();
  });

  afterEach(() => {
    console.log(`\n📁 Workspace preserved: ${TEST_WORKSPACE}`);
    console.log(`   Clean up: rm -rf ${path.relative(REPO_ROOT, TEST_WORKSPACE)}\n`);
  });

  it(
    'preserves existing values and generates new values when components are added',
    async () => {
      const baseEnv = {
        ...process.env,
        THONNAS_CONFIG_IMPLEMENTATION: 'config-thonnas',
      };

      // =====================================================
      // PHASE 1: Initial resolve with first component
      // =====================================================
      runCommand(
        CLI_INVOCATION.command,
        [...CLI_INVOCATION.baseArgs, 'config', 'resolve', '--env', 'development'],
        TEST_WORKSPACE,
        baseEnv,
      );

      // Capture the initial generated values
      const component1EnvPath = path.join(TEST_WORKSPACE, 'components', 'component-alpha', '.env.development');
      const initialEnv = await fs.readFile(component1EnvPath, 'utf-8');
      const initialAlphaKey = initialEnv.match(/ALPHA_API_KEY=([^\n]+)/)?.[1];

      expect(initialAlphaKey).toBeDefined();
      expect(initialAlphaKey).toMatch(/^key-/);

      // Generated values are persisted in project/config.json
      const projectConfigPath = path.join(TEST_WORKSPACE, 'project', 'config.json');
      expect(await fs.pathExists(projectConfigPath)).toBe(true);
      const initialProjectConfig = await fs.readJson(projectConfigPath);
      expect(initialProjectConfig.development?.ALPHA_API_KEY).toBeDefined();
      expect(initialProjectConfig.development.ALPHA_API_KEY).toMatch(/^key-/);

      // =====================================================
      // PHASE 2: Add a new component (simulating module install)
      // =====================================================
      await addNewComponent();

      // =====================================================
      // PHASE 3: Run resolve again WITHOUT --regenerate
      // =====================================================
      runCommand(
        CLI_INVOCATION.command,
        [...CLI_INVOCATION.baseArgs, 'config', 'resolve', '--env', 'development'],
        TEST_WORKSPACE,
        baseEnv,
      );

      // =====================================================
      // VERIFY: Existing values preserved
      // =====================================================
      const afterEnv = await fs.readFile(component1EnvPath, 'utf-8');
      const afterAlphaKey = afterEnv.match(/ALPHA_API_KEY=([^\n]+)/)?.[1];

      expect(afterAlphaKey).toBe(initialAlphaKey); // Should be unchanged!

      // =====================================================
      // VERIFY: New values generated for new component
      // =====================================================
      const component2EnvPath = path.join(TEST_WORKSPACE, 'components', 'component-beta', '.env.development');
      expect(await fs.pathExists(component2EnvPath)).toBe(true);

      const newComponentEnv = await fs.readFile(component2EnvPath, 'utf-8');
      const betaKey = newComponentEnv.match(/BETA_API_KEY=([^\n]+)/)?.[1];

      expect(betaKey).toBeDefined();
      expect(betaKey).toMatch(/^key-/);
      expect(betaKey).not.toBe(initialAlphaKey); // Should be different from alpha

      // =====================================================
      // VERIFY: project/config.json has both preserved and new values
      // =====================================================
      const updatedProjectConfig = await fs.readJson(projectConfigPath);
      expect(updatedProjectConfig.development?.ALPHA_API_KEY).toBe(initialAlphaKey);
      expect(updatedProjectConfig.development?.BETA_API_KEY).toBe(betaKey);
    },
    60000,
  );

  it(
    'handles multiple incremental additions correctly',
    async () => {
      const baseEnv = {
        ...process.env,
        THONNAS_CONFIG_IMPLEMENTATION: 'config-thonnas',
      };
      const projectConfigPath = path.join(TEST_WORKSPACE, 'project', 'config.json');

      // =====================================================
      // Round 1: Initial component
      // =====================================================
      runCommand(
        CLI_INVOCATION.command,
        [...CLI_INVOCATION.baseArgs, 'config', 'resolve', '--env', 'development'],
        TEST_WORKSPACE,
        baseEnv,
      );

      const config1 = await fs.readJson(projectConfigPath);
      const alphaKey = config1.development?.ALPHA_API_KEY;
      expect(alphaKey).toBeDefined();
      expect(alphaKey).toMatch(/^key-/);

      // =====================================================
      // Round 2: Add component-beta
      // =====================================================
      await addNewComponent();

      runCommand(
        CLI_INVOCATION.command,
        [...CLI_INVOCATION.baseArgs, 'config', 'resolve', '--env', 'development'],
        TEST_WORKSPACE,
        baseEnv,
      );

      const config2 = await fs.readJson(projectConfigPath);
      expect(config2.development?.ALPHA_API_KEY).toBe(alphaKey);
      expect(config2.development?.BETA_API_KEY).toBeDefined();
      const betaKey = config2.development.BETA_API_KEY;

      // =====================================================
      // Round 3: Add component-gamma
      // =====================================================
      await addThirdComponent();

      runCommand(
        CLI_INVOCATION.command,
        [...CLI_INVOCATION.baseArgs, 'config', 'resolve', '--env', 'development'],
        TEST_WORKSPACE,
        baseEnv,
      );

      const config3 = await fs.readJson(projectConfigPath);
      expect(config3.development?.ALPHA_API_KEY).toBe(alphaKey);
      expect(config3.development?.BETA_API_KEY).toBe(betaKey);
      expect(config3.development?.GAMMA_API_KEY).toBeDefined();
      expect(config3.development.GAMMA_API_KEY).toMatch(/^key-/);
    },
    90000,
  );

  it(
    'preserves values even when new component imports from existing component',
    async () => {
      const baseEnv = {
        ...process.env,
        THONNAS_CONFIG_IMPLEMENTATION: 'config-thonnas',
      };

      // Initial resolve
      runCommand(
        CLI_INVOCATION.command,
        [...CLI_INVOCATION.baseArgs, 'config', 'resolve', '--env', 'development'],
        TEST_WORKSPACE,
        baseEnv,
      );

      const component1EnvPath = path.join(TEST_WORKSPACE, 'components', 'component-alpha', '.env.development');
      const initialEnv = await fs.readFile(component1EnvPath, 'utf-8');
      const initialAlphaKey = initialEnv.match(/ALPHA_API_KEY=([^\n]+)/)?.[1];

      // Add a component that IMPORTS from component-alpha
      await addImportingComponent();

      // Resolve again
      runCommand(
        CLI_INVOCATION.command,
        [...CLI_INVOCATION.baseArgs, 'config', 'resolve', '--env', 'development'],
        TEST_WORKSPACE,
        baseEnv,
      );

      // Verify original value unchanged
      const afterEnv = await fs.readFile(component1EnvPath, 'utf-8');
      const afterAlphaKey = afterEnv.match(/ALPHA_API_KEY=([^\n]+)/)?.[1];
      expect(afterAlphaKey).toBe(initialAlphaKey);

      // Verify importing component received the same value
      const importerEnvPath = path.join(TEST_WORKSPACE, 'components', 'component-importer', '.env.development');
      const importerEnv = await fs.readFile(importerEnvPath, 'utf-8');
      expect(importerEnv).toContain(`ALPHA_API_KEY=${initialAlphaKey}`);
    },
    60000,
  );

  it(
    'only regenerates specified components when using --regenerate component:<key>',
    async () => {
      const baseEnv = {
        ...process.env,
        THONNAS_CONFIG_IMPLEMENTATION: 'config-thonnas',
      };

      // Setup with two components
      await addNewComponent();

      // Initial resolve
      runCommand(
        CLI_INVOCATION.command,
        [...CLI_INVOCATION.baseArgs, 'config', 'resolve', '--env', 'development'],
        TEST_WORKSPACE,
        baseEnv,
      );

      const projectConfigPath = path.join(TEST_WORKSPACE, 'project', 'config.json');
      const initialConfig = await fs.readJson(projectConfigPath);
      const initialAlphaKey = initialConfig.development?.ALPHA_API_KEY;
      const initialBetaKey = initialConfig.development?.BETA_API_KEY;

      // Regenerate only component-beta
      runCommand(
        CLI_INVOCATION.command,
        [
          ...CLI_INVOCATION.baseArgs,
          'config',
          'resolve',
          '--env',
          'development',
          '--regenerate',
          'component:component-beta',
        ],
        TEST_WORKSPACE,
        baseEnv,
      );

      const afterConfig = await fs.readJson(projectConfigPath);

      // Alpha should be unchanged
      expect(afterConfig.development?.ALPHA_API_KEY).toBe(initialAlphaKey);

      // Beta should be regenerated (different value)
      expect(afterConfig.development?.BETA_API_KEY).not.toBe(initialBetaKey);
    },
    60000,
  );
});

// =============================================================================
// Helper Functions
// =============================================================================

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

async function setupInitialWorkspace() {
  await fs.ensureDir(path.join(TEST_WORKSPACE, '.thonnas'));
  // Create root thonnas-package.json
  await fs.writeJson(
    path.join(TEST_WORKSPACE, 'thonnas-package.json'),
    {
      name: 'config-snapshot-incremental-e2e',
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

  // Create initial component (component-alpha)
  await createComponentAlpha();
}

async function createComponentAlpha() {
  const componentDir = path.join(TEST_WORKSPACE, 'components', 'component-alpha');
  await fs.ensureDir(componentDir);

  await fs.writeJson(
    path.join(componentDir, 'thonnas-package.json'),
    {
      name: '@thonnas/component-alpha',
      version: '0.0.1',
      thonnas: {
        package_type: 'component',
        key: 'component-alpha',
        component_type: 'api',
      },
    },
    { spaces: 2 },
  );

  // Create scripts directory with key generator
  const scriptsDir = path.join(componentDir, 'scripts');
  await fs.ensureDir(scriptsDir);
  await fs.writeFile(
    path.join(scriptsDir, 'generate-key.js'),
    `const crypto = require('crypto');
const chars = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
let key = 'key-';
for (let i = 0; i < 16; i++) {
  key += chars[Math.floor(Math.random() * chars.length)];
}
process.stdout.write(key);
`,
  );

  await fs.writeJson(
    path.join(componentDir, 'thonnas-config.json'),
    {
      imports: [],
      exports: [
        {
          name: 'ALPHA_API_KEY',
          description: 'Generated API key for component alpha',
          sourceType: 'generated',
          generator: {
            type: 'script',
            script: 'scripts/generate-key.js',
          },
        },
      ],
    },
    { spaces: 2 },
  );
}

async function addNewComponent() {
  const componentDir = path.join(TEST_WORKSPACE, 'components', 'component-beta');
  await fs.ensureDir(componentDir);

  await fs.writeJson(
    path.join(componentDir, 'thonnas-package.json'),
    {
      name: '@thonnas/component-beta',
      version: '0.0.1',
      thonnas: {
        package_type: 'component',
        key: 'component-beta',
        component_type: 'api',
      },
    },
    { spaces: 2 },
  );

  const scriptsDir = path.join(componentDir, 'scripts');
  await fs.ensureDir(scriptsDir);
  await fs.writeFile(
    path.join(scriptsDir, 'generate-key.js'),
    `const crypto = require('crypto');
const chars = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
let key = 'key-';
for (let i = 0; i < 16; i++) {
  key += chars[Math.floor(Math.random() * chars.length)];
}
process.stdout.write(key);
`,
  );

  await fs.writeJson(
    path.join(componentDir, 'thonnas-config.json'),
    {
      imports: [],
      exports: [
        {
          name: 'BETA_API_KEY',
          description: 'Generated API key for component beta',
          sourceType: 'generated',
          generator: {
            type: 'script',
            script: 'scripts/generate-key.js',
          },
        },
      ],
    },
    { spaces: 2 },
  );
}

async function addThirdComponent() {
  const componentDir = path.join(TEST_WORKSPACE, 'components', 'component-gamma');
  await fs.ensureDir(componentDir);

  await fs.writeJson(
    path.join(componentDir, 'thonnas-package.json'),
    {
      name: '@thonnas/component-gamma',
      version: '0.0.1',
      thonnas: {
        package_type: 'component',
        key: 'component-gamma',
        component_type: 'api',
      },
    },
    { spaces: 2 },
  );

  const scriptsDir = path.join(componentDir, 'scripts');
  await fs.ensureDir(scriptsDir);
  await fs.writeFile(
    path.join(scriptsDir, 'generate-key.js'),
    `const crypto = require('crypto');
const chars = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
let key = 'key-';
for (let i = 0; i < 16; i++) {
  key += chars[Math.floor(Math.random() * chars.length)];
}
process.stdout.write(key);
`,
  );

  await fs.writeJson(
    path.join(componentDir, 'thonnas-config.json'),
    {
      imports: [],
      exports: [
        {
          name: 'GAMMA_API_KEY',
          description: 'Generated API key for component gamma',
          sourceType: 'generated',
          generator: {
            type: 'script',
            script: 'scripts/generate-key.js',
          },
        },
      ],
    },
    { spaces: 2 },
  );
}

async function addImportingComponent() {
  const componentDir = path.join(TEST_WORKSPACE, 'components', 'component-importer');
  await fs.ensureDir(componentDir);

  await fs.writeJson(
    path.join(componentDir, 'thonnas-package.json'),
    {
      name: '@thonnas/component-importer',
      version: '0.0.1',
      thonnas: {
        package_type: 'component',
        key: 'component-importer',
        component_type: 'api',
      },
    },
    { spaces: 2 },
  );

  // This component imports from component-alpha
  await fs.writeJson(
    path.join(componentDir, 'thonnas-config.json'),
    {
      imports: [
        {
          name: 'ALPHA_API_KEY',
          provider: { key: 'component-alpha' },
          description: 'Import API key from component alpha',
        },
      ],
      exports: [],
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

