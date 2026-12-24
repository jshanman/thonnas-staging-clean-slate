import { afterEach, describe, expect, it } from '@jest/globals';
import fs from 'node:fs/promises';
import path from 'node:path';
import { SecretProviderRegistry, type SecretProvider } from '../secret-provider-registry';
import { createMemoryAdapter } from '../keychain/adapter-memory';
import { CANARY, createSecretProject } from '../../cli/__tests__/secret-fixture';

// @intent FEAT-018 phase 5 (AC-6.9, 6.11): explicit backend selection overrides supportsEnv, never falls back for writes, and leaves unselected envs alone
const req = (env = 'development', name = 'DB_PASSWORD') => ({ componentKey: 'api-main', componentInstanceKey: 'api-main', secretName: name, env });

function fakeBackend(over: Partial<SecretProvider> = {}) {
  const data = new Map<string, string>();
  const provider: SecretProvider = {
    id: 'fake-emulator',
    priority: 250,
    supportsEnv: () => false, // not a default for any env: only an explicit selection serves it
    resolve: async (r) => data.get(`${r.env}:${r.secretName}`),
    store: async (r) => void data.set(`${r.env}:${r.secretName}`, r.value),
    delete: async (r) => void data.delete(`${r.env}:${r.secretName}`),
    ...over,
  };
  return { provider, data };
}

describe('SecretProviderRegistry backend selection', () => {
  const roots: string[] = [];
  afterEach(async () => {
    for (const r of roots.splice(0)) await fs.rm(r, { recursive: true, force: true });
  });
  async function make(config: Record<string, Record<string, string>> | null, procEnv: NodeJS.ProcessEnv = {}, backend = fakeBackend()) {
    const root = await createSecretProject();
    roots.push(root);
    if (config) {
      await fs.mkdir(path.join(root, 'project'), { recursive: true });
      await fs.writeFile(path.join(root, 'project', 'config.json'), JSON.stringify(config));
    }
    const adapter = createMemoryAdapter();
    const registry = await SecretProviderRegistry.create(root, { keychainAdapter: adapter, env: procEnv, warn: () => undefined });
    registry.register(backend.provider);
    return { registry, adapter, backend, root };
  }
  const SEL = { development: { THONNAS_SECRETS_BACKEND: 'fake-emulator' } };

  it('without selection the keychain stays the default and the fake backend is unused', async () => {
    const { registry, backend } = await make(null);
    expect(await registry.store({ ...req(), value: CANARY })).toBe('os-keychain');
    expect(backend.data.size).toBe(0);
  });

  it('a selected backend overrides supportsEnv and takes writes and reads', async () => {
    const { registry, backend, adapter } = await make(SEL);
    expect(await registry.store({ ...req(), value: CANARY })).toBe('fake-emulator');
    expect(backend.data.get('development:DB_PASSWORD')).toBe(CANARY);
    expect((await registry.resolveDetailed(req()))?.providerId).toBe('fake-emulator');
    expect(JSON.stringify(adapter.dump())).not.toContain(CANARY);
  });

  it('a value held only in the keychain is not read once another backend is selected', async () => {
    const { registry } = await make(null);
    await registry.storeIn('os-keychain', { ...req(), value: CANARY });
    const sel = await make(SEL);
    expect(await sel.registry.resolve(req())).toBeUndefined();
    expect(await registry.resolve(req())).toBe(CANARY); // positive control: the keychain does hold it
  });

  it('selecting another env does not change this one', async () => {
    const { registry } = await make({ beta: { THONNAS_SECRETS_BACKEND: 'fake-emulator' } });
    expect(await registry.store({ ...req(), value: 'x' })).toBe('os-keychain');
  });

  it('an unknown id is an error listing the available backends, with no fallback', async () => {
    const { registry, adapter } = await make({ development: { THONNAS_SECRETS_BACKEND: 'nope' } });
    await expect(registry.store({ ...req(), value: CANARY })).rejects.toThrow(/"nope".*Available backends:.*os-keychain/s);
    await expect(registry.resolve(req())).rejects.toThrow(/was not found/);
    expect(JSON.stringify(adapter.dump())).not.toContain(CANARY);
  });

  it('an unavailable selected backend refuses writes with its hint and writes nowhere else', async () => {
    const backend = fakeBackend({ available: async () => false, activationHint: () => 'Start the fake emulator first.' });
    const { registry, adapter } = await make(SEL, {}, backend);
    await expect(registry.store({ ...req(), value: CANARY })).rejects.toThrow(/Start the fake emulator first/);
    expect(backend.data.size).toBe(0);
    expect(JSON.stringify(adapter.dump())).not.toContain(CANARY);
  });

  it('a startOnStore backend is attempted even when not yet available', async () => {
    const backend = fakeBackend({ available: async () => false, startOnStore: true });
    const { registry } = await make(SEL, {}, backend);
    expect(await registry.store({ ...req(), value: CANARY })).toBe('fake-emulator');
    expect(backend.data.size).toBe(1);
  });

  it('env-var reads still fall through to the process environment', async () => {
    const { registry } = await make(SEL);
    process.env.PHASE5_SELECTION_TEST = 'from-env';
    try {
      expect(await registry.resolve({ ...req(), secretName: 'PHASE5_SELECTION_TEST' })).toBe('from-env');
    } finally {
      delete process.env.PHASE5_SELECTION_TEST;
    }
  });

  it('storeIn refuses a provider the env does not serve', async () => {
    const { registry } = await make(SEL);
    await expect(registry.storeIn('os-keychain', { ...req(), value: 'x' })).rejects.toThrow(/does not serve/);
  });

  it('selecting aws-secrets-manager style providers (supportsEnv false for development) works', async () => {
    const backend = fakeBackend({ id: 'aws-secrets-manager', supportsEnv: (e) => e !== 'development' && e !== 'local' });
    const { registry } = await make({ development: { THONNAS_SECRETS_BACKEND: 'aws-secrets-manager' } }, {}, backend);
    expect(await registry.store({ ...req(), value: 'v' })).toBe('aws-secrets-manager');
  });

  it('backendInfo reports default, selected, prerequisites and readiness', async () => {
    const noSel = await make(null);
    expect(await noSel.registry.backendInfo('development')).toMatchObject({ id: 'os-keychain', source: 'default', selected: false });
    const backend = fakeBackend({ available: async () => false, prerequisites: () => ({ composeServices: ['svc'] }) });
    const sel = await make(SEL, {}, backend);
    expect(await sel.registry.backendInfo('development')).toEqual({ id: 'fake-emulator', source: 'project-env', selected: true, prerequisites: { composeServices: ['svc'] }, ready: false });
  });

  it('deferred reads return a placeholder only for that env and never store', async () => {
    const { registry, backend } = await make(SEL);
    registry.deferSecretReads('development', true);
    expect((await registry.resolveDetailed(req()))?.providerId).toBe('deferred');
    expect(backend.data.size).toBe(0);
    registry.deferSecretReads('development', false);
    expect(await registry.resolve(req())).toBeUndefined();
  });

  describe('keepsSecretsOutOfFiles with a selected backend', () => {
    it('is true for a secure selected backend that declares prerequisites, without probing it', async () => {
      let probed = false;
      const backend = fakeBackend({ available: async () => { probed = true; return false; }, prerequisites: () => ({ composeServices: ['svc'] }) });
      const { registry } = await make(SEL, {}, backend);
      expect(await registry.keepsSecretsOutOfFiles('development')).toBe(true);
      expect(probed).toBe(false);
    });
    it('is false for an insecure selected provider, and for the escape hatch', async () => {
      const insecure = await make(SEL, {}, fakeBackend({ insecureAtRest: true }));
      expect(await insecure.registry.keepsSecretsOutOfFiles('development')).toBe(false);
      const hatch = await make(SEL, { THONNAS_PLAINTEXT_SECRET_FILES: '1' });
      expect(await hatch.registry.keepsSecretsOutOfFiles('development')).toBe(false);
    });
    it('treats a selected provider without available() as secure', async () => {
      const { registry } = await make(SEL);
      expect(await registry.keepsSecretsOutOfFiles('development')).toBe(true);
    });
    it('beta is unchanged with and without the process variable (regression)', async () => {
      const a = await make(null);
      const b = await make({ default: { THONNAS_SECRETS_BACKEND: 'fake-emulator' } }, { THONNAS_SECRETS_BACKEND: 'fake-emulator' });
      expect(await a.registry.keepsSecretsOutOfFiles('beta')).toBe(false);
      expect(await b.registry.keepsSecretsOutOfFiles('beta')).toBe(false);
      expect(b.registry.selectedBackendFor('beta')).toBeUndefined();
    });
  });
});

// @intent Phase 5 review fixes
describe('review fixes', () => {
  const tmp: string[] = [];
  afterEach(async () => {
    for (const r of tmp.splice(0)) await (await import('node:fs/promises')).rm(r, { recursive: true, force: true });
  });
  async function project(config: string | undefined): Promise<string> {
    const fsp = await import('node:fs/promises');
    const os = await import('node:os');
    const path = await import('node:path');
    const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'sel-review-'));
    tmp.push(root);
    if (config !== undefined) {
      await fsp.mkdir(path.join(root, 'project'), { recursive: true });
      await fsp.writeFile(path.join(root, 'project', 'config.json'), config);
    }
    return root;
  }
  it('a malformed project/config.json fails instead of silently dropping the selection', async () => {
    const root = await project('{ "development": { "THONNAS_SECRETS_BACKEND": "x", }');
    await expect(SecretProviderRegistry.create(root, { env: {}, warn: () => undefined })).rejects.toThrow(/not valid JSON/);
  });
  it('a missing project/config.json is fine (no selection)', async () => {
    const root = await project(undefined);
    const registry = await SecretProviderRegistry.create(root, { env: {}, warn: () => undefined });
    expect(registry.selectedBackendFor('development')).toBeUndefined();
  });
  it('an unselected service backend that is not running is skipped, not degraded', async () => {
    const root = await project(undefined);
    const registry = await SecretProviderRegistry.create(root, { env: {}, warn: () => undefined });
    registry.register({
      id: 'idle-service',
      priority: 250,
      supportsEnv: () => true,
      available: async () => false,
      prerequisites: () => ({ composeServices: ['svc'] }),
      resolve: async () => {
        throw Object.assign(new Error('down'), { degradesProvider: true, hint: 'start it' });
      },
    });
    expect(await registry.resolveDetailed({ componentKey: 'a', componentInstanceKey: 'a', secretName: 'K', env: 'development' })).toBeUndefined();
    expect(registry.degradedProviders().map((d) => d.id)).not.toContain('idle-service');
  });
  it('deleteSecrets with an unknown selected id throws', async () => {
    const root = await project('{ "development": { "THONNAS_SECRETS_BACKEND": "typo" } }');
    const registry = await SecretProviderRegistry.create(root, { env: {}, warn: () => undefined });
    await expect(registry.deleteSecrets([{ componentKey: 'a', componentInstanceKey: 'a', secretName: 'K', env: 'development' }])).rejects.toThrow(/typo/);
  });
});

