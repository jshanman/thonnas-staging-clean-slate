import { afterEach, describe, expect, it, jest } from '@jest/globals';
import fs from 'node:fs/promises';
import path from 'node:path';
import { resolveRequiredEnv, resetSecretManagerCache } from '../env-resolver';
import { SecretProviderRegistry } from '../secret-provider-registry';
import { createMemoryAdapter } from '../keychain/adapter-memory';
import { KeychainError, type KeychainAdapter } from '../keychain/types';
import { createSecretProject, CANARY } from '../../cli/__tests__/secret-fixture';

// @intent FEAT-018 phase 4: `config get --var <secret>` keeps working when env files omit secrets, and never reports an unreadable backend as "missing"
describe('resolveRequiredEnv secret manager fallback', () => {
  let root: string | null = null;
  afterEach(async () => {
    jest.restoreAllMocks();
    resetSecretManagerCache();
    delete process.env.DB_PASSWORD;
    delete process.env.SECRET__DB_PASSWORD;
    if (root) await fs.rm(root, { recursive: true, force: true });
    root = null;
  });
  const use = (adapter: KeychainAdapter | null) => {
    const real = SecretProviderRegistry.create.bind(SecretProviderRegistry);
    jest.spyOn(SecretProviderRegistry, 'create').mockImplementation((r: string) => real(r, { keychainAdapter: adapter, env: {}, warn: () => undefined }));
  };
  const store = async (r: string, adapter: KeychainAdapter) => {
    const reg = await SecretProviderRegistry.create(r);
    await reg.storeIn('os-keychain', { componentKey: 'api-main', componentInstanceKey: 'api-main', secretName: 'DB_PASSWORD', env: 'development', value: CANARY });
  };

  it('reads a secret export from the keychain when no env file line exists', async () => {
    root = await createSecretProject();
    const adapter = createMemoryAdapter();
    use(adapter);
    await store(root, adapter);
    const r = await resolveRequiredEnv(['DB_PASSWORD'], 'development', root);
    expect(r.missing).toEqual([]);
    expect(r.resolved.get('DB_PASSWORD')).toBe(CANARY);
  });

  it('still prefers a value found in an env file', async () => {
    root = await createSecretProject();
    await fs.writeFile(path.join(root, 'components', 'api-main', '.env.development'), 'SECRET__DB_PASSWORD=from-file\n');
    use(createMemoryAdapter());
    const r = await resolveRequiredEnv(['DB_PASSWORD'], 'development', root);
    expect(r.resolved.get('DB_PASSWORD')).toBe('from-file');
  });

  it('reports missing when nothing holds it and the keychain is healthy', async () => {
    root = await createSecretProject();
    use(createMemoryAdapter());
    const r = await resolveRequiredEnv(['DB_PASSWORD'], 'development', root);
    expect(r.missing).toEqual(['DB_PASSWORD']);
  });

  it('throws the hint for a locked keychain instead of reporting missing', async () => {
    root = await createSecretProject();
    use({ ...createMemoryAdapter(), getAll: undefined, get: async () => { throw new KeychainError('locked', 'locked', 'Unlock the login keychain.'); } });
    await expect(resolveRequiredEnv(['DB_PASSWORD'], 'development', root)).rejects.toThrow(/Unlock the login keychain/);
  });

  // @intent Phase 5 (P13): aliased instances are looked up under their own instance key, never another instance's value
  describe('aliased instances', () => {
    async function aliasedProject(aliases: string[]): Promise<string> {
      const dir = await fs.mkdtemp(path.join((await import('node:os')).tmpdir(), 'alias-fallback-'));
      const write = async (f: string, data: unknown) => {
        await fs.mkdir(path.dirname(f), { recursive: true });
        await fs.writeFile(f, JSON.stringify(data));
      };
      await write(path.join(dir, 'thonnas-package.json'), { name: '@t/p', version: '0.0.1', thonnas: { package_type: 'project' } });
      for (const alias of aliases) {
        const c = path.join(dir, 'components', `api-${alias}`);
        await write(path.join(c, 'thonnas-package.json'), { name: `@t/api-${alias}`, version: '0.0.1', thonnas: { package_type: 'component', key: 'api-main', alias, component_type: 'api' } });
        await write(path.join(c, 'thonnas-config.json'), { imports: [], exports: [] });
        await write(path.join(c, 'thonnas-secrets.json'), { imports: [], exports: [{ name: 'DB_PASSWORD', sourceType: 'user-provided', required: true }] });
      }
      return dir;
    }
    const storeFor = async (r: string, instanceKey: string, value: string) => {
      const reg = await SecretProviderRegistry.create(r);
      await reg.storeIn('os-keychain', { componentKey: 'api-main', componentInstanceKey: instanceKey, secretName: 'DB_PASSWORD', env: 'development', value });
    };

    it('finds the secret an aliased single instance stored under key::alias', async () => {
      root = await aliasedProject(['a']);
      use(createMemoryAdapter());
      await storeFor(root, 'api-main::a', 'value-a');
      const r = await resolveRequiredEnv(['DB_PASSWORD'], 'development', root);
      expect(r.resolved.get('DB_PASSWORD')).toBe('value-a');
    });

    it('does not read another instance value when two instances export the same name', async () => {
      root = await aliasedProject(['a', 'b']);
      use(createMemoryAdapter());
      await storeFor(root, 'api-main::a', 'value-a');
      await storeFor(root, 'api-main::b', 'value-b');
      const r = await resolveRequiredEnv(['DB_PASSWORD'], 'development', root);
      expect(r.resolved.get('DB_PASSWORD')).toBeUndefined();
      expect(r.missing).toEqual(['DB_PASSWORD']);
    });
  });
});

