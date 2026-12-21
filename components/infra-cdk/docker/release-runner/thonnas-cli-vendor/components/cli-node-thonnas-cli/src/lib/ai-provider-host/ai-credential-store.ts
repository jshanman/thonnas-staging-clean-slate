/**
 * Host AI Provider — user-scope credential store (FEAT-020)
 *
 * AI provider keys belong to the person, not to a project, so they are kept in
 * the OS keychain under one machine-wide service (`thonnas/ai-provider`) with
 * the account `<providerKey>:<inputName>`. This reuses the FEAT-018 keychain
 * adapters directly: the `config` secret registry names entries by project,
 * environment and component, which is the wrong shape for a user-level key.
 *
 * Nothing here ever logs or returns a value in an error.
 */

import { accountName, decodeValue, encodeValue } from '../../config/resolution/keychain/codec';
import { isKeychainDisabled } from '../../config/resolution/keychain/provider';
import { selectKeychainAdapter } from '../../config/resolution/keychain/select';
import { KeychainError, type KeychainAdapter } from '../../config/resolution/keychain/types';

/** Two segments, so it can never collide with `thonnas/<project>/<env>`. */
export const AI_KEYCHAIN_SERVICE = 'thonnas/ai-provider';

/** Explicit opt-in that allows a plaintext key file when no keychain can be used. */
export const PLAINTEXT_OPT_IN_ENV = 'THONNAS_PLAINTEXT_SECRET_FILES';

export interface AiCredentialStoreDeps {
  env?: NodeJS.ProcessEnv;
  /** Overrides adapter selection (tests). `null` means "no keychain". */
  adapter?: KeychainAdapter | null;
}

export type AiKeychainState =
  | { available: true; adapter: KeychainAdapter }
  | { available: false; reason: string };

/** Thrown when a typed key has nowhere safe to go. Carries guidance, never a value. */
export class AiCredentialStoreError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AiCredentialStoreError';
  }
}

const availabilityCache = new WeakMap<KeychainAdapter, Promise<AiKeychainState>>();
// adapter -> providerKey -> inputName -> value (undefined = known absent); one keychain read per CLI run
const valueCache = new WeakMap<KeychainAdapter, Map<string, Map<string, string | undefined>>>();

// @intent True when the user explicitly accepted plaintext key files
export function isPlaintextOptIn(env: NodeJS.ProcessEnv = process.env): boolean {
  return env[PLAINTEXT_OPT_IN_ENV] === '1';
}

// selection key -> adapter; adapters are created per call by select.ts, so keep one per process to make the caches below hit
const selectedAdapters = new Map<string, KeychainAdapter | undefined>();

// @intent Pick the keychain adapter without probing it (no process is started here)
export function selectAiKeychainAdapter(
  deps: AiCredentialStoreDeps = {},
): { adapter: KeychainAdapter } | { adapter?: undefined; reason: string } {
  const env = deps.env ?? process.env;
  if (isKeychainDisabled(env)) {
    return { reason: 'The OS keychain is disabled (CI is set or THONNAS_DISABLE_KEYCHAIN=1).' };
  }
  let adapter = deps.adapter;
  if (adapter === undefined) {
    const key = `${env.THONNAS_KEYCHAIN_ADAPTER ?? ''}|${env.JEST_WORKER_ID ? 'jest' : ''}`;
    if (!selectedAdapters.has(key)) selectedAdapters.set(key, selectKeychainAdapter(env));
    adapter = selectedAdapters.get(key);
  }
  if (!adapter) return { reason: 'No OS keychain is available on this platform.' };
  return { adapter };
}

// @intent Probe the keychain once per adapter; only a clean "unavailable" falls through
export async function resolveAiKeychain(deps: AiCredentialStoreDeps = {}): Promise<AiKeychainState> {
  const selected = selectAiKeychainAdapter(deps);
  if (!selected.adapter) return { available: false, reason: selected.reason };
  const adapter = selected.adapter;
  let probe = availabilityCache.get(adapter);
  if (!probe) {
    probe = adapter.isAvailable().then(
      (a): AiKeychainState =>
        a.available
          ? { available: true, adapter }
          : { available: false, reason: a.reason ?? 'The OS keychain is not available.' },
      (error: unknown): AiKeychainState => {
        if (error instanceof KeychainError && error.kind === 'unavailable') {
          return { available: false, reason: error.hint };
        }
        // A locked or failing keychain is not "absent": never fall through to plaintext over it
        throw error;
      },
    );
    availabilityCache.set(adapter, probe);
  }
  return probe;
}

function cacheFor(adapter: KeychainAdapter, providerKey: string): Map<string, string | undefined> {
  let byProvider = valueCache.get(adapter);
  if (!byProvider) {
    byProvider = new Map();
    valueCache.set(adapter, byProvider);
  }
  let values = byProvider.get(providerKey);
  if (!values) {
    values = new Map();
    byProvider.set(providerKey, values);
  }
  return values;
}

// @intent Read named provider secrets from the keychain, cached for the process
export async function readAiKeychainSecrets(
  adapter: KeychainAdapter,
  providerKey: string,
  names: string[],
): Promise<Record<string, string>> {
  const cache = cacheFor(adapter, providerKey);
  const out: Record<string, string> = {};
  for (const name of names) {
    if (!cache.has(name)) {
      const encoded = await adapter.get(AI_KEYCHAIN_SERVICE, accountName(providerKey, name));
      cache.set(name, encoded === undefined ? undefined : decodeValue(encoded));
    }
    const value = cache.get(name);
    if (value !== undefined) out[name] = value;
  }
  return out;
}

// The Windows probe starts PowerShell (about half a second), the same cost as the read itself
const PROBE_IS_COSTLY = new Set(['windows-credential-manager']);

// @intent Read for an AI call with as few process spawns as possible; absent keychain reads as empty
export async function readAiSecretsForRun(
  providerKey: string,
  names: string[],
  deps: AiCredentialStoreDeps = {},
): Promise<Record<string, string>> {
  const selected = selectAiKeychainAdapter(deps);
  if (!selected.adapter) return {};
  const adapter = selected.adapter;
  if (!PROBE_IS_COSTLY.has(adapter.id)) {
    const state = await resolveAiKeychain(deps);
    return state.available ? readAiKeychainSecrets(adapter, providerKey, names) : {};
  }
  try {
    return await readAiKeychainSecrets(adapter, providerKey, names);
  } catch (error) {
    if (error instanceof KeychainError && error.kind === 'unavailable') return {};
    throw error;
  }
}

// @intent Write provider secrets to the keychain and confirm each one reads back
export async function writeAiKeychainSecrets(
  adapter: KeychainAdapter,
  providerKey: string,
  values: Record<string, string>,
): Promise<void> {
  const cache = cacheFor(adapter, providerKey);
  for (const [name, value] of Object.entries(values)) {
    const account = accountName(providerKey, name);
    const encoded = encodeValue(value);
    await adapter.set(AI_KEYCHAIN_SERVICE, account, encoded);
    cache.delete(name);
    const readBack = await adapter.get(AI_KEYCHAIN_SERVICE, account);
    if (readBack !== encoded) {
      throw new KeychainError(
        'failed',
        `The OS keychain did not return the value just stored for ${providerKey} (${name}).`,
      );
    }
    cache.set(name, value);
  }
}

// @intent Delete provider secrets from the keychain (missing entries are success)
export async function deleteAiKeychainSecrets(
  adapter: KeychainAdapter,
  providerKey: string,
  names: string[],
): Promise<void> {
  const cache = cacheFor(adapter, providerKey);
  for (const name of names) {
    await adapter.delete(AI_KEYCHAIN_SERVICE, accountName(providerKey, name));
    cache.set(name, undefined);
  }
}

