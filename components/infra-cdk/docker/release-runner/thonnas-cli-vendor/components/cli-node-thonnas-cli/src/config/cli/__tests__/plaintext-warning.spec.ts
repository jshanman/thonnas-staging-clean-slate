import { afterEach, describe, expect, it, jest } from '@jest/globals';
import fs from 'node:fs/promises';
import { warnPlaintextSecrets } from '../plaintext-warning';
import { createMemoryAdapter } from '../../resolution/keychain/adapter-memory';
import { CANARY, createSecretProject, fakeFileProvider, makeRegistry } from './secret-fixture';

const roots: string[] = [];
afterEach(async () => {
  for (const r of roots.splice(0)) await fs.rm(r, { recursive: true, force: true });
});
const setup = async (adapter = createMemoryAdapter()) => {
  const root = await createSecretProject();
  roots.push(root);
  const registry = await makeRegistry(root, adapter);
  const files = fakeFileProvider();
  registry.register(files.provider);
  return { root, registry, files };
};

describe('plaintext warning (AC-6.5)', () => {
  it('warns with a count and the migrate command, never a name or value, and says .env is still written', async () => {
    const { root, registry, files } = await setup();
    files.data.set('development:DB_PASSWORD', CANARY);
    const warn = jest.fn();
    expect(await warnPlaintextSecrets({ projectRoot: root, env: 'development', registry, warn, force: true })).toBe(1);
    const text = String(warn.mock.calls[0][0]);
    expect(text).toMatch(/1 secret\(s\)/);
    expect(text).toMatch(/migrate-secrets --env development/);
    expect(text).toMatch(/\.env\.development files no longer contain secrets/);
    expect(text).not.toContain(CANARY);
    expect(text).not.toContain('DB_PASSWORD');
  });

  it('is silent when nothing is plaintext, when already in the keychain, or for cloud envs', async () => {
    const { root, registry, files } = await setup();
    const warn = jest.fn();
    expect(await warnPlaintextSecrets({ projectRoot: root, env: 'development', registry, warn, force: true })).toBe(0);
    files.data.set('development:DB_PASSWORD', 'x');
    await registry.storeIn('os-keychain', { componentKey: 'api-main', componentInstanceKey: 'api-main', secretName: 'DB_PASSWORD', env: 'development', value: 'x' });
    expect(await warnPlaintextSecrets({ projectRoot: root, env: 'development', registry, warn, force: true })).toBe(0);
    expect(await warnPlaintextSecrets({ projectRoot: root, env: 'beta', registry, warn, force: true })).toBe(0);
    expect(warn).not.toHaveBeenCalled();
  });

  it('is silent when the keychain is unavailable (there is nowhere to migrate to)', async () => {
    const { root, registry, files } = await setup({ ...createMemoryAdapter(), isAvailable: async () => ({ available: false, reason: 'none' }) });
    files.data.set('development:DB_PASSWORD', 'x');
    const warn = jest.fn();
    expect(await warnPlaintextSecrets({ projectRoot: root, env: 'development', registry, warn, force: true })).toBe(0);
  });

  it('warns once per env per process', async () => {
    const { root, registry, files } = await setup();
    files.data.set('development:DB_PASSWORD', 'x');
    const warn = jest.fn();
    await warnPlaintextSecrets({ projectRoot: root, env: 'development', registry, warn, force: true });
    await warnPlaintextSecrets({ projectRoot: root, env: 'development', registry, warn });
    expect(warn).toHaveBeenCalledTimes(1);
  });
});

