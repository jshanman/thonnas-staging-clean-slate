import { afterEach, describe, expect, it } from '@jest/globals';
import fs from 'node:fs/promises';
import path from 'node:path';
import { handleBackend, formatBackend } from '../backend';
import { SecretProviderRegistry, type SecretProvider } from '../../resolution/secret-provider-registry';
import { createMemoryAdapter } from '../../resolution/keychain/adapter-memory';
import { createSecretProject } from './secret-fixture';

// @intent FEAT-018 phase 5 (AC-6.9, 6.10): config backend reports selection, prerequisites and readiness without reading any secret
describe('handleBackend', () => {
  const roots: string[] = [];
  afterEach(async () => {
    for (const r of roots.splice(0)) await fs.rm(r, { recursive: true, force: true });
  });
  async function make(selection?: string, over: Partial<SecretProvider> = {}, adapter = createMemoryAdapter()) {
    const root = await createSecretProject();
    roots.push(root);
    if (selection) {
      await fs.mkdir(path.join(root, 'project'), { recursive: true });
      await fs.writeFile(path.join(root, 'project', 'config.json'), JSON.stringify({ development: { THONNAS_SECRETS_BACKEND: selection } }));
    }
    const registry = await SecretProviderRegistry.create(root, { keychainAdapter: adapter, env: {}, warn: () => undefined });
    registry.register({ id: 'fake-emulator', priority: 250, supportsEnv: () => false, resolve: async () => undefined, available: async () => false, prerequisites: () => ({ composeServices: ['fake-svc'] }), ...over });
    return { root, registry };
  }

  it('reports the keychain default', async () => {
    const { root, registry } = await make();
    const r = await handleBackend({ projectRoot: root, registry });
    expect(r).toEqual({ schemaVersion: 1, env: 'development', backend: { id: 'os-keychain', source: 'default', prerequisites: { composeServices: [] }, ready: true } });
  });
  it('reports a selected backend that is not ready, with its prerequisites', async () => {
    const { root, registry } = await make('fake-emulator');
    const r = await handleBackend({ projectRoot: root, registry });
    expect(r.backend).toEqual({ id: 'fake-emulator', source: 'project-env', prerequisites: { composeServices: ['fake-svc'] }, ready: false });
    expect(formatBackend(r).join('\n')).toMatch(/fake-svc/);
  });
  it('includes a start script when the provider declares one', async () => {
    const { root, registry } = await make('fake-emulator', { prerequisites: () => ({ composeServices: ['a'], startScript: 'components/x/scripts/start.development.sh' }) });
    expect((await handleBackend({ projectRoot: root, registry })).backend.prerequisites.startScript).toBe('components/x/scripts/start.development.sh');
  });
  it('fails with the discovered ids for an unknown selection', async () => {
    const { root, registry } = await make('nope');
    await expect(handleBackend({ projectRoot: root, registry })).rejects.toThrow(/Available backends:.*os-keychain/s);
  });
  it('exit code 3 for a backend that degrades', async () => {
    const { root, registry } = await make('fake-emulator', { available: async () => { throw Object.assign(new Error('x'), { degradesProvider: true, hint: 'Unlock it.' }); } });
    await expect(handleBackend({ projectRoot: root, registry })).rejects.toMatchObject({ exitCode: 3, message: 'Unlock it.' });
  });
});

