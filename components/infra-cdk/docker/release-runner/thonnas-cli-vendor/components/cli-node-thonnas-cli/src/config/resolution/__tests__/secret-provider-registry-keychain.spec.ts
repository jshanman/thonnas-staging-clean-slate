import { afterEach, describe, expect, it, jest } from '@jest/globals';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { SecretProviderRegistry, type SecretProvider } from '../secret-provider-registry';
import { createMemoryAdapter } from '../keychain/adapter-memory';
import { encodeValue } from '../keychain/codec';
import { KeychainError, type KeychainAdapter } from '../keychain/types';

const CANARY = 'canary-registry-secret';
const req = (over: Record<string, string> = {}) => ({
  componentKey: 'api',
  componentInstanceKey: 'api::main',
  secretName: 'DB_PASSWORD',
  env: 'development',
  ...over,
});

const tmpDirs: string[] = [];
const newRoot = async (): Promise<string> => {
  const d = await fs.mkdtemp(path.join(os.tmpdir(), 'registry-kc-'));
  tmpDirs.push(d);
  return d;
};
afterEach(async () => {
  for (const d of tmpDirs.splice(0)) await fs.rm(d, { recursive: true, force: true });
  delete process.env.DB_PASSWORD;
});

function fakeFileProvider(over: Partial<SecretProvider> = {}) {
  const data = new Map<string, string>();
  const store = jest.fn(async (r: { secretName: string; value: string }) => {
    data.set(r.secretName, r.value);
  });
  const del = jest.fn(async (r: { secretName: string }) => {
    data.delete(r.secretName);
  });
  const provider: SecretProvider = {
    id: 'fake-files',
    priority: 200,
    insecureAtRest: true,
    supportsEnv: (e) => e === 'development',
    resolve: async (r) => data.get(r.secretName),
    store,
    delete: del,
    ...over,
  };
  return { provider, data, store, del };
}

const lockedAdapter = (): KeychainAdapter & { reads: number } => {
  const a = {
    ...createMemoryAdapter(),
    reads: 0,
    getAll: undefined as undefined,
    get: async () => {
      a.reads += 1;
      throw new KeychainError('locked', 'locked', 'Unlock the login keychain.');
    },
  };
  return a;
};

describe('review fixes: probe failures and unreadable backends', () => {
  it('a probe timeout never falls through to plaintext on store', async () => {
    const adapter = { ...createMemoryAdapter(), isAvailable: async () => { throw new KeychainError('timeout', 'slow', 'Probe timed out; retry.'); } };
    const warn = jest.fn();
    const registry = await SecretProviderRegistry.create(await newRoot(), { keychainAdapter: adapter, env: {}, warn });
    const files = fakeFileProvider();
    registry.register(files.provider);
    await expect(registry.store({ ...req(), value: CANARY })).rejects.toThrow(/Probe timed out/);
    expect(files.store).not.toHaveBeenCalled();
  });
  it('holders() surfaces a locked keychain instead of reporting nothing held', async () => {
    const registry = await SecretProviderRegistry.create(await newRoot(), { keychainAdapter: lockedAdapter(), env: {}, warn: jest.fn() });
    await expect(registry.holders(req())).rejects.toThrow(/Unlock the login keychain/);
    await expect(registry.holders(req())).rejects.toThrow(/Unlock the login keychain/); // stays degraded for the run
  });
  it('a failed (non-locked) read also degrades, so no replacement secret is generated over it', async () => {
    const adapter = { ...createMemoryAdapter(), getAll: undefined as undefined, get: async () => { throw new KeychainError('failed', 'broken', 'Credential Manager unreachable.'); } };
    const registry = await SecretProviderRegistry.create(await newRoot(), { keychainAdapter: adapter, env: {}, warn: jest.fn() });
    expect(await registry.resolve(req())).toBeUndefined();
    expect(registry.degradedProviders().map((d) => d.id)).toEqual(['os-keychain']);
    expect(() => registry.assertNotDegraded('development')).toThrow(/Credential Manager unreachable/);
  });
});

describe('keepsSecretsOutOfFiles (phase 4)', () => {
  const make = async (env: NodeJS.ProcessEnv, adapter: KeychainAdapter | null = createMemoryAdapter()) =>
    SecretProviderRegistry.create(await newRoot(), { keychainAdapter: adapter, env, warn: jest.fn() });
  it('is true for local envs with an available keychain', async () => {
    const r = await make({});
    for (const env of ['development', 'local', 'feature/x', 'ephemeral/y']) expect(await r.keepsSecretsOutOfFiles(env)).toBe(true);
  });
  it('is false for cloud envs, CI, a disabled keychain, the escape hatch and no keychain', async () => {
    expect(await (await make({})).keepsSecretsOutOfFiles('beta')).toBe(false);
    expect(await (await make({})).keepsSecretsOutOfFiles('production')).toBe(false);
    expect(await (await make({ CI: 'true' })).keepsSecretsOutOfFiles('development')).toBe(false);
    expect(await (await make({ THONNAS_DISABLE_KEYCHAIN: '1' })).keepsSecretsOutOfFiles('development')).toBe(false);
    expect(await (await make({ THONNAS_PLAINTEXT_SECRET_FILES: '1' })).keepsSecretsOutOfFiles('development')).toBe(false);
    expect(await (await make({}, null)).keepsSecretsOutOfFiles('development')).toBe(false);
  });
  it('is false (not an error) when the keychain tool is simply unavailable', async () => {
    const adapter = { ...createMemoryAdapter(), isAvailable: async () => ({ available: false, reason: 'none' }) };
    expect(await (await make({}, adapter)).keepsSecretsOutOfFiles('development')).toBe(false);
  });
  it('rejects with the hint when the probe times out, instead of answering false', async () => {
    const adapter = { ...createMemoryAdapter(), isAvailable: async () => { throw new KeychainError('timeout', 'slow', 'Probe timed out; retry.'); } };
    const r = await make({}, adapter);
    await expect(r.keepsSecretsOutOfFiles('development')).rejects.toThrow(/Probe timed out/);
    expect(r.degradedProviders().map((d) => d.id)).toEqual(['os-keychain']);
  });
});

describe('SecretProviderRegistry with the os-keychain provider', () => {
  it('serves the keychain first for local envs and reports the holder (AC-6.4)', async () => {
    const adapter = createMemoryAdapter();
    const warn = jest.fn();
    const registry = await SecretProviderRegistry.create(await newRoot(), { keychainAdapter: adapter, env: {}, warn });
    process.env.DB_PASSWORD = 'from-env';
    await registry.store({ ...req(), value: CANARY });
    expect(await registry.resolveDetailed(req())).toEqual({ value: CANARY, providerId: 'os-keychain' });
    expect(await registry.locate(req())).toBe('os-keychain');
  });

  it('lets env vars resolve as before when the keychain is disabled, as in CI (AC-6.4)', async () => {
    const adapter = createMemoryAdapter();
    const registry = await SecretProviderRegistry.create(await newRoot(), { keychainAdapter: adapter, env: { CI: 'true' }, warn: jest.fn() });
    await adapter.set('thonnas/x/development', 'api::main:DB_PASSWORD', encodeValue('stale'));
    process.env.DB_PASSWORD = 'from-env';
    expect(await registry.resolveDetailed(req())).toEqual({ value: 'from-env', providerId: 'env-secrets' });
  });

  it('writes cloud envs to the cloud backend, never the keychain (AC-5.7)', async () => {
    const adapter = createMemoryAdapter();
    const registry = await SecretProviderRegistry.create(await newRoot(), { keychainAdapter: adapter, env: {}, warn: jest.fn() });
    const cloudStore = jest.fn(async () => undefined);
    registry.register({ id: 'cloud', priority: 100, supportsEnv: (e) => e === 'beta', resolve: async () => undefined, store: cloudStore });
    expect(await registry.store({ ...req({ env: 'beta' }), value: CANARY })).toBe('cloud');
    expect(adapter.dump().size).toBe(0);
  });

  it('registers no keychain when the adapter is null', async () => {
    const registry = await SecretProviderRegistry.create(await newRoot(), { keychainAdapter: null, env: {} });
    expect(registry.hasProvider('os-keychain', 'development')).toBe(false);
  });
});

describe('fallback when the keychain is unavailable (AC-6.3)', () => {
  const unavailable = (): KeychainAdapter => ({ ...createMemoryAdapter(), isAvailable: async () => ({ available: false, reason: 'Install libsecret-tools.' }) });

  it('falls through to a plaintext backend with one loud warning per process, never silently', async () => {
    const warn = jest.fn();
    const registry = await SecretProviderRegistry.create(await newRoot(), { keychainAdapter: unavailable(), env: {}, warn });
    const files = fakeFileProvider();
    registry.register(files.provider);
    expect(await registry.store({ ...req(), value: CANARY })).toBe('fake-files');
    await registry.store({ ...req({ secretName: 'OTHER' }), value: 'x' });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toMatch(/plaintext/);
    expect(String(warn.mock.calls[0][0])).toMatch(/libsecret-tools/);
    expect(String(warn.mock.calls[0][0])).not.toContain(CANARY);
  });

  it('throws the activation hint when nothing else can write', async () => {
    const registry = await SecretProviderRegistry.create(await newRoot(), { keychainAdapter: unavailable(), env: {}, warn: jest.fn() });
    await expect(registry.store({ ...req(), value: CANARY })).rejects.toThrow(/libsecret-tools/);
  });
});

describe('a locked keychain is not "missing" (decision 8)', () => {
  it('degrades the provider for the run, warns once, and does not re-wait', async () => {
    const adapter = lockedAdapter();
    const warn = jest.fn();
    const registry = await SecretProviderRegistry.create(await newRoot(), { keychainAdapter: adapter, env: {}, warn });
    expect(await registry.resolve(req())).toBeUndefined();
    expect(await registry.resolve(req({ secretName: 'OTHER' }))).toBeUndefined();
    expect(adapter.reads).toBe(1);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toMatch(/Unlock the login keychain/);
    expect(registry.degradedProviders()).toEqual([{ id: 'os-keychain', hint: 'Unlock the login keychain.' }]);
    expect(() => registry.assertNotDegraded('development')).toThrow(/could not be read/);
    expect(() => registry.assertNotDegraded('beta')).not.toThrow();
  });

  it('does not fall through to a weaker backend on write while degraded', async () => {
    const registry = await SecretProviderRegistry.create(await newRoot(), { keychainAdapter: lockedAdapter(), env: {}, warn: jest.fn() });
    const files = fakeFileProvider();
    registry.register(files.provider);
    await registry.resolve(req());
    await expect(registry.store({ ...req(), value: CANARY })).rejects.toThrow(/Unlock the login keychain/);
    expect(files.store).not.toHaveBeenCalled();
  });

  it('does not fall through when the write itself is locked', async () => {
    const adapter: KeychainAdapter = {
      ...createMemoryAdapter(),
      set: async () => {
        throw new KeychainError('locked', 'locked', 'Unlock it.');
      },
    };
    const registry = await SecretProviderRegistry.create(await newRoot(), { keychainAdapter: adapter, env: {}, warn: jest.fn() });
    const files = fakeFileProvider();
    registry.register(files.provider);
    await expect(registry.store({ ...req(), value: CANARY })).rejects.toThrow();
    expect(files.store).not.toHaveBeenCalled();
  });
});

describe('deleting and holders', () => {
  it('deleteSecrets reaches every holder and tolerates not-found', async () => {
    const adapter = createMemoryAdapter();
    const registry = await SecretProviderRegistry.create(await newRoot(), { keychainAdapter: adapter, env: {}, warn: jest.fn() });
    const files = fakeFileProvider();
    registry.register(files.provider);
    await registry.storeIn('os-keychain', { ...req(), value: 'k' });
    await registry.storeIn('fake-files', { ...req(), value: 'f' });
    await registry.deleteSecrets([req()]);
    await registry.deleteSecrets([req()]); // second pass: nothing held, still fine
    expect(adapter.dump().size).toBe(0);
    expect(files.data.size).toBe(0);
  });

  it('lists holders and deletes only from those that can', async () => {
    const registry = await SecretProviderRegistry.create(await newRoot(), { keychainAdapter: createMemoryAdapter(), env: {}, warn: jest.fn() });
    const files = fakeFileProvider();
    registry.register(files.provider);
    process.env.DB_PASSWORD = 'envvalue';
    await registry.storeIn('fake-files', { ...req(), value: 'f' });
    const holders = await registry.holders(req());
    expect(holders.map((h) => h.id).sort()).toEqual(['env-secrets', 'fake-files']);
    expect(holders.find((h) => h.id === 'env-secrets')?.canDelete).toBe(false);
    expect(await registry.deleteFromHolders(req())).toEqual(['fake-files']);
  });

  it('the env-file provider deletes only its own SECRET__ line', async () => {
    const root = await newRoot();
    const dir = path.join(root, 'comp');
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(path.join(dir, '.env.development'), 'A=1\nSECRET__DB_PASSWORD=hunter2\nSECRET__OTHER=keep\n', 'utf-8');
    const registry = await SecretProviderRegistry.create(root, { keychainAdapter: null, env: {} });
    await registry.deleteFrom('env-file-secrets', { ...req(), componentDir: dir });
    expect(await fs.readFile(path.join(dir, '.env.development'), 'utf-8')).toBe('A=1\nSECRET__OTHER=keep\n');
    await registry.deleteFrom('env-file-secrets', { ...req(), componentDir: dir }); // no line: success
    await registry.deleteFrom('env-file-secrets', { ...req(), componentDir: path.join(root, 'missing') }); // no file: success
  });
});

