import { afterEach, describe, expect, it } from '@jest/globals';
import fs from 'node:fs/promises';
import path from 'node:path';
import { resolveProject, secretsMarkerPath } from '../resolution-engine';
import { DEFERRED_SECRET_PLACEHOLDER, SecretProviderRegistry, type SecretProvider } from '../secret-provider-registry';
import { createMemoryAdapter } from '../keychain/adapter-memory';
import { handleGetSecrets, SecretBackendUnreadableError } from '../../cli/get-secrets';
import { CANARY, createSecretProject } from '../../cli/__tests__/secret-fixture';

// @intent FEAT-018 phase 5 (AC-6.10): a selected backend that starts later is resolved in deferred mode; the real work happens in `config get --secrets`
describe('deferred resolve', () => {
  const roots: string[] = [];
  afterEach(async () => {
    for (const r of roots.splice(0)) await fs.rm(r, { recursive: true, force: true });
  });

  function emulator() {
    const state = { up: false, data: new Map<string, string>() };
    const provider: SecretProvider = {
      id: 'fake-emulator',
      priority: 250,
      supportsEnv: () => false,
      available: async () => state.up,
      prerequisites: () => ({ composeServices: ['fake-svc'] }),
      resolve: async (r) => {
        if (!state.up) throw Object.assign(new Error('down'), { degradesProvider: true, hint: 'fake emulator is down' });
        return state.data.get(`${r.env}:${r.componentInstanceKey}:${r.secretName}`);
      },
      store: async (r) => void state.data.set(`${r.env}:${r.componentInstanceKey}:${r.secretName}`, r.value),
    };
    return { state, provider };
  }
  async function setup() {
    const root = await createSecretProject();
    roots.push(root);
    await fs.mkdir(path.join(root, 'project'), { recursive: true });
    await fs.writeFile(path.join(root, 'project', 'config.json'), JSON.stringify({ development: { THONNAS_SECRETS_BACKEND: 'fake-emulator' } }));
    const em = emulator();
    const registry = await SecretProviderRegistry.create(root, { keychainAdapter: createMemoryAdapter(), env: {}, warn: () => undefined });
    registry.register(em.provider);
    return { root, registry, em };
  }
  const opts = (root: string, registry: SecretProviderRegistry, extra: object = {}) => ({
    rootDir: root,
    environments: ['development'],
    outputDir: path.join(root, 'project', 'generated', 'config'),
    skipInfraDerivations: true,
    secretRegistry: registry,
    ...extra,
  });
  const readAll = async (root: string): Promise<string> => {
    const out: string[] = [];
    const walk = async (d: string): Promise<void> => {
      for (const e of await fs.readdir(d, { withFileTypes: true }).catch(() => [])) {
        const f = path.join(d, e.name);
        if (e.isDirectory()) { if (e.name !== 'node_modules') await walk(f); } else out.push(await fs.readFile(f, 'utf8').catch(() => ''));
      }
    };
    await walk(root);
    return out.join('\n');
  };

  it('resolve with the backend down writes no secret value, no placeholder, and a deferred marker', async () => {
    const { root, registry, em } = await setup();
    await resolveProject(opts(root, registry));
    const marker = JSON.parse(await fs.readFile(secretsMarkerPath(root, 'development'), 'utf8'));
    expect(marker).toMatchObject({ env: 'development', deferred: true });
    const text = await readAll(root);
    expect(text).not.toContain(DEFERRED_SECRET_PLACEHOLDER);
    expect(text).not.toContain('thonnas-deferred-secret');
    expect(em.state.data.size).toBe(0); // nothing generated or stored while deferred
    expect(registry.degradedProviders()).toEqual([]);
  });

  it('get --secrets with the backend down is exit 3 and names the service', async () => {
    const { root, registry } = await setup();
    const err = (await handleGetSecrets({ projectRoot: root, registry }).catch((e) => e)) as SecretBackendUnreadableError;
    expect(err).toBeInstanceOf(SecretBackendUnreadableError);
    expect(err.exitCode).toBe(3);
    expect(err.message).toMatch(/fake-svc/);
  });

  it('once the backend is up, get --secrets generates the secret and a second run returns the same value', async () => {
    const { root, registry, em } = await setup();
    await resolveProject(opts(root, registry));
    em.state.up = true;
    for (const [instance, name] of [['api-main', 'DB_PASSWORD'], ['api-main', 'API_TOKEN']]) {
      await registry.store({ componentKey: 'api-main', componentInstanceKey: instance, secretName: name, env: 'development', value: CANARY });
    }
    const first = await handleGetSecrets({ projectRoot: root, registry });
    const second = await handleGetSecrets({ projectRoot: root, registry });
    expect(first.components['api-main'].SECRET__SESSION_SECRET).toBeTruthy();
    expect(second.components['api-main'].SECRET__SESSION_SECRET).toBe(first.components['api-main'].SECRET__SESSION_SECRET);
    expect(first.components['api-main'].SECRET__DB_PASSWORD).toBe(CANARY);
  });

  it('a required user-provided secret with the backend up but unset fails get --secrets (not resolve)', async () => {
    const { root, registry, em } = await setup();
    await resolveProject(opts(root, registry));
    em.state.up = true;
    await expect(handleGetSecrets({ projectRoot: root, registry })).rejects.toThrow();
  });

  it('deferSecrets:false reads for real (and fails when the backend is down)', async () => {
    const { root, registry } = await setup();
    await expect(resolveProject(opts(root, registry, { deferSecrets: false }))).rejects.toThrow();
  });

  it('a project without a selection is not deferred (marker has no deferred flag)', async () => {
    const root = await createSecretProject();
    roots.push(root);
    const registry = await SecretProviderRegistry.create(root, { keychainAdapter: createMemoryAdapter(), env: {}, warn: () => undefined });
    await registry.store({ componentKey: 'api-main', componentInstanceKey: 'api-main', secretName: 'DB_PASSWORD', env: 'development', value: CANARY });
    await registry.store({ componentKey: 'api-main', componentInstanceKey: 'api-main', secretName: 'API_TOKEN', env: 'development', value: CANARY });
    await resolveProject(opts(root, registry));
    const marker = JSON.parse(await fs.readFile(secretsMarkerPath(root, 'development'), 'utf8'));
    expect(marker.deferred).toBeUndefined();
  });
});

