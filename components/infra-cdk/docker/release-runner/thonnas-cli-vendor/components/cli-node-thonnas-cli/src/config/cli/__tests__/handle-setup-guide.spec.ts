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


async function setupGuideProject(withGuide: boolean) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'config-setup-guide-'));
  const pkg = path.join(root, 'components', 'infra-cdk');
  await writeJson(path.join(pkg, 'thonnas-package.json'), {
    name: '@thonnas/infra-cdk',
    version: '0.0.1',
    thonnas: { package_type: 'component', key: 'infra-cdk', component_type: 'infra' },
  });
  await fs.mkdir(path.join(pkg, 'docs', 'guides'), { recursive: true });
  await fs.writeFile(path.join(pkg, 'docs', 'guides', 'key.md'), '---\nsummary: Create an access key\n---\n# Key\n\nSTEP-ONE-TEXT', 'utf8');
  await writeJson(path.join(pkg, 'thonnas-secrets.json'), {
    imports: [],
    exports: [
      {
        name: 'MY_KEY',
        sourceType: 'user-provided',
        required: true,
        ...(withGuide ? { guide: 'docs/guides/key.md' } : {}),
      },
    ],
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

describe('handleSetup guide surfacing', () => {
  let root: string | null = null;
  let logSpy: ReturnType<typeof jest.spyOn>;
  const printed = () => logSpy.mock.calls.map((c: unknown[]) => String(c[0])).join('\n');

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

  it('shows the guide path and summary before prompting', async () => {
    root = await setupGuideProject(true);
    const prompt = jest.fn((_m: string) => Promise.resolve('typed'));
    const result = await handleSetup({ projectRoot: root, environments: ['development'], skipResolve: true, prompt });
    expect(result.success).toBe(true);
    expect(printed()).toContain('Guide: docs/guides/key.md — Create an access key  (type g to print the guide)');
    expect(prompt).toHaveBeenCalledTimes(1);
  });

  it('prints the guide on "g" and then accepts the value', async () => {
    root = await setupGuideProject(true);
    const answers = ['g', 'real-value'];
    const prompt = jest.fn((_m: string) => Promise.resolve(answers.shift() ?? ''));
    await handleSetup({ projectRoot: root, environments: ['development'], skipResolve: true, prompt });
    expect(printed()).toContain('STEP-ONE-TEXT');
    expect(prompt).toHaveBeenCalledTimes(2);
    const stored = await fs.readFile(path.join(root, 'components', 'infra-docker', 'secrets', 'development', 'MY_KEY'), 'utf8');
    expect(stored.trim()).toBe('real-value');
  });

  it('names the guide in non-interactive failures', async () => {
    root = await setupGuideProject(true);
    await expect(
      handleSetup({ projectRoot: root, environments: ['development'], skipResolve: true, nonInteractive: true }),
    ).rejects.toThrow(/See guide: docs\/guides\/key\.md/);
  });

  it('keeps the original message when no guide is declared', async () => {
    root = await setupGuideProject(false);
    const prompt = jest.fn((_m: string) => Promise.resolve('typed'));
    await handleSetup({ projectRoot: root, environments: ['development'], skipResolve: true, prompt });
    expect(printed()).not.toContain('Guide:');
    await fs.rm(path.join(root, 'components', 'infra-docker', 'secrets'), { recursive: true, force: true });
    await expect(
      handleSetup({ projectRoot: root, environments: ['development'], skipResolve: true, nonInteractive: true }),
    ).rejects.toThrow(/Re-run without --non-interactive or provide an input file\.$/);
  });

  it('omits the hint when the declared guide file is not readable', async () => {
    root = await setupGuideProject(true);
    await fs.rm(path.join(root, 'components', 'infra-cdk', 'docs'), { recursive: true, force: true });
    const prompt = jest.fn((_m: string) => Promise.resolve('typed'));
    await handleSetup({ projectRoot: root, environments: ['development'], skipResolve: true, prompt });
    expect(printed()).not.toContain('Guide:');
  });
});

