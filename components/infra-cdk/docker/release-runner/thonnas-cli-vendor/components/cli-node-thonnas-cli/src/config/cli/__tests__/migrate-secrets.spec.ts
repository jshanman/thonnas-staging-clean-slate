import { afterEach, describe, expect, it, jest } from '@jest/globals';
import fs from 'node:fs/promises';
import { handleMigrateSecrets } from '../migrate-secrets';
import { createMemoryAdapter } from '../../resolution/keychain/adapter-memory';
import { decodeValue } from '../../resolution/keychain/codec';
import { KeychainError, type KeychainAdapter } from '../../resolution/keychain/types';
import { CANARY, createSecretProject, fakeFileProvider, makeRegistry, scriptedPrompt } from './secret-fixture';

const roots: string[] = [];
afterEach(async () => {
  for (const r of roots.splice(0)) await fs.rm(r, { recursive: true, force: true });
});
const setup = async (adapter: KeychainAdapter = createMemoryAdapter()) => {
  const mem = adapter as ReturnType<typeof createMemoryAdapter>;
  const root = await createSecretProject();
  roots.push(root);
  const registry = await makeRegistry(root, adapter);
  const files = fakeFileProvider();
  registry.register(files.provider);
  files.data.set('development:DB_PASSWORD', CANARY);
  files.data.set('development:API_TOKEN', 'tok');
  return { root, registry, files, adapter: mem };
};

describe('migrate-secrets review fixes', () => {
  it('stops with the keychain hint when the keychain cannot be read, never planning a blind overwrite', async () => {
    const locked = { ...createMemoryAdapter(), getAll: undefined as undefined, get: async () => { throw new KeychainError('locked', 'locked', 'Unlock the login keychain.'); } };
    const { root, registry } = await setup(locked as unknown as KeychainAdapter);
    await expect(handleMigrateSecrets({ projectRoot: root, registry, yes: true, log: jest.fn() })).rejects.toThrow(/Unlock the login keychain/);
  });

  it('--delete-source keeps a second plaintext source whose value differs and reports it', async () => {
    const { root, registry, files } = await setup();
    const second = fakeFileProvider({ id: 'second-files', priority: 150 });
    registry.register(second.provider);
    second.data.set('development:DB_PASSWORD', 'a-different-value');
    const result = await handleMigrateSecrets({ projectRoot: root, registry, yes: true, deleteSource: true, log: jest.fn() });
    const item = result.items.find((i) => i.name === 'DB_PASSWORD')!;
    expect(item.keptSources).toEqual(['second-files']);
    expect(second.data.get('development:DB_PASSWORD')).toBe('a-different-value');
    expect(files.data.has('development:DB_PASSWORD')).toBe(false);
  });

  it('asks providers to keep a shared fallback file when deleting a source', async () => {
    const { root, registry, files } = await setup();
    const seen: Array<boolean | undefined> = [];
    const del = files.provider.delete!;
    files.provider.delete = async (r) => {
      seen.push(r.keepSharedFallback);
      return del(r);
    };
    await handleMigrateSecrets({ projectRoot: root, registry, yes: true, deleteSource: true, log: jest.fn() });
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every((v) => v === true)).toBe(true);
  });
});

describe('migrate-secrets (AC-6.5)', () => {
  it('--dry-run lists names and providers, changes nothing and prints no value', async () => {
    const { root, registry, files, adapter } = await setup();
    const log = jest.fn();
    const result = await handleMigrateSecrets({ projectRoot: root, registry, dryRun: true, log });
    expect(result.counts['would-migrate']).toBe(2);
    expect(result.items.map((i) => i.name).sort()).toEqual(['API_TOKEN', 'DB_PASSWORD']);
    expect(adapter.dump().size).toBe(0);
    expect(files.data.size).toBe(2);
    expect(JSON.stringify([result, log.mock.calls])).not.toContain(CANARY);
  });

  it('copies into the keychain after confirmation and keeps the source by default', async () => {
    const { root, registry, files, adapter } = await setup();
    const prompt = scriptedPrompt(['y']);
    const result = await handleMigrateSecrets({ projectRoot: root, registry, prompt, log: jest.fn() });
    expect(result.counts.migrated).toBe(2);
    expect([...adapter.dump().values()].map(decodeValue).sort()).toEqual([CANARY, 'tok'].sort());
    expect(files.data.size).toBe(2);
    expect(result.items.every((i) => !i.sourceDeleted)).toBe(true);
  });

  it('--delete-source removes the plaintext only after a verified read-back', async () => {
    const { root, registry, files } = await setup();
    const result = await handleMigrateSecrets({ projectRoot: root, registry, yes: true, deleteSource: true, log: jest.fn() });
    expect(result.items.every((i) => i.sourceDeleted)).toBe(true);
    expect(files.data.size).toBe(0);
  });

  it('keeps the source when the keychain read-back does not match', async () => {
    const bad: KeychainAdapter = { ...createMemoryAdapter(), set: async () => undefined };
    const { root, registry, files } = await setup(bad);
    const result = await handleMigrateSecrets({ projectRoot: root, registry, yes: true, deleteSource: true, log: jest.fn() });
    expect(result.counts.failed).toBe(2);
    expect(files.data.size).toBe(2);
  });

  it('reports a conflict instead of overwriting when the keychain already has a different value', async () => {
    const { root, registry, files } = await setup();
    await registry.storeIn('os-keychain', { componentKey: 'api-main', componentInstanceKey: 'api-main', secretName: 'DB_PASSWORD', env: 'development', value: 'different' });
    const result = await handleMigrateSecrets({ projectRoot: root, registry, yes: true, deleteSource: true, log: jest.fn() });
    const db = result.items.find((i) => i.name === 'DB_PASSWORD')!;
    expect(db.status).toBe('conflict');
    expect(db.sourceDeleted).toBe(false);
    expect(files.data.get('development:DB_PASSWORD')).toBe(CANARY);
  });

  it('treats an identical keychain copy as already migrated', async () => {
    const { root, registry } = await setup();
    await registry.storeIn('os-keychain', { componentKey: 'api-main', componentInstanceKey: 'api-main', secretName: 'DB_PASSWORD', env: 'development', value: CANARY });
    const result = await handleMigrateSecrets({ projectRoot: root, registry, yes: true, log: jest.fn() });
    expect(result.items.find((i) => i.name === 'DB_PASSWORD')!.status).toBe('already-in-keychain');
  });

  it('refuses without --yes when not interactive, and cancels on no', async () => {
    const { root, registry, adapter } = await setup();
    await expect(handleMigrateSecrets({ projectRoot: root, registry, nonInteractive: true, log: jest.fn() })).rejects.toThrow(/--yes/);
    const result = await handleMigrateSecrets({ projectRoot: root, registry, prompt: scriptedPrompt(['n']), log: jest.fn() });
    expect(result.cancelled).toBe(true);
    expect(adapter.dump().size).toBe(0);
  });

  it('refuses cloud envs and an unavailable keychain', async () => {
    const { root, registry } = await setup();
    await expect(handleMigrateSecrets({ projectRoot: root, registry, env: 'beta', yes: true })).rejects.toThrow(/nothing to migrate/);
    const root2 = await createSecretProject();
    roots.push(root2);
    const off = await makeRegistry(root2, { ...createMemoryAdapter(), isAvailable: async () => ({ available: false, reason: 'No keyring.' }) });
    await expect(handleMigrateSecrets({ projectRoot: root2, registry: off, yes: true })).rejects.toThrow(/No keyring/);
  });

  it('reports nothing to do when no plaintext secrets exist', async () => {
    const root = await createSecretProject();
    roots.push(root);
    const log = jest.fn();
    const result = await handleMigrateSecrets({ projectRoot: root, registry: await makeRegistry(root), yes: true, log });
    expect(result.items).toEqual([]);
    expect(log.mock.calls.flat().join('\n')).toMatch(/nothing to migrate/);
  });
});

