import { afterEach, describe, expect, it } from '@jest/globals';
import fs from 'node:fs/promises';
import path from 'node:path';
import { handleSetSecret } from '../set-secret';
import { handleGetSecret } from '../get-secret';
import { handleMigrateSecrets } from '../migrate-secrets';
import { SecretProviderRegistry, type SecretProvider } from '../../resolution/secret-provider-registry';
import { createMemoryAdapter } from '../../resolution/keychain/adapter-memory';
import { CANARY, createSecretProject } from './secret-fixture';

// @intent FEAT-018 phase 5 (AC-6.11): secret commands honour the selected backend and never fall back to the keychain
describe('secret commands with a selected backend', () => {
  const roots: string[] = [];
  afterEach(async () => {
    for (const r of roots.splice(0)) await fs.rm(r, { recursive: true, force: true });
  });
  async function make(available: boolean) {
    const root = await createSecretProject();
    roots.push(root);
    await fs.mkdir(path.join(root, 'project'), { recursive: true });
    await fs.writeFile(path.join(root, 'project', 'config.json'), JSON.stringify({ development: { THONNAS_SECRETS_BACKEND: 'fake-emulator' } }));
    const data = new Map<string, string>();
    const provider: SecretProvider = {
      id: 'fake-emulator',
      priority: 250,
      supportsEnv: () => false,
      available: async () => available,
      activationHint: () => 'Start the fake emulator (thonnas start).',
      resolve: async (r) => data.get(r.secretName),
      store: async (r) => void data.set(r.secretName, r.value),
    };
    const adapter = createMemoryAdapter();
    const registry = await SecretProviderRegistry.create(root, { keychainAdapter: adapter, env: {}, warn: () => undefined });
    registry.register(provider);
    return { root, registry, adapter, data };
  }
  const base = (root: string, registry: SecretProviderRegistry) => ({ projectRoot: root, registry, env: 'development', key: 'DB_PASSWORD', stdin: true, readStdin: async () => CANARY, json: true, isCi: true, isTty: false });

  it('set-secret stores in the selected backend', async () => {
    const { root, registry, data, adapter } = await make(true);
    const result = await handleSetSecret(base(root, registry) as never);
    expect(JSON.stringify(result)).toContain('fake-emulator');
    expect(data.get('DB_PASSWORD')).toBe(CANARY);
    expect(JSON.stringify(adapter.dump())).not.toContain(CANARY);
  });

  it('set-secret with the backend unavailable fails with its hint and writes nowhere else', async () => {
    const { root, registry, data, adapter } = await make(false);
    await expect(handleSetSecret(base(root, registry) as never)).rejects.toThrow(/Start the fake emulator/);
    expect(data.size).toBe(0);
    expect(JSON.stringify(adapter.dump())).not.toContain(CANARY);
  });

  it('get-secret reports the selected backend as the holder', async () => {
    const { root, registry } = await make(true);
    await handleSetSecret(base(root, registry) as never);
    const r = await handleGetSecret({ projectRoot: root, registry, env: 'development', key: 'DB_PASSWORD' });
    expect(r.results[0]).toMatchObject({ set: true, provider: 'fake-emulator' });
  });

  it('migrate-secrets refuses and explains, instead of filling the keychain', async () => {
    const { root, registry, adapter } = await make(true);
    await expect(handleMigrateSecrets({ projectRoot: root, registry, env: 'development', yes: true, log: () => undefined })).rejects.toThrow(/fake-emulator.*set-secret/s);
    expect(JSON.stringify(adapter.dump())).toBe(JSON.stringify(createMemoryAdapter().dump()));
  });
});

