import fs from 'fs-extra';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const CURRENT_DIR = __dirname;
const REPO_ROOT = path.resolve(CURRENT_DIR, '../../../..');
const CLI_ROOT = path.join(REPO_ROOT, 'components', 'cli-node-thonnas-cli');
const CLI_BIN = path.join(CLI_ROOT, 'dist', 'bin', 'thonnas.js');
const CLI_SRC = path.join(CLI_ROOT, 'src', 'bin', 'thonnas.ts');
const TEST_WORKSPACE_ROOT = path.join(__dirname, '../test-workspace');
const TEST_NAME = 'config-secrets-fixture';
const TEST_WORKSPACE = path.join(TEST_WORKSPACE_ROOT, TEST_NAME);

const SKIP_E2E = process.env.RUN_E2E_TESTS !== 'true';
const describeE2E = SKIP_E2E ? describe.skip : describe;

const CLI_INVOCATION = resolveCliInvocation();

describeE2E('E2E: config setup with contributed secrets_provider stub', () => {
  beforeEach(async () => {
    await fs.remove(TEST_WORKSPACE);
    await fs.ensureDir(TEST_WORKSPACE);
    await setupWorkspace();
  });

  it(
    'persists beta secrets via a fixture backend without AWS',
    async () => {
      await fs.writeJson(
        path.join(TEST_WORKSPACE, 'secrets-beta.json'),
        {
          beta: {
            'test-component': {
              TEST_COMPONENT_SECRET: 'beta-secret-value',
            },
          },
        },
        { spaces: 2 },
      );

      runCommand(
        CLI_INVOCATION.command,
        [...CLI_INVOCATION.baseArgs, 'config', 'setup', '--env', 'beta', '--non-interactive', '--input', './secrets-beta.json'],
        TEST_WORKSPACE,
        process.env,
      );
      runCommand(
        CLI_INVOCATION.command,
        [...CLI_INVOCATION.baseArgs, 'config', 'resolve', '--env', 'beta'],
        TEST_WORKSPACE,
        process.env,
      );

      const envFile = await fs.readFile(
        path.join(TEST_WORKSPACE, 'components', 'test-component', '.env.beta'),
        'utf-8',
      );
      expect(envFile).toContain('SECRET__TEST_COMPONENT_SECRET=beta-secret-value');
      const stored = await fs.readFile(
        path.join(TEST_WORKSPACE, 'components', 'secrets-stub', 'stored', 'beta', 'TEST_COMPONENT_SECRET'),
        'utf-8',
      );
      expect(stored.trim()).toBe('beta-secret-value');
    },
    180000,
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

async function setupWorkspace() {
  await fs.ensureDir(path.join(TEST_WORKSPACE, '.thonnas'));
  await fs.writeJson(
    path.join(TEST_WORKSPACE, 'thonnas-package.json'),
    {
      name: 'config-secrets-fixture-e2e',
      version: '1.0.0',
      thonnas: {
        package_type: 'project',
        project_type: 'monorepo',
      },
    },
    { spaces: 2 },
  );

  const stubDir = path.join(TEST_WORKSPACE, 'components', 'secrets-stub');
  await fs.ensureDir(stubDir);
  await fs.writeFile(
    path.join(stubDir, 'stub.provider.cjs'),
    `const fs = require('node:fs');
const path = require('node:path');
module.exports = {
  createSecretsProvider({ projectRoot }) {
    const root = path.join(projectRoot, 'components', 'secrets-stub', 'stored');
    return {
      id: 'secrets-stub',
      priority: 50,
      supportsEnv: (env) => env === 'beta',
      resolve: async ({ secretName, env }) => {
        try {
          return fs.readFileSync(path.join(root, env, secretName), 'utf8').trim();
        } catch {
          return undefined;
        }
      },
      store: async ({ secretName, env, value }) => {
        const dir = path.join(root, env);
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(dir, secretName), String(value));
      },
    };
  },
};
`,
    'utf-8',
  );
  await fs.writeJson(
    path.join(stubDir, 'thonnas-package.json'),
    {
      name: '@thonnas/secrets-stub',
      version: '0.0.1',
      thonnas: {
        package_type: 'component',
        key: 'secrets-stub',
        secrets_provider: {
          id: 'secrets-stub',
          module: 'stub.provider.cjs',
          export: 'createSecretsProvider',
          priority: 50,
        },
      },
    },
    { spaces: 2 },
  );

  await fs.ensureDir(path.join(TEST_WORKSPACE, 'components', 'test-component'));
  await fs.writeJson(
    path.join(TEST_WORKSPACE, 'components', 'test-component', 'thonnas-package.json'),
    {
      name: '@thonnas/test-component',
      version: '0.0.1',
      thonnas: {
        package_type: 'component',
        key: 'test-component',
        component_type: 'api',
      },
    },
    { spaces: 2 },
  );
  await fs.writeJson(
    path.join(TEST_WORKSPACE, 'components', 'test-component', 'thonnas-secrets.json'),
    {
      imports: [
        {
          name: 'TEST_COMPONENT_SECRET',
          provider: { key: 'test-component' },
          description: 'Ensure env files receive the stored secret',
        },
      ],
      exports: [
        {
          name: 'TEST_COMPONENT_SECRET',
          sourceType: 'user-provided',
          description: 'Secret tested via contributed stub backend',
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

