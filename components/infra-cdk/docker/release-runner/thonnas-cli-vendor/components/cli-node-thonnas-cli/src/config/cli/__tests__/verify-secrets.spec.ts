import { afterEach, describe, expect, it } from '@jest/globals';
import fs from 'node:fs/promises';
import path from 'node:path';
import { formatVerifySecrets, handleVerifySecrets, isRequiredSecret } from '../verify-secrets';
import { createMemoryAdapter } from '../../resolution/keychain/adapter-memory';
import { KeychainError } from '../../resolution/keychain/types';
import { CANARY, createSecretProject, makeRegistry } from './secret-fixture';
import type { SecretProvider } from '../../resolution/secret-provider-registry';

const roots: string[] = [];
afterEach(async () => {
  for (const r of roots.splice(0)) await fs.rm(r, { recursive: true, force: true });
});

const store = (registry: Awaited<ReturnType<typeof makeRegistry>>, secretName: string, env = 'development') =>
  registry.storeIn('os-keychain', { componentKey: 'api-main', componentInstanceKey: 'api-main', secretName, env, value: CANARY });

describe('config verify (handleVerifySecrets)', () => {
  it('lists every required secret that is not set, user-provided and generated alike', async () => {
    const root = await createSecretProject();
    roots.push(root);
    const registry = await makeRegistry(root, createMemoryAdapter());
    const result = await handleVerifySecrets({ projectRoot: root, env: 'development', registry });
    expect(result.allSet).toBe(false);
    expect(result.checked).toBe(3);
    expect(result.missing.map((m) => `${m.name}:${m.kind}`).sort()).toEqual(['API_TOKEN:user-provided', 'DB_PASSWORD:user-provided', 'SESSION_SECRET:generated']);
  });

  it('passes once every required secret is stored, and reports only the missing one before that', async () => {
    const root = await createSecretProject();
    roots.push(root);
    const registry = await makeRegistry(root, createMemoryAdapter());
    await store(registry, 'DB_PASSWORD');
    await store(registry, 'API_TOKEN');
    expect((await handleVerifySecrets({ projectRoot: root, env: 'development', registry })).missing.map((m) => m.name)).toEqual(['SESSION_SECRET']);
    await store(registry, 'SESSION_SECRET');
    const done = await handleVerifySecrets({ projectRoot: root, env: 'development', registry });
    expect(done.allSet).toBe(true);
    expect(done.missing).toEqual([]);
  });

  it('does not count optional secrets or secrets with a default', async () => {
    const root = await createSecretProject();
    roots.push(root);
    await fs.writeFile(
      path.join(root, 'components', 'api-main', 'thonnas-secrets.json'),
      JSON.stringify({
        imports: [],
        exports: [
          { name: 'DB_PASSWORD', sourceType: 'user-provided', required: true },
          { name: 'OPTIONAL_TOKEN', sourceType: 'user-provided', required: false },
          { name: 'READONLY_USER', sourceType: 'generated', default: 'readonly' },
        ],
      }),
    );
    const registry = await makeRegistry(root, createMemoryAdapter());
    const result = await handleVerifySecrets({ projectRoot: root, env: 'development', registry });
    expect(result.checked).toBe(1);
    expect(result.notRequired).toBe(2);
    expect(result.missing.map((m) => m.name)).toEqual(['DB_PASSWORD']);
  });

  it('fails with the backend hint when the secret store cannot be read, instead of calling everything missing', async () => {
    const root = await createSecretProject();
    roots.push(root);
    const locked = { ...createMemoryAdapter(), getAll: undefined as undefined, get: async () => { throw new KeychainError('locked', 'locked', 'Unlock the login keychain.'); } };
    const registry = await makeRegistry(root, locked);
    await expect(handleVerifySecrets({ projectRoot: root, env: 'development', registry })).rejects.toThrow(/Unlock the login keychain/);
  });

  it('tells the developer how to fix it and never prints a value', async () => {
    const root = await createSecretProject();
    roots.push(root);
    const registry = await makeRegistry(root, createMemoryAdapter());
    await store(registry, 'DB_PASSWORD');
    const text = formatVerifySecrets(await handleVerifySecrets({ projectRoot: root, env: 'development', registry })).join('\n');
    expect(text).toContain('thonnas config setup --env development');
    expect(text).toContain('thonnas config verify --env development');
    expect(text).toContain('API_TOKEN');
    expect(text).not.toContain(CANARY);
  });

  it('under a deploy slug, says the env can hold the secret for every slug and how to set it for this one only', async () => {
    const root = await createSecretProject();
    roots.push(root);
    const registry = await makeRegistry(root, createMemoryAdapter());
    const result = await handleVerifySecrets({ projectRoot: root, env: 'development', registry });
    const before = process.env.THONNAS_DEPLOY_SLUG;
    process.env.THONNAS_DEPLOY_SLUG = 'feat-1';
    try {
      const text = formatVerifySecrets(result).join('\n');
      expect(text).toContain('deploy slug feat-1: not set for it, and not set for development to inherit');
      expect(text).toContain('2. thonnas config setup --env development   (shared by development and every deploy slug of it; add --deploy-slug feat-1');
      expect(text).toContain('thonnas config verify --env development --deploy-slug feat-1');
    } finally {
      if (before === undefined) delete process.env.THONNAS_DEPLOY_SLUG;
      else process.env.THONNAS_DEPLOY_SLUG = before;
    }
    delete process.env.THONNAS_DEPLOY_SLUG;
    expect(formatVerifySecrets(result).join('\n')).toContain('  2. thonnas config setup --env development\n');
    if (before !== undefined) process.env.THONNAS_DEPLOY_SLUG = before;
  });

  describe('presence without reading values (exists)', () => {
    const presenceProvider = (held: Set<string>, over: Partial<SecretProvider> = {}) => {
      const calls = { resolve: 0, exists: 0 };
      const provider: SecretProvider = {
        id: 'presence-only',
        priority: 300,
        supportsEnv: () => true,
        resolve: async () => {
          calls.resolve += 1;
          throw new Error('resolve must not be called: the role cannot read values');
        },
        exists: async (r) => {
          calls.exists += 1;
          return held.has(r.secretName);
        },
        ...over,
      };
      return { provider, calls };
    };

    it('uses the provider exists check and never resolves the value', async () => {
      const root = await createSecretProject();
      roots.push(root);
      const registry = await makeRegistry(root, createMemoryAdapter());
      const { provider, calls } = presenceProvider(new Set(['DB_PASSWORD', 'API_TOKEN']));
      registry.register(provider);
      const result = await handleVerifySecrets({ projectRoot: root, env: 'beta', registry });
      expect(result.missing.map((m) => m.name)).toEqual(['SESSION_SECRET']);
      expect(calls.exists).toBeGreaterThanOrEqual(3);
      expect(calls.resolve).toBe(0);
    });

    it('is all set when exists is true for every required secret', async () => {
      const root = await createSecretProject();
      roots.push(root);
      const registry = await makeRegistry(root, createMemoryAdapter());
      registry.register(presenceProvider(new Set(['DB_PASSWORD', 'API_TOKEN', 'SESSION_SECRET'])).provider);
      expect((await handleVerifySecrets({ projectRoot: root, env: 'beta', registry })).allSet).toBe(true);
    });

    it('fails with the backend hint, not "missing", when the exists check is denied', async () => {
      const root = await createSecretProject();
      roots.push(root);
      const registry = await makeRegistry(root, createMemoryAdapter());
      const denied = Object.assign(new Error('denied'), { degradesProvider: true, hint: 'The pre-merge role needs secretsmanager:DescribeSecret.' });
      registry.register(
        presenceProvider(new Set(), {
          exists: async () => {
            throw denied;
          },
        }).provider,
      );
      await expect(handleVerifySecrets({ projectRoot: root, env: 'beta', registry })).rejects.toThrow(/DescribeSecret/);
    });

    it('falls back to resolve for providers without exists', async () => {
      const root = await createSecretProject();
      roots.push(root);
      const registry = await makeRegistry(root, createMemoryAdapter());
      await store(registry, 'DB_PASSWORD');
      const result = await handleVerifySecrets({ projectRoot: root, env: 'development', registry });
      expect(result.missing.map((m) => m.name)).not.toContain('DB_PASSWORD');
    });
  });

  it('isRequiredSecret: required unless optional or defaulted', () => {
    expect(isRequiredSecret({})).toBe(true);
    expect(isRequiredSecret({ optional: true })).toBe(false);
    expect(isRequiredSecret({ hasDefault: true })).toBe(false);
  });
});

