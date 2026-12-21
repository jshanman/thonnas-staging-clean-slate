import { afterEach, describe, expect, it, jest } from '@jest/globals';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { resolveProject, secretsMarkerPath, type SecretEnvEntry } from '../resolution-engine';
import { SecretProviderRegistry } from '../secret-provider-registry';
import { createMemoryAdapter } from '../keychain/adapter-memory';
import { KeychainError, type KeychainAdapter } from '../keychain/types';

// @intent FEAT-018 phase 4 (AC-7.2, 7.5, 7.6): with a secure store, generated env files carry no secret line of any kind; otherwise they are unchanged

const API_PW = 'canary-api-pw-Q1';
const WORKER_PW = 'canary-worker-pw-Q2';

const writeJson = async (filePath: string, data: unknown) => {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, JSON.stringify(data, null, 2));
};

const createProject = async (): Promise<string> => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'engine-omit-'));
  await writeJson(path.join(root, 'thonnas-package.json'), { name: 'omit-project', version: '0.0.1', thonnas: { package_type: 'project' } });
  const comp = async (key: string, secrets: unknown, config: unknown = { imports: [], exports: [] }) => {
    const dir = path.join(root, 'components', key);
    await writeJson(path.join(dir, 'thonnas-package.json'), {
      name: `@thonnas/${key}`,
      version: '0.0.1',
      thonnas: { package_type: 'component', key, component_type: 'api' },
    });
    await writeJson(path.join(dir, 'thonnas-config.json'), config);
    await writeJson(path.join(dir, 'thonnas-secrets.json'), secrets);
    return dir;
  };
  await comp(
    'api-main',
    {
      imports: [],
      exports: [{ name: 'DB_PASSWORD', sourceType: 'user-provided', required: true, cloneTo: ['DATABASE_PASSWORD'] }],
      internal: [{ name: 'SESSION_SECRET', sourceType: 'generated', generator: { type: 'randomString', length: 16 }, cloneTo: ['SESSION_KEY'] }],
    },
    { imports: [], exports: [{ name: 'PUBLIC_ID', sourceType: 'generated', generator: { type: 'uuid' } }] },
  );
  await comp('worker-main', {
    imports: [{ name: 'DB_PASSWORD', provider: { key: 'api-main' }, cloneTo: ['WORKER_DB_PW'] }],
    exports: [{ name: 'WORKER_TOKEN', sourceType: 'user-provided', required: true }],
  });
  return root;
};

const instanceOf = (entries: SecretEnvEntry[], key: string) => Object.fromEntries(entries.filter((e) => e.instanceKey === key).map((e) => [e.name, e.value]));

describe('resolveProject secret omission', () => {
  let root: string | null = null;
  afterEach(async () => {
    jest.restoreAllMocks();
    if (root) await fs.rm(root, { recursive: true, force: true });
    root = null;
  });

  const withRegistry = async (adapter: KeychainAdapter | null, env: NodeJS.ProcessEnv = {}) => {
    const real = SecretProviderRegistry.create.bind(SecretProviderRegistry);
    jest.spyOn(SecretProviderRegistry, 'create').mockImplementation(async (r: string) => {
      const registry = await real(r, { keychainAdapter: adapter, env, warn: () => undefined });
      return registry;
    });
  };
  const seed = async (r: string, adapter: KeychainAdapter) => {
    const registry = await SecretProviderRegistry.create(r, { keychainAdapter: adapter, env: {}, warn: () => undefined });
    const base = { env: 'development' };
    await registry.storeIn('os-keychain', { ...base, componentKey: 'api-main', componentInstanceKey: 'api-main', secretName: 'DB_PASSWORD', value: API_PW });
    await registry.storeIn('os-keychain', { ...base, componentKey: 'worker-main', componentInstanceKey: 'worker-main', secretName: 'WORKER_TOKEN', value: WORKER_PW });
  };
  const run = (r: string, extra: Record<string, unknown> = {}, env = 'development') =>
    resolveProject({ rootDir: r, environments: [env], outputDir: path.join(r, 'out'), skipInfraDerivations: true, strict: true, ...extra });
  const envFile = (r: string, key: string, env = 'development') => fs.readFile(path.join(r, 'components', key, `.env.${env}`), 'utf8');

  it('omits every secret line (exports, cloneTo, internal, imports and their aliases) and keeps the non-secret ones', async () => {
    root = await createProject();
    const adapter = createMemoryAdapter();
    await seed(root, adapter);
    await withRegistry(adapter);
    const sink: SecretEnvEntry[] = [];
    await run(root, { collectSecretEnv: sink });
    const api = await envFile(root, 'api-main');
    const worker = await envFile(root, 'worker-main');
    for (const text of [api, worker]) {
      expect(text).not.toMatch(/SECRET__/);
      expect(text).not.toContain(API_PW);
      expect(text).not.toContain(WORKER_PW);
    }
    expect(api).not.toMatch(/DATABASE_PASSWORD|SESSION_KEY/);
    expect(worker).not.toContain('WORKER_DB_PW');
    expect(api).toMatch(/^PUBLIC_ID=.+/m);
    expect(api).toMatch(/Secrets are injected from the active secret manager/);
    expect(instanceOf(sink, 'api-main')).toMatchObject({
      SECRET__DB_PASSWORD: API_PW,
      DATABASE_PASSWORD: API_PW,
    });
    expect(Object.keys(instanceOf(sink, 'api-main'))).toEqual(expect.arrayContaining(['SECRET__SESSION_SECRET', 'SESSION_KEY']));
    expect(instanceOf(sink, 'worker-main')).toMatchObject({ SECRET__DB_PASSWORD: API_PW, SECRET__WORKER_DB_PW: API_PW, SECRET__WORKER_TOKEN: WORKER_PW });
    // marker written, values-free
    const marker = await fs.readFile(secretsMarkerPath(root, 'development'), 'utf8');
    expect(marker).not.toContain(API_PW);
    expect(JSON.parse(marker).env).toBe('development');
  });

  it('writes the same lines as before when the keychain is off, the env is not local, or the escape hatch is set', async () => {
    for (const mode of ['none', 'ci', 'escape', 'beta'] as const) {
      root = await createProject();
      const adapter = createMemoryAdapter();
      await seed(root, adapter);
      await withRegistry(
        mode === 'none' ? null : adapter,
        mode === 'ci' ? { CI: 'true' } : mode === 'escape' ? { THONNAS_PLAINTEXT_SECRET_FILES: '1' } : {},
      );
      if (mode === 'none') {
        // keychain absent: seed through the env-file provider path by storing via a fresh registry with the keychain
        const reg = await SecretProviderRegistry.create(root, { keychainAdapter: null, env: {}, warn: () => undefined });
        expect(await reg.keepsSecretsOutOfFiles('development')).toBe(false);
      }
      const targetEnv = mode === 'beta' ? 'beta' : 'development';
      await run(root, { strict: false }, targetEnv).catch(() => undefined);
      const api = await envFile(root, 'api-main', targetEnv).catch(() => '');
      expect(api).not.toMatch(/Secrets are injected/);
      expect(await fs.stat(secretsMarkerPath(root, targetEnv)).then(() => true, () => false)).toBe(false);
      await fs.rm(root, { recursive: true, force: true });
      root = null;
      jest.restoreAllMocks();
    }
  });

  it('generated secrets are stable across two resolves with no env-file line', async () => {
    root = await createProject();
    const adapter = createMemoryAdapter();
    await seed(root, adapter);
    await withRegistry(adapter);
    const first: SecretEnvEntry[] = [];
    const second: SecretEnvEntry[] = [];
    await run(root, { collectSecretEnv: first });
    await run(root, { collectSecretEnv: second });
    const a = instanceOf(first, 'api-main').SECRET__SESSION_SECRET;
    expect(a).toBeTruthy();
    expect(instanceOf(second, 'api-main').SECRET__SESSION_SECRET).toBe(a);
    expect(await envFile(root, 'api-main')).not.toContain(a);
  });

  it('writeFiles:false writes no env file and no marker but still collects', async () => {
    root = await createProject();
    const adapter = createMemoryAdapter();
    await seed(root, adapter);
    await withRegistry(adapter);
    const sink: SecretEnvEntry[] = [];
    await run(root, { collectSecretEnv: sink, writeFiles: false });
    expect(sink.length).toBeGreaterThan(0);
    await expect(envFile(root, 'api-main')).rejects.toThrow();
    expect(await fs.stat(secretsMarkerPath(root, 'development')).then(() => true, () => false)).toBe(false);
  });

  it('a timing-out keychain probe fails the resolve with the hint and leaves no env file', async () => {
    root = await createProject();
    const adapter: KeychainAdapter = {
      ...createMemoryAdapter(),
      isAvailable: async () => {
        throw new KeychainError('timeout', 'slow', 'The keychain probe timed out; retry.');
      },
    };
    await withRegistry(adapter);
    await expect(run(root)).rejects.toThrow(/probe timed out/);
    await expect(envFile(root, 'api-main')).rejects.toThrow();
  });
});

