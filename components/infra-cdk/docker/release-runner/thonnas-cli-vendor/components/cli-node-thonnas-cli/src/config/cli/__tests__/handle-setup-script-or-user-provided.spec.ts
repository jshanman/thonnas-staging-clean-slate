import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';
import { handleSetup } from '../handlers';

jest.mock('../../resolution/resolution-engine', () => ({
  resolveProject: jest.fn(() => Promise.resolve({ environments: [], outputDir: '/tmp/out' })),
}));

const writeJson = async (filePath: string, data: unknown) => {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, JSON.stringify(data, null, 2));
};

const dockerProviderSource = `
  const fs = require('node:fs/promises');
  const path = require('node:path');
  const ensureDir = async (dir) => fs.mkdir(dir, { recursive: true });
  const readFileIfExists = async (filePath) => {
    try { return await fs.readFile(filePath, 'utf-8'); } catch { return undefined; }
  };
  module.exports.createSecretsProvider = ({ projectRoot }) => {
    const secretsDir = path.join(projectRoot, 'components', 'infra-docker', 'secrets');
    return {
      id: 'docker-secrets',
      priority: 200,
      supportsEnv: () => true,
      async resolve({ secretName, env }) {
        const envDir = path.join(secretsDir, env ?? 'development');
        const scoped = await readFileIfExists(path.join(envDir, secretName));
        if (scoped) return scoped.trim();
        return undefined;
      },
      async store({ secretName, env, value }) {
        const envDir = path.join(secretsDir, env ?? 'development');
        await ensureDir(envDir);
        await fs.writeFile(path.join(envDir, secretName), value, 'utf-8');
      },
    };
  };
`;

async function setupProject(scriptBody: string) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'config-setup-script-or-user-'));
  await writeJson(path.join(root, 'components', 'infra-cdk', 'thonnas-package.json'), {
    name: '@thonnas/infra-cdk',
    version: '0.0.1',
    thonnas: { package_type: 'component', key: 'infra-cdk', component_type: 'infra' },
  });
  await fs.mkdir(path.join(root, 'components', 'infra-cdk', 'scripts', 'config'), { recursive: true });
  await fs.writeFile(
    path.join(root, 'components', 'infra-cdk', 'scripts', 'config', 'read-aws-credentials.js'),
    scriptBody,
    'utf8',
  );
  await writeJson(path.join(root, 'components', 'infra-cdk', 'thonnas-secrets.json'), {
    imports: [],
    exports: [
      {
        name: 'AWS_ACCESS_KEY_ID',
        sourceType: { type: 'script-or-user-provided', script: 'scripts/config/read-aws-credentials.js' },
        required: true,
        cloneTo: ['AWS_ACCESS_KEY_ID'],
      },
      {
        name: 'AWS_SECRET_ACCESS_KEY',
        sourceType: { type: 'script-or-user-provided', script: 'scripts/config/read-aws-credentials.js' },
        required: true,
      },
    ],
  });
  const dockerProviderDest = path.join(
    root,
    'components',
    'infra-docker',
    'scripts',
    'config',
    'dockerSecrets.provider.js',
  );
  await fs.mkdir(path.dirname(dockerProviderDest), { recursive: true });
  await writeJson(path.join(root, 'components', 'infra-docker', 'thonnas-package.json'), {
    name: '@thonnas/infra-docker',
    version: '0.0.1',
    thonnas: {
      package_type: 'component',
      key: 'infra-docker',
      secrets_provider: {
        id: 'docker-secrets',
        module: 'scripts/config/dockerSecrets.provider.js',
        export: 'createSecretsProvider',
        priority: 200,
      },
    },
  });
  await fs.writeFile(dockerProviderDest, dockerProviderSource, 'utf8');
  return root;
}

describe('handleSetup script-or-user-provided', () => {
  let root: string | null = null;
  const savedEnv: Record<string, string | undefined> = {};
  const envNames = ['AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY', 'SECRET__AWS_ACCESS_KEY_ID', 'SECRET__AWS_SECRET_ACCESS_KEY'];

  beforeEach(() => {
    for (const name of envNames) {
      savedEnv[name] = process.env[name];
      delete process.env[name];
    }
  });

  afterEach(async () => {
    for (const name of envNames) {
      if (savedEnv[name] === undefined) delete process.env[name];
      else process.env[name] = savedEnv[name];
    }
    if (root) {
      await fs.rm(root, { recursive: true, force: true });
      root = null;
    }
  });

  it('stores script values without prompting', async () => {
    root = await setupProject(
      'process.stdout.write(JSON.stringify({ AWS_ACCESS_KEY_ID: "AKIATEST", AWS_SECRET_ACCESS_KEY: "secret-from-script" }));',
    );
    const prompt = jest.fn((_msg: string) => Promise.resolve('should-not-run'));
    const result = await handleSetup({
      projectRoot: root,
      environments: ['development'],
      skipResolve: true,
      prompt: prompt as (message: string) => Promise<string>,
    });
    expect(result.success).toBe(true);
    expect(prompt).not.toHaveBeenCalled();
    const id = await fs.readFile(
      path.join(root, 'components', 'infra-docker', 'secrets', 'development', 'AWS_ACCESS_KEY_ID'),
      'utf8',
    );
    const secret = await fs.readFile(
      path.join(root, 'components', 'infra-docker', 'secrets', 'development', 'AWS_SECRET_ACCESS_KEY'),
      'utf8',
    );
    expect(id.trim()).toBe('AKIATEST');
    expect(secret.trim()).toBe('secret-from-script');
    const envFile = await fs.readFile(
      path.join(root, 'components', 'infra-cdk', '.env.development'),
      'utf8',
    );
    expect(envFile).toContain('SECRET__AWS_ACCESS_KEY_ID=AKIATEST');
    expect(envFile).toContain('AWS_ACCESS_KEY_ID=AKIATEST');
    expect(envFile).toContain('SECRET__AWS_SECRET_ACCESS_KEY=secret-from-script');
  });

  it('prompts when the script returns no value', async () => {
    root = await setupProject('process.stdout.write("{}");');
    const prompt = jest.fn((_msg: string) => Promise.resolve('typed-in'));
    const result = await handleSetup({
      projectRoot: root,
      environments: ['development'],
      skipResolve: true,
      prompt: prompt as (message: string) => Promise<string>,
    });
    expect(result.success).toBe(true);
    expect(prompt).toHaveBeenCalled();
    const id = await fs.readFile(
      path.join(root, 'components', 'infra-docker', 'secrets', 'development', 'AWS_ACCESS_KEY_ID'),
      'utf8',
    );
    expect(id.trim()).toBe('typed-in');
  });
});

