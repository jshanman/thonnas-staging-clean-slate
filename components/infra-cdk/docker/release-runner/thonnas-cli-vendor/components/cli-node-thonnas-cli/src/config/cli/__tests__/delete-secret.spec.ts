import { afterEach, describe, expect, it, jest } from '@jest/globals';
import fs from 'node:fs/promises';
import { handleDeleteSecret } from '../delete-secret';
import { createMemoryAdapter } from '../../resolution/keychain/adapter-memory';
import { encodeValue } from '../../resolution/keychain/codec';
import { KeychainError } from '../../resolution/keychain/types';
import { CANARY, createSecretProject, fakeFileProvider, makeRegistry, scriptedPrompt } from './secret-fixture';

const roots: string[] = [];
afterEach(async () => {
  for (const r of roots.splice(0)) await fs.rm(r, { recursive: true, force: true });
  delete process.env.DB_PASSWORD;
});
const setup = async () => {
  const root = await createSecretProject();
  roots.push(root);
  const adapter = createMemoryAdapter();
  const registry = await makeRegistry(root, adapter);
  await registry.storeIn('os-keychain', { componentKey: 'api-main', componentInstanceKey: 'api-main', secretName: 'DB_PASSWORD', env: 'development', value: CANARY });
  return { root, adapter, registry };
};

describe('delete-secret with an unreadable keychain (code review)', () => {
  it('fails with the keychain hint instead of saying "not set" and exiting clean', async () => {
    const root = await createSecretProject();
    roots.push(root);
    const locked = { ...createMemoryAdapter(), getAll: undefined as undefined, get: async () => { throw new KeychainError('locked', 'locked', 'Unlock the login keychain.'); } };
    const registry = await makeRegistry(root, locked);
    await expect(handleDeleteSecret({ projectRoot: root, key: 'DB_PASSWORD', registry, yes: true, log: jest.fn() })).rejects.toThrow(/Unlock the login keychain/);
  });
});

describe('delete-secret (AC-5.6)', () => {
  it('asks, then deletes from the provider that holds it and says which', async () => {
    const { root, adapter, registry } = await setup();
    const log = jest.fn();
    const prompt = scriptedPrompt(['y']);
    const result = await handleDeleteSecret({ projectRoot: root, key: 'DB_PASSWORD', registry, prompt, log });
    expect(result.deletedFrom).toEqual(['os-keychain']);
    expect(adapter.dump().size).toBe(0);
    expect(prompt.asked[0]).toMatch(/Delete DB_PASSWORD/);
    expect(log.mock.calls.flat().join('\n')).toContain('os-keychain');
    expect(JSON.stringify(log.mock.calls)).not.toContain(CANARY);
  });

  it('cancels on anything but yes', async () => {
    const { root, adapter, registry } = await setup();
    const result = await handleDeleteSecret({ projectRoot: root, key: 'DB_PASSWORD', registry, prompt: scriptedPrompt(['n']), log: jest.fn() });
    expect(result.deletedFrom).toEqual([]);
    expect(adapter.dump().size).toBe(1);
  });

  it('--yes skips the question; non-interactive without --yes refuses', async () => {
    const { root, adapter, registry } = await setup();
    await expect(handleDeleteSecret({ projectRoot: root, key: 'DB_PASSWORD', registry, nonInteractive: true, log: jest.fn() })).rejects.toThrow(/--yes/);
    expect(adapter.dump().size).toBe(1);
    await handleDeleteSecret({ projectRoot: root, key: 'DB_PASSWORD', registry, yes: true, log: jest.fn() });
    expect(adapter.dump().size).toBe(0);
  });

  it('deletes from every holder and tells the user about an environment variable it cannot delete', async () => {
    const { root, registry } = await setup();
    const files = fakeFileProvider();
    registry.register(files.provider);
    files.data.set('development:DB_PASSWORD', 'old');
    process.env.DB_PASSWORD = 'from-env';
    const log = jest.fn();
    const result = await handleDeleteSecret({ projectRoot: root, key: 'DB_PASSWORD', registry, yes: true, log });
    expect(result.deletedFrom.sort()).toEqual(['fake-files', 'os-keychain']);
    expect(result.notDeletable).toEqual(['env-secrets']);
    expect(files.data.size).toBe(0);
    expect(log.mock.calls.flat().join('\n')).toMatch(/environment variable/);
  });

  it('is a no-op for a secret that is not set', async () => {
    const root = await createSecretProject();
    roots.push(root);
    const log = jest.fn();
    const result = await handleDeleteSecret({ projectRoot: root, key: 'API_TOKEN', registry: await makeRegistry(root), yes: true, log });
    expect(result.held).toEqual([]);
    expect(log.mock.calls.flat().join('\n')).toMatch(/not set/);
  });

  it('errors for an unknown key', async () => {
    const root = await createSecretProject();
    roots.push(root);
    await expect(handleDeleteSecret({ projectRoot: root, key: 'NOPE', registry: await makeRegistry(root), yes: true })).rejects.toThrow(/No declared secret/);
  });

  it('keeps the encoded form out of everything it prints', async () => {
    const { root, registry } = await setup();
    const log = jest.fn();
    await handleDeleteSecret({ projectRoot: root, key: 'DB_PASSWORD', registry, yes: true, log });
    expect(JSON.stringify(log.mock.calls)).not.toContain(encodeValue(CANARY));
  });
});

