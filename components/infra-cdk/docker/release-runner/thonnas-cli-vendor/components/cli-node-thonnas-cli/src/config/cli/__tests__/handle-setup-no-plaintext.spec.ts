import { afterEach, describe, expect, it, jest } from '@jest/globals';
import fs from 'node:fs/promises';
import path from 'node:path';
import { handleSetup } from '../handlers';
import { SecretProviderRegistry } from '../../resolution/secret-provider-registry';
import { createMemoryAdapter } from '../../resolution/keychain/adapter-memory';
import type { KeychainAdapter } from '../../resolution/keychain/types';
import { createSecretProject, fakeFileProvider } from './secret-fixture';

// @intent FEAT-018 phase 4 (AC-7.2): `config setup` must not mirror the entered secret back into .env.<env> when a secure store holds it
const CANARY = 'canary-setup-typed-Z9';

describe('config setup with a secure secret store', () => {
  let root: string | null = null;
  afterEach(async () => {
    jest.restoreAllMocks();
    if (root) await fs.rm(root, { recursive: true, force: true });
    root = null;
  });
  const useKeychain = (adapter: KeychainAdapter | null) => {
    const real = SecretProviderRegistry.create.bind(SecretProviderRegistry);
    jest.spyOn(SecretProviderRegistry, 'create').mockImplementation(async (r: string) => {
      const registry = await real(r, { keychainAdapter: adapter, env: {}, warn: () => undefined });
      if (!adapter) registry.register(fakeFileProvider().provider);
      return registry;
    });
  };
  const setup = async () => {
    root = await createSecretProject();
    const prompt = jest.fn(async () => CANARY);
    const result = await handleSetup({ projectRoot: root, environments: ['development'], skipResolve: true, prompt: prompt as (m: string) => Promise<string> });
    return { result, envFile: await fs.readFile(path.join(root, 'components', 'api-main', '.env.development'), 'utf8').catch(() => '') };
  };

  it('stores into the keychain and leaves no SECRET__ line or alias in the env file', async () => {
    const adapter = createMemoryAdapter();
    useKeychain(adapter);
    const { result, envFile } = await setup();
    expect(result.success).toBe(true);
    expect(envFile).not.toContain(CANARY);
    expect(envFile).not.toMatch(/SECRET__DB_PASSWORD/);
    const stored = [...adapter.dump().values()];
    expect(stored.length).toBeGreaterThan(0);
  });

  it('keeps writing the line when no secure store is active (previous behaviour)', async () => {
    useKeychain(null);
    const { envFile } = await setup();
    expect(envFile).toContain(`SECRET__DB_PASSWORD=${CANARY}`);
  });
});

