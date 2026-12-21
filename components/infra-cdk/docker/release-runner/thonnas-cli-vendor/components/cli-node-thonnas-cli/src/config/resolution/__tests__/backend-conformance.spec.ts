import { describe, expect, it } from '@jest/globals';
import { assertDegradesOnReadFailure, runBackendConformance, type BackendHarness } from './backend-conformance';
import { createOsKeychainProvider } from '../keychain/provider';
import { createMemoryAdapter } from '../keychain/adapter-memory';
import { KeychainError } from '../keychain/types';
import type { SecretProvider } from '../secret-provider-registry';

// @intent FEAT-018 phase 5 (P11): in-tree backends meet the conformance contract; a provider that hides read failures is caught
function fakeEmulator(): BackendHarness {
  const data = new Map<string, string>();
  let broken = false;
  const provider: SecretProvider = {
    id: 'fake-emulator',
    priority: 250,
    supportsEnv: () => true,
    resolve: async (r) => {
      if (broken) throw Object.assign(new Error('emulator returned HTTP 500'), { degradesProvider: true, hint: 'The fake emulator failed to answer; check its logs.' });
      return data.get(r.secretName);
    },
    store: async (r) => void data.set(r.secretName, r.value),
    delete: async (r) => void data.delete(r.secretName),
  };
  return { provider, breakReads: () => void (broken = true) };
}

runBackendConformance('fake emulator', fakeEmulator);

runBackendConformance('os-keychain (memory adapter)', () => {
  const adapter = createMemoryAdapter();
  const provider = createOsKeychainProvider({ projectRoot: process.cwd(), adapter, env: {} });
  return {
    provider,
    breakReads: () => {
      adapter.get = async () => {
        throw new KeychainError('locked', 'locked', 'Unlock the login keychain.');
      };
      (adapter as { getAll?: unknown }).getAll = undefined;
    },
  };
});

describe('conformance negative control', () => {
  it('flags a provider that returns undefined when a read fails', async () => {
    const hider: SecretProvider = { id: 'hider', priority: 1, supportsEnv: () => true, resolve: async () => undefined };
    await expect(assertDegradesOnReadFailure({ provider: hider, breakReads: () => undefined })).rejects.toThrow(/looks like "missing"/);
  });
  it('flags a degrading error without a hint', async () => {
    const hintless: SecretProvider = { id: 'h', priority: 1, supportsEnv: () => true, resolve: async () => { throw Object.assign(new Error('x'), { degradesProvider: true }); } };
    await expect(assertDegradesOnReadFailure({ provider: hintless, breakReads: () => undefined })).rejects.toThrow(/no hint/);
  });
  it('flags an error that does not degrade', async () => {
    const plain: SecretProvider = { id: 'p', priority: 1, supportsEnv: () => true, resolve: async () => { throw new Error('boom'); } };
    await expect(assertDegradesOnReadFailure({ provider: plain, breakReads: () => undefined })).rejects.toThrow(/did not mark/);
  });
});

