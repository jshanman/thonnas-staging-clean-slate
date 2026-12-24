/**
 * Host AI Provider — runtime secret application (FEAT-020)
 *
 * Resolves a provider's declared secret inputs (`inputs[].secret` with an
 * `env_alias`) from the OS keychain and exposes them to the provider runtime
 * only while one of its calls is in flight. A value already present in the
 * environment always wins and is never touched.
 *
 * A legacy plaintext `.thonnas/ai-provider-secrets.json` is moved into the
 * keychain the first time it is seen; when no keychain can be used it is still
 * read, with a warning.
 */

import { KeychainError } from '../../config/resolution/keychain/types';
import { Logger } from '../logger';
import { readAiSecretsForRun, type AiCredentialStoreDeps } from './ai-credential-store';
import type { AiProviderRuntime } from './contract';
import { aiProviderSecretsPath, migrateLegacyAiSecrets, readLegacySecretsFile } from './init-persist';
import type { AiProviderInputSpec, AiProviderManifest } from './manifest-types';

/** env var name → secret value, for the aliases the environment does not already set. */
export type ProviderSecretEnv = Record<string, string>;

const warned = new Set<string>();
function warnOnce(key: string, message: string): void {
  if (warned.has(key)) return;
  warned.add(key);
  Logger.warn(message);
}

function secretSpecs(manifest: AiProviderManifest): AiProviderInputSpec[] {
  return (manifest.inputs ?? []).filter((spec) => spec.secret && spec.env_alias);
}

// @intent True when the saved auth method is a CLI login, so there is no key to look up
export function usesCliLogin(manifest: AiProviderManifest, authMethodId: string | undefined): boolean {
  if (!authMethodId) return false;
  // Built-in "already signed in": the provider authenticates itself, thonnas holds nothing
  if (authMethodId === 'preauthenticated') return true;
  const method = manifest.auth_methods?.find((m) => m.id === authMethodId);
  return Boolean(method && !method.input?.trim());
}

// @intent Map secret values to env aliases without overwriting what the environment holds
export function buildProviderSecretEnv(
  manifest: AiProviderManifest,
  values: Record<string, string>,
  env: NodeJS.ProcessEnv = process.env,
): ProviderSecretEnv {
  const out: ProviderSecretEnv = {};
  for (const spec of secretSpecs(manifest)) {
    const value = values[spec.name];
    if (!value || env[spec.env_alias!]) continue;
    out[spec.env_alias!] = value;
  }
  return out;
}

export interface LoadProviderSecretEnvOptions extends AiCredentialStoreDeps {
  /** Saved `auth_method` for this provider; a CLI-login method skips the keychain read. */
  authMethodId?: string;
}

// @intent Resolve the provider's secret env for this run: environment, then keychain, then legacy file
export async function loadProviderSecretEnv(
  projectRoot: string,
  providerKey: string,
  manifest: AiProviderManifest,
  options: LoadProviderSecretEnvOptions = {},
): Promise<ProviderSecretEnv> {
  const env = options.env ?? process.env;
  const needed = secretSpecs(manifest).filter((spec) => !env[spec.env_alias!]);
  if (needed.length === 0) return {};
  const names = needed.map((spec) => spec.name);

  let values: Record<string, string> = {};
  try {
    const migration = await migrateLegacyAiSecrets(projectRoot, options);
    if (migration.migrated.length > 0) {
      Logger.info(
        `Moved AI provider keys (${migration.migrated.join(', ')}) from ${aiProviderSecretsPath(projectRoot)} into the OS keychain and deleted the file.`,
      );
    } else if (migration.skipped === 'corrupt') {
      warnOnce(
        `corrupt:${projectRoot}`,
        `${aiProviderSecretsPath(projectRoot)} is not valid JSON and was ignored. Fix or delete it.`,
      );
    }

    if (!usesCliLogin(manifest, options.authMethodId)) {
      values = await readAiSecretsForRun(providerKey, names, options);
    }
  } catch (error) {
    if (!(error instanceof KeychainError)) throw error;
    // A locked or failing keychain must not stop a provider that is logged in another way
    warnOnce(`keychain:${error.kind}`, `The OS keychain could not be read (${error.kind}): ${error.hint}`);
  }

  if (Object.keys(values).length < names.length) {
    const legacy = await readLegacySecretsFile(projectRoot);
    const fromFile = legacy.data[providerKey] ?? {};
    const used = names.filter((name) => values[name] === undefined && fromFile[name]);
    if (used.length > 0) {
      values = { ...fromFile, ...values };
      warnOnce(
        `plaintext:${projectRoot}`,
        `Reading the AI provider key from the plaintext file ${aiProviderSecretsPath(projectRoot)} because the OS keychain is not in use here.`,
      );
    }
  }

  return buildProviderSecretEnv(manifest, values, env);
}

// alias → number of in-flight calls that set it (so parallel calls do not unset each other)
const inFlight = new WeakMap<NodeJS.ProcessEnv, Map<string, number>>();

// @intent Expose secret env vars only while `fn` runs, then remove the ones this call added
export async function withProviderSecretEnv<T>(
  secretEnv: ProviderSecretEnv,
  fn: () => Promise<T> | T,
  env: NodeJS.ProcessEnv = process.env,
): Promise<T> {
  const aliases = Object.keys(secretEnv);
  if (aliases.length === 0) return fn();
  let counts = inFlight.get(env);
  if (!counts) {
    counts = new Map();
    inFlight.set(env, counts);
  }
  const held: string[] = [];
  for (const alias of aliases) {
    const count = counts.get(alias) ?? 0;
    if (count === 0 && env[alias]) continue; // set by someone else: leave it alone
    if (count === 0) env[alias] = secretEnv[alias];
    counts.set(alias, count + 1);
    held.push(alias);
  }
  try {
    return await fn();
  } finally {
    for (const alias of held) {
      const count = (counts.get(alias) ?? 1) - 1;
      if (count <= 0) {
        counts.delete(alias);
        delete env[alias];
      } else {
        counts.set(alias, count);
      }
    }
  }
}

// @intent Wrap a provider runtime so every call runs with the secret env scoped to that call
export function wrapRuntimeWithSecretEnv(
  runtime: AiProviderRuntime,
  secretEnv: ProviderSecretEnv,
  env: NodeJS.ProcessEnv = process.env,
): AiProviderRuntime {
  if (Object.keys(secretEnv).length === 0) return runtime;
  const scoped = <A extends unknown[], R>(fn: (...args: A) => Promise<R>) =>
    (...args: A): Promise<R> => withProviderSecretEnv(secretEnv, () => fn(...args), env);
  const wrapped: AiProviderRuntime = {
    get defaultModel() {
      return runtime.defaultModel;
    },
    isAvailable: scoped((model?: string) => runtime.isAvailable(model)),
    merge: scoped((req) => runtime.merge(req)),
  };
  if (typeof runtime.validateMerge === 'function') {
    wrapped.validateMerge = scoped((req) => runtime.validateMerge!(req));
  }
  if (typeof runtime.prompt === 'function') {
    wrapped.prompt = scoped((req) => runtime.prompt!(req));
  }
  return wrapped;
}

