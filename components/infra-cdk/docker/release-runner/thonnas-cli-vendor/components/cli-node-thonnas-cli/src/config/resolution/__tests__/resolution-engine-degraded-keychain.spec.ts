import { afterEach, describe, expect, it, jest } from '@jest/globals';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { resolveProject } from '../resolution-engine';
import { SecretProviderRegistry } from '../secret-provider-registry';
import { createMemoryAdapter } from '../keychain/adapter-memory';
import { KeychainError, type KeychainAdapter } from '../keychain/types';

const writeJson = async (filePath: string, data: unknown) => {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, JSON.stringify(data, null, 2));
};

// @intent A project whose component declares one generated secret: with a healthy empty keychain it is generated and stored, with a locked one it must not be
const createProject = async (): Promise<string> => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'engine-degraded-kc-'));
  await writeJson(path.join(root, 'thonnas-package.json'), { name: '@thonnas/test-project', version: '0.0.1', thonnas: { package_type: 'project' } });
  const dir = path.join(root, 'components', 'api-main');
  await writeJson(path.join(dir, 'thonnas-package.json'), {
    name: '@thonnas/api-main',
    version: '0.0.1',
    thonnas: { package_type: 'component', key: 'api-main', component_type: 'api' },
  });
  await writeJson(path.join(dir, 'thonnas-config.json'), { imports: [], exports: [] });
  await writeJson(path.join(dir, 'thonnas-secrets.json'), {
    imports: [],
    exports: [],
    internal: [{ name: 'SESSION_SECRET', sourceType: 'generated', generator: { type: 'randomString', length: 16 } }],
  });
  return root;
};

describe('resolveProject with a degraded keychain (phase 3 decision 8)', () => {
  let root: string | null = null;
  afterEach(async () => {
    jest.restoreAllMocks();
    if (root) await fs.rm(root, { recursive: true, force: true });
    root = null;
  });

  const withAdapter = (adapter: KeychainAdapter) => {
    const real = SecretProviderRegistry.create.bind(SecretProviderRegistry);
    jest.spyOn(SecretProviderRegistry, 'create').mockImplementation((r: string) => real(r, { keychainAdapter: adapter, env: {}, warn: () => undefined }));
  };
  const run = (r: string) =>
    resolveProject({ rootDir: r, environments: ['development'], outputDir: path.join(r, 'out'), skipInfraDerivations: true, strict: true });

  it('generates and stores into a healthy keychain', async () => {
    root = await createProject();
    const adapter = createMemoryAdapter();
    withAdapter(adapter);
    await run(root);
    expect(adapter.dump().size).toBe(1);
  });

  it('refuses to generate a replacement over a locked keychain', async () => {
    root = await createProject();
    const adapter: KeychainAdapter = {
      ...createMemoryAdapter(),
      getAll: undefined,
      get: async () => {
        throw new KeychainError('locked', 'locked', 'Unlock the login keychain.');
      },
    };
    withAdapter(adapter);
    await expect(run(root)).rejects.toThrow(/could not be read/);
    const envFile = await fs.readFile(path.join(root, 'components', 'api-main', '.env.development'), 'utf8').catch(() => '');
    expect(envFile).not.toContain('SESSION_SECRET');
  });
});

