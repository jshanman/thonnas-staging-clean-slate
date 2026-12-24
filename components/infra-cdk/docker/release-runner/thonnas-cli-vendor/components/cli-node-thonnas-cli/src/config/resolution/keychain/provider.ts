import path from 'node:path';
import type { SecretProvider, SecretResolutionRequest, SecretStoreRequest } from '../secret-provider-registry';
import { resolveThonnasProjectNameSync } from '../../utils/project-config';
import { accountName, decodeValue, encodeValue, serviceName } from './codec';
import { KeychainError, type KeychainAdapter, type KeychainAvailability } from './types';

// @intent Built-in writable OS-keychain secret provider, the default store for local environments (FEAT-018 phase 3, AC-6.1/6.2/6.7)

export const OS_KEYCHAIN_PROVIDER_ID = 'os-keychain';
export const OS_KEYCHAIN_PRIORITY = 300;

const LOCAL_ENVS = new Set(['development', 'local']);

// @intent Local envs the keychain serves: development, local, feature/*, ephemeral/* (cloud envs keep their own backends)
export function isKeychainLocalEnv(env: string | undefined): boolean {
  if (!env) return true;
  return LOCAL_ENVS.has(env) || env.startsWith('feature/') || env.startsWith('ephemeral/');
}

// @intent P6: the keychain is off in CI and when explicitly disabled, so env vars and cloud backends resolve exactly as before
export function isCiEnv(env: NodeJS.ProcessEnv = process.env): boolean {
  const ci = env.CI;
  return Boolean(ci) && ci !== '0' && ci!.toLowerCase() !== 'false';
}

export function isKeychainDisabled(env: NodeJS.ProcessEnv = process.env): boolean {
  if (isCiEnv(env)) return true;
  const off = env.THONNAS_DISABLE_KEYCHAIN;
  return off === '1' || off?.toLowerCase() === 'true';
}

export interface OsKeychainOptions {
  projectRoot: string;
  adapter: KeychainAdapter;
  env?: NodeJS.ProcessEnv;
  /** Overrides project-name resolution (tests). */
  projectName?: string;
}

export type OsKeychainProvider = SecretProvider & {
  insecureAtRest: false;
  available(): Promise<boolean>;
};

export function createOsKeychainProvider(options: OsKeychainOptions): OsKeychainProvider {
  const { adapter, projectRoot } = options;
  const procEnv = options.env ?? process.env;
  let availability: Promise<KeychainAvailability> | undefined;
  let known: KeychainAvailability | undefined;
  // service -> account -> encoded value (prefetched in one call where the adapter supports it)
  const prefetched = new Map<string, Map<string, string>>();
  const cache = new Map<string, string | undefined>();

  const projectName = (env: string): string =>
    options.projectName ?? resolveThonnasProjectNameSync(projectRoot, env) ?? path.basename(path.resolve(projectRoot));

  const checkAvailable = (): Promise<KeychainAvailability> => {
    // @intent Review fix: only a clean negative probe or kind 'unavailable' means unavailable; a probe timeout/failure is a degraded
    // keychain and is rethrown so the registry refuses to fall through to plaintext or generate over it
    availability ??= adapter.isAvailable().then(
      (a) => {
        known = a;
        return a;
      },
      (error: unknown) => {
        if (error instanceof KeychainError && error.kind === 'unavailable') {
          known = { available: false, reason: error.hint };
          return known;
        }
        throw error instanceof KeychainError
          ? error
          : new KeychainError('failed', 'The OS keychain could not be probed.', 'The OS keychain could not be reached. Check that it is unlocked and reachable, or set THONNAS_DISABLE_KEYCHAIN=1 to use environment variables.');
      },
    );
    return availability;
  };

  const target = (request: Pick<SecretResolutionRequest, 'env' | 'componentInstanceKey' | 'secretName'>) => {
    const service = serviceName(projectName(request.env), request.env);
    const account = accountName(request.componentInstanceKey, request.secretName);
    return { service, account, key: `${service}\u0000${account}` };
  };

  const provider: OsKeychainProvider = {
    id: OS_KEYCHAIN_PROVIDER_ID,
    priority: OS_KEYCHAIN_PRIORITY,
    insecureAtRest: false,
    supportsEnv: (env) => isKeychainLocalEnv(env) && !isKeychainDisabled(procEnv),
    available: async () => (await checkAvailable()).available,
    activationHint(env) {
      if (!isKeychainLocalEnv(env)) return undefined;
      if (isKeychainDisabled(procEnv)) {
        return 'The OS keychain is disabled (CI is set or THONNAS_DISABLE_KEYCHAIN=1). Provide the secret through an environment variable or your project\'s configured secret backend.';
      }
      if (known && !known.available && known.reason) return known.reason;
      return 'The OS keychain is the default store for local environments. If it is locked or unavailable, unlock it, install the platform keyring tool (Linux: libsecret-tools), or set THONNAS_DISABLE_KEYCHAIN=1 to use environment variables.';
    },
    async resolve(request: SecretResolutionRequest): Promise<string | undefined> {
      const { service, account, key } = target(request);
      if (!(await checkAvailable()).available) return undefined;
      if (cache.has(key)) {
        const hit = cache.get(key);
        return hit === undefined ? undefined : decodeValue(hit);
      }
      if (adapter.getAll && !prefetched.has(service)) {
        prefetched.set(service, await adapter.getAll(service));
      }
      const all = prefetched.get(service);
      const encoded = all ? all.get(account) : await adapter.get(service, account);
      cache.set(key, encoded);
      return encoded === undefined ? undefined : decodeValue(encoded);
    },
    async store(request: SecretStoreRequest): Promise<void> {
      const { service, account, key } = target(request);
      const a = await checkAvailable();
      if (!a.available) {
        throw new KeychainError('unavailable', `The OS keychain is not available. ${a.reason ?? ''}`.trim(), a.reason);
      }
      const encoded = encodeValue(request.value);
      await adapter.set(service, account, encoded);
      // Invalidate rather than remember the written value, so the next read (e.g. migrate-secrets read-back) really hits the keychain
      cache.delete(key);
      prefetched.delete(service);
    },
    async delete(request): Promise<void> {
      const { service, account, key } = target(request);
      if (!(await checkAvailable()).available) return;
      await adapter.delete(service, account);
      cache.delete(key);
      prefetched.delete(service);
    },
  };
  return provider;
}

