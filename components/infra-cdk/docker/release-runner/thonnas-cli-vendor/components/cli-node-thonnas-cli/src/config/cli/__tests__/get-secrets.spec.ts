import { afterEach, describe, expect, it, jest } from '@jest/globals';
import fs from 'node:fs/promises';
import path from 'node:path';
import { handleGetSecrets, formatSecretsEnv, SecretBackendUnreadableError } from '../get-secrets';
import { createMemoryAdapter } from '../../resolution/keychain/adapter-memory';
import { KeychainError, type KeychainAdapter } from '../../resolution/keychain/types';
import { CANARY, createSecretProject, fakeFileProvider, makeRegistry } from './secret-fixture';
import { ConfigCommandRunner } from '../../../commands/config/config-command';
import * as getSecretsMod from '../get-secrets';

// @intent FEAT-018 phase 4 (AC-7.1, 7.3, 7.4, 7.5, 7.8): config get --secrets --reveal returns the secret environment per component instance, or fails loudly
const TOKEN = 'canary-token-Z4';

describe('handleGetSecrets', () => {
  const roots: string[] = [];
  afterEach(async () => {
    jest.restoreAllMocks();
    for (const r of roots.splice(0)) await fs.rm(r, { recursive: true, force: true });
  });
  const seed = async (registry: Awaited<ReturnType<typeof makeRegistry>>) => {
    const base = { componentKey: 'api-main', componentInstanceKey: 'api-main', env: 'development' };
    await registry.storeIn('os-keychain', { ...base, secretName: 'DB_PASSWORD', value: CANARY });
    await registry.storeIn('os-keychain', { ...base, secretName: 'API_TOKEN', value: TOKEN });
  };
  const project = async (adapter: KeychainAdapter = createMemoryAdapter()) => {
    const root = await createSecretProject();
    roots.push(root);
    const registry = await makeRegistry(root, adapter);
    return { root, registry, adapter };
  };

  it('returns every secret variable of the component from the keychain and writes nothing', async () => {
    const { root, registry } = await project();
    await seed(registry);
    const result = await handleGetSecrets({ projectRoot: root, registry });
    expect(result).toMatchObject({ schemaVersion: 1, env: 'development', filesContainSecrets: false });
    expect(result.components['api-main']).toMatchObject({ SECRET__DB_PASSWORD: CANARY, SECRET__API_TOKEN: TOKEN });
    expect(result.components['api-main'].SECRET__SESSION_SECRET).toBeTruthy();
    await expect(fs.stat(path.join(root, 'components', 'api-main', '.env.development'))).rejects.toThrow();
    await expect(fs.stat(path.join(root, 'project', 'generated', 'config', 'secrets-injected.development'))).rejects.toThrow();
  });

  it('filters by component and formats env lines', async () => {
    const { root, registry } = await project();
    await seed(registry);
    const result = await handleGetSecrets({ projectRoot: root, registry, component: 'api-main' });
    const lines = formatSecretsEnv(result).split('\n');
    expect(lines).toContain(`SECRET__DB_PASSWORD=${CANARY}`);
    expect((await handleGetSecrets({ projectRoot: root, registry, component: 'nope' })).components).toEqual({});
    expect(() => formatSecretsEnv({ ...result, components: {} })).toThrow(/No secrets/);
  });

  it('refuses a multi-line value in env format and several components', () => {
    const base = { schemaVersion: 1 as const, env: 'development', filesContainSecrets: false };
    expect(() => formatSecretsEnv({ ...base, components: { a: { K: 'x\ny' } } })).toThrow(/use --format json/);
    expect(() => formatSecretsEnv({ ...base, components: { a: { K: 'x' }, b: { K: 'y' } } })).toThrow(/needs one component/);
  });

  it('exits 3 (typed error) for a locked keychain and does not generate over it', async () => {
    const locked = { ...createMemoryAdapter(), getAll: undefined, get: async () => { throw new KeychainError('locked', 'locked', 'Unlock the login keychain.'); } };
    const { root, registry } = await project(locked);
    const err = (await handleGetSecrets({ projectRoot: root, registry }).catch((e) => e)) as SecretBackendUnreadableError;
    expect(err).toBeInstanceOf(SecretBackendUnreadableError);
    expect(err.exitCode).toBe(3);
    expect(err.message).toMatch(/Unlock the login keychain/);
  });

  it('exits 3 when the keychain locks part-way (first secret read, second fails) and returns nothing', async () => {
    const mem = createMemoryAdapter();
    const flaky: KeychainAdapter = {
      ...mem,
      getAll: undefined,
      get: async (service, account) => {
        if (account.endsWith(':API_TOKEN')) throw new KeychainError('timeout', 'slow', 'The keychain prompt timed out.');
        return mem.get(service, account);
      },
    };
    const { root, registry } = await project(flaky);
    await seed(registry);
    await expect(handleGetSecrets({ projectRoot: root, registry })).rejects.toMatchObject({ exitCode: 3 });
  });

  it('reports other failures (a missing required secret) as a normal error, not exit 3', async () => {
    const { root, registry } = await project();
    const err = (await handleGetSecrets({ projectRoot: root, registry }).catch((e) => e)) as Error & { exitCode?: number };
    expect(err).toBeInstanceOf(Error);
    expect(err).not.toBeInstanceOf(SecretBackendUnreadableError);
    expect(err.exitCode).toBeUndefined();
  });

  it('says filesContainSecrets: true when no secure store is active (existing behaviour kept)', async () => {
    const root = await createSecretProject();
    roots.push(root);
    const registry = await (await import('../../resolution/secret-provider-registry')).SecretProviderRegistry.create(root, { keychainAdapter: null, env: {}, warn: () => undefined });
    const files = fakeFileProvider();
    registry.register(files.provider);
    files.data.set('development:DB_PASSWORD', CANARY);
    files.data.set('development:API_TOKEN', TOKEN);
    const result = await handleGetSecrets({ projectRoot: root, registry });
    expect(result.filesContainSecrets).toBe(true);
  });

  it('two components that declare the same secret keep their own values (AC-7.5)', async () => {
    const root = await createSecretProject({ second: true });
    roots.push(root);
    const registry = await makeRegistry(root);
    await registry.storeIn('os-keychain', { componentKey: 'api-main', componentInstanceKey: 'api-main', env: 'development', secretName: 'DB_PASSWORD', value: 'api-pw' });
    await registry.storeIn('os-keychain', { componentKey: 'api-main', componentInstanceKey: 'api-main', env: 'development', secretName: 'API_TOKEN', value: TOKEN });
    await registry.storeIn('os-keychain', { componentKey: 'worker-main', componentInstanceKey: 'worker-main', env: 'development', secretName: 'DB_PASSWORD', value: 'worker-pw' });
    const result = await handleGetSecrets({ projectRoot: root, registry });
    expect(result.components['api-main'].SECRET__DB_PASSWORD).toBe('api-pw');
    expect(result.components['worker-main'].SECRET__DB_PASSWORD).toBe('worker-pw');
  });
});

describe('ConfigCommandRunner.getSecrets', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });
  const runner = () => new ConfigCommandRunner({ projectRoot: '/x' } as never);
  it('needs --reveal (exit 2) and prints nothing', async () => {
    const spy = jest.spyOn(getSecretsMod, 'handleGetSecrets');
    const out = jest.spyOn(process.stdout, 'write').mockImplementation(() => true);
    await expect(runner().getSecrets({})).rejects.toMatchObject({ exitCode: 2 });
    expect(spy).not.toHaveBeenCalled();
    expect(out).not.toHaveBeenCalled();
  });
  it('--format env needs --component, unknown formats are usage errors', async () => {
    await expect(runner().getSecrets({ reveal: true, format: 'env' })).rejects.toMatchObject({ exitCode: 2 });
    await expect(runner().getSecrets({ reveal: true, format: 'yaml' })).rejects.toMatchObject({ exitCode: 2 });
  });
  it('writes parseable JSON to stdout only', async () => {
    jest.spyOn(getSecretsMod, 'handleGetSecrets').mockResolvedValue({ schemaVersion: 1, env: 'development', filesContainSecrets: false, components: { a: { SECRET__K: 'v' } } });
    const out = jest.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const log = jest.spyOn(console, 'log').mockImplementation(() => undefined);
    await runner().getSecrets({ reveal: true });
    expect(JSON.parse(String(out.mock.calls[0][0]))).toMatchObject({ components: { a: { SECRET__K: 'v' } } });
    expect(log).not.toHaveBeenCalled();
  });
});

