import { describe, expect, it } from '@jest/globals';
import { SecretProviderRegistry, type SecretProvider, type SecretResolutionRequest } from '../secret-provider-registry';

// @intent FEAT-018 phase 5 (P11): the contract every secret backend must meet. Only a clean not-found (or a backend that reports itself
// unavailable) means "absent"; every other read failure must degrade the provider, never read as missing (Phase 3 L-1).

export const CONFORMANCE_CANARY = 'conformance-canary-K9';

export interface BackendHarness {
  provider: SecretProvider;
  /** Make the next reads fail in a way that is NOT "not found" (server error, unreachable endpoint, locked store). */
  breakReads(): void | Promise<void>;
  /** Env the provider serves (default development). */
  env?: string;
}

export const request = (env = 'development', name = 'CONFORMANCE_SECRET'): SecretResolutionRequest => ({
  componentKey: 'conformance',
  componentInstanceKey: 'conformance',
  secretName: name,
  env,
});

/** Throws unless a failed read surfaces as a degrading error with a hint (and leaks no value). Exported so a negative control can run it. */
export async function assertDegradesOnReadFailure(harness: BackendHarness): Promise<void> {
  const env = harness.env ?? 'development';
  await harness.breakReads();
  let thrown: unknown;
  try {
    const value = await harness.provider.resolve(request(env));
    throw new Error(`read failure returned ${value === undefined ? 'undefined (looks like "missing")' : 'a value'} instead of throwing`);
  } catch (error) {
    thrown = error;
  }
  const e = thrown as { degradesProvider?: boolean; hint?: string; message?: string };
  if (e?.degradesProvider !== true) throw new Error(`read failure did not mark the provider as degraded: ${e?.message ?? String(thrown)}`);
  if (typeof e.hint !== 'string' || e.hint.trim() === '') throw new Error('degrading error has no hint');
  if (`${e.hint} ${e.message ?? ''}`.includes(CONFORMANCE_CANARY)) throw new Error('error text contains a secret value');
}

export function runBackendConformance(name: string, make: () => Promise<BackendHarness> | BackendHarness): void {
  describe(`secret backend conformance: ${name}`, () => {
    it('reads a missing secret as undefined (clean not-found)', async () => {
      const h = await make();
      expect(await h.provider.resolve(request(h.env))).toBeUndefined();
    });

    it('stores, reads back, deletes, and then reads undefined', async () => {
      const h = await make();
      await h.provider.store!({ ...request(h.env), value: CONFORMANCE_CANARY });
      expect(await h.provider.resolve(request(h.env))).toBe(CONFORMANCE_CANARY);
      await h.provider.delete!(request(h.env));
      expect(await h.provider.resolve(request(h.env))).toBeUndefined();
    });

    it('deleting something that is not there is not an error', async () => {
      const h = await make();
      await expect(h.provider.delete!(request(h.env, 'NEVER_SET'))).resolves.toBeUndefined();
    });

    it('a read failure degrades the provider with a hint (never "missing")', async () => {
      const h = await make();
      await assertDegradesOnReadFailure(h);
    });

    it('the registry marks it degraded, refuses to generate over it, and does not leak the value', async () => {
      const h = await make();
      const env = h.env ?? 'development';
      await h.provider.store!({ ...request(env), value: CONFORMANCE_CANARY });
      const registry = await SecretProviderRegistry.create(process.cwd(), { keychainAdapter: null, env: { THONNAS_SECRETS_BACKEND: h.provider.id }, warn: () => undefined });
      registry.register(h.provider);
      await h.breakReads();
      const found = await registry.resolveDetailed(request(env));
      expect(found).toBeUndefined();
      expect(registry.degradedProviders().map((d) => d.id)).toContain(h.provider.id);
      expect(() => registry.assertNotDegraded(env)).toThrow(/could not be read/);
      expect(JSON.stringify(registry.degradedProviders())).not.toContain(CONFORMANCE_CANARY);
    });
  });
}

