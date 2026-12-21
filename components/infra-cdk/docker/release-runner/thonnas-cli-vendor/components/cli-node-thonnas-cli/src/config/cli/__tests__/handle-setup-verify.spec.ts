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



// @intent AC-3.3: setup offers to run verify after a value is entered; failure never discards the value
async function setupVerifyProject(withVerify: boolean) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'config-setup-verify-'));
  const pkg = path.join(root, 'components', 'infra-cdk');
  await writeJson(path.join(pkg, 'thonnas-package.json'), {
    name: '@thonnas/infra-cdk',
    version: '0.0.1',
    thonnas: { package_type: 'component', key: 'infra-cdk', component_type: 'infra' },
  });
  await fs.mkdir(path.join(pkg, 'scripts'), { recursive: true });
  await fs.writeFile(
    path.join(pkg, 'scripts', 'verify.js'),
    "if (process.env.MY_KEY==='good'){console.log('key accepted');process.exit(0);}console.log('key rejected: '+process.env.MY_KEY);process.exit(1);",
  );
  await writeJson(path.join(pkg, 'thonnas-secrets.json'), {
    imports: [],
    exports: [{ name: 'MY_KEY', sourceType: 'user-provided', required: true, ...(withVerify ? { verify: 'scripts/verify.js' } : {}) }],
  });
  await writeJson(path.join(root, 'components', 'infra-docker', 'thonnas-package.json'), {
    name: '@thonnas/infra-docker',
    version: '0.0.1',
    thonnas: {
      package_type: 'component',
      key: 'infra-docker',
      secrets_provider: { id: 'docker-secrets', module: 'scripts/config/dockerSecrets.provider.js', export: 'createSecretsProvider', priority: 200 },
    },
  });
  const dest = path.join(root, 'components', 'infra-docker', 'scripts', 'config', 'dockerSecrets.provider.js');
  await fs.mkdir(path.dirname(dest), { recursive: true });
  await fs.writeFile(dest, dockerProviderSource, 'utf8');
  return root;
}

describe('handleSetup post-entry verify', () => {
  let root: string | null = null;
  let logSpy: ReturnType<typeof jest.spyOn>;
  const printed = () => logSpy.mock.calls.map((c: unknown[]) => String(c[0])).join('\n');
  const storedValue = async () =>
    (await fs.readFile(path.join(root!, 'components', 'infra-docker', 'secrets', 'development', 'MY_KEY'), 'utf8')).trim();
  const answers = (list: string[]) => jest.fn((_m: string) => Promise.resolve(list.shift() ?? ''));

  beforeEach(() => {
    logSpy = jest.spyOn(console, 'log').mockImplementation(() => undefined);
  });
  afterEach(async () => {
    logSpy.mockRestore();
    if (root) {
      await fs.rm(root, { recursive: true, force: true });
      root = null;
    }
  });

  it('offers verify, asks for trust, runs it and reports pass', async () => {
    root = await setupVerifyProject(true);
    // value, run verify?, trust?
    const prompt = answers(['good', '', 'y']);
    await handleSetup({ projectRoot: root, environments: ['development'], skipResolve: true, prompt });
    expect(printed()).toContain('key accepted');
    expect(await storedValue()).toBe('good');
    expect(prompt).toHaveBeenCalledTimes(3);
  });

  it('on failure the user can retry with a new value', async () => {
    root = await setupVerifyProject(true);
    // value, run?, trust?, retry?, new value
    const prompt = answers(['bad', '', 'y', 'r', 'good']);
    await handleSetup({ projectRoot: root, environments: ['development'], skipResolve: true, prompt });
    expect(printed()).toContain('[fail]');
    expect(printed()).toContain('key accepted');
    expect(await storedValue()).toBe('good');
  });

  it('on failure the user can continue and the entered value is kept', async () => {
    root = await setupVerifyProject(true);
    const prompt = answers(['bad', '', 'y', '']);
    const result = await handleSetup({ projectRoot: root, environments: ['development'], skipResolve: true, prompt });
    expect(result.success).toBe(true);
    expect(await storedValue()).toBe('bad');
  });

  it('never prints the secret from a failing script', async () => {
    root = await setupVerifyProject(true);
    await handleSetup({ projectRoot: root, environments: ['development'], skipResolve: true, prompt: answers(['bad', '', 'y', '']) });
    expect(printed()).toContain('key rejected: ***');
    expect(printed()).not.toContain('rejected: bad');
  });

  it('does not run an untrusted script when the user declines trust', async () => {
    root = await setupVerifyProject(true);
    await handleSetup({ projectRoot: root, environments: ['development'], skipResolve: true, prompt: answers(['good', '', 'n']) });
    expect(printed()).toContain('not trusted');
    expect(printed()).not.toContain('key accepted');
    expect(await storedValue()).toBe('good');
  });

  it('lets the user skip verify', async () => {
    root = await setupVerifyProject(true);
    const prompt = answers(['good', 'n']);
    await handleSetup({ projectRoot: root, environments: ['development'], skipResolve: true, prompt });
    expect(prompt).toHaveBeenCalledTimes(2);
    expect(printed()).not.toContain('key accepted');
  });

  it('never runs verify when non-interactive (input file), and says how to check later', async () => {
    root = await setupVerifyProject(true);
    await fs.writeFile(path.join(root, 'input.json'), JSON.stringify({ development: { 'infra-cdk': { MY_KEY: 'good' } } }));
    await handleSetup({ projectRoot: root, environments: ['development'], skipResolve: true, nonInteractive: true, inputFile: 'input.json' });
    expect(printed()).toContain('config doctor');
    expect(printed()).not.toContain('key accepted');
  });

  it('behaves as before for entries without verify', async () => {
    root = await setupVerifyProject(false);
    const prompt = answers(['good']);
    await handleSetup({ projectRoot: root, environments: ['development'], skipResolve: true, prompt });
    expect(prompt).toHaveBeenCalledTimes(1);
    expect(await storedValue()).toBe('good');
  });
});

