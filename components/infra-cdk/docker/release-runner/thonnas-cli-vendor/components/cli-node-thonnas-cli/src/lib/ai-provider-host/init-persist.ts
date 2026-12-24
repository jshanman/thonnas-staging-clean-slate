/**
 * Host AI Provider — init persistence
 *
 * Persists the bootstrapped provider choice + its inputs:
 *  - secrets → the OS keychain, at user scope (FEAT-020, see `ai-credential-store`)
 *  - non-secrets + default provider key → CLI preferences (committed)
 *
 * A secret that came from the environment is never persisted. When no keychain
 * can be used, a typed secret is refused unless the user opted in to plaintext
 * files (`THONNAS_PLAINTEXT_SECRET_FILES=1`); only then is it written to the
 * gitignored legacy file `.thonnas/ai-provider-secrets.json`.
 *
 * `removeAiProviderConfig` reverses both for rollback (AC-1.4). Secrets use an
 * explicit `projectRoot` path (Phase 2 learning L-7); preferences go through the
 * existing cwd-rooted `ConfigManager`.
 */

import * as fs from 'fs-extra';
import * as path from 'path';
import { ConfigManager } from '../config-manager';
import { Logger } from '../logger';
import { ensureOperationalThonnasGitignored } from '../thonnas-gitignore';
import type { UserPreferences } from '../types';
import {
  AiCredentialStoreError,
  PLAINTEXT_OPT_IN_ENV,
  deleteAiKeychainSecrets,
  isPlaintextOptIn,
  resolveAiKeychain,
  writeAiKeychainSecrets,
  type AiCredentialStoreDeps,
} from './ai-credential-store';
import type { ResolvedAiProviderInputs } from './init-inputs';

type SecretsFile = Record<string, Record<string, string>>;

export type AiSecretBackend = 'os-keychain' | 'plaintext-file' | 'none';

export interface PersistAiProviderResult {
  /** Where the secrets typed in this run were stored. */
  backend: AiSecretBackend;
  /** Names of the secrets stored by this run. */
  storedSecrets: string[];
  /** Names of secrets left in the environment and deliberately not stored. */
  envSuppliedSecrets: string[];
}

// @intent Resolve the legacy plaintext provider-secrets file for a project root
export function aiProviderSecretsPath(projectRoot: string): string {
  return path.join(projectRoot, '.thonnas', 'ai-provider-secrets.json');
}

export interface LegacySecretsRead {
  exists: boolean;
  /** True when the file exists but is not a JSON object of providers. */
  corrupt: boolean;
  data: SecretsFile;
}

// @intent Read the legacy file and say whether it was unreadable, so nobody overwrites it blindly
export async function readLegacySecretsFile(projectRoot: string): Promise<LegacySecretsRead> {
  const p = aiProviderSecretsPath(projectRoot);
  if (!(await fs.pathExists(p))) return { exists: false, corrupt: false, data: {} };
  try {
    const parsed: unknown = await fs.readJson(p);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { exists: true, corrupt: true, data: {} };
    }
    return { exists: true, corrupt: false, data: parsed as SecretsFile };
  } catch {
    return { exists: true, corrupt: true, data: {} };
  }
}

export async function readSecretsFile(projectRoot: string): Promise<SecretsFile> {
  return (await readLegacySecretsFile(projectRoot)).data;
}

// @intent Write the legacy file owner-only; remove it when it holds nothing
async function writeLegacySecretsFile(projectRoot: string, all: SecretsFile): Promise<void> {
  const secretsPath = aiProviderSecretsPath(projectRoot);
  if (Object.keys(all).length === 0) {
    await fs.remove(secretsPath);
    return;
  }
  await fs.ensureDir(path.dirname(secretsPath));
  await fs.writeJson(secretsPath, all, { spaces: 2, mode: 0o600 });
  try {
    await fs.chmod(secretsPath, 0o600);
  } catch (error) {
    Logger.debug(`Could not restrict ${secretsPath}: ${(error as Error).message}`);
  }
  await ensureOperationalThonnasGitignored(projectRoot);
}

// @intent Drop named secrets for one provider from the legacy file, if it is readable
async function removeFromLegacyFile(
  projectRoot: string,
  providerKey: string,
  names?: string[],
): Promise<void> {
  const legacy = await readLegacySecretsFile(projectRoot);
  if (!legacy.exists || legacy.corrupt || !legacy.data[providerKey]) return;
  const all = { ...legacy.data };
  if (names) {
    const rest = { ...all[providerKey] };
    for (const name of names) delete rest[name];
    if (Object.keys(rest).length === 0) delete all[providerKey];
    else all[providerKey] = rest;
  } else {
    delete all[providerKey];
  }
  await writeLegacySecretsFile(projectRoot, all);
}

export interface MigrateLegacyAiSecretsResult {
  /** Provider keys whose secrets were moved into the keychain. */
  migrated: string[];
  /** Why nothing was moved, when the legacy file exists but was left alone. */
  skipped?: 'no-keychain' | 'corrupt';
}

// @intent Move every key in the legacy plaintext file into the keychain, then delete the file
export async function migrateLegacyAiSecrets(
  projectRoot: string,
  deps: AiCredentialStoreDeps = {},
): Promise<MigrateLegacyAiSecretsResult> {
  const legacy = await readLegacySecretsFile(projectRoot);
  if (!legacy.exists) return { migrated: [] };
  if (legacy.corrupt) return { migrated: [], skipped: 'corrupt' };
  const keychain = await resolveAiKeychain(deps);
  if (!keychain.available) return { migrated: [], skipped: 'no-keychain' };

  const migrated: string[] = [];
  for (const [providerKey, values] of Object.entries(legacy.data)) {
    const strings: Record<string, string> = {};
    for (const [name, value] of Object.entries(values ?? {})) {
      if (typeof value === 'string' && value !== '') strings[name] = value;
    }
    // writeAiKeychainSecrets confirms each read-back, so the file is only removed after a proven copy
    await writeAiKeychainSecrets(keychain.adapter, providerKey, strings);
    if (Object.keys(strings).length > 0) migrated.push(providerKey);
  }
  await fs.remove(aiProviderSecretsPath(projectRoot));
  return { migrated };
}

// @intent Persist provider choice + inputs: secrets to the keychain, the rest to preferences
export async function persistAiProviderConfig(
  projectRoot: string,
  providerKey: string,
  resolved: ResolvedAiProviderInputs,
  deps: AiCredentialStoreDeps = {},
): Promise<PersistAiProviderResult> {
  const envSupplied = new Set(resolved.envSupplied ?? []);
  const toStore: Record<string, string> = {};
  const envSuppliedSecrets: string[] = [];
  for (const [name, value] of Object.entries(resolved.secrets)) {
    if (envSupplied.has(name)) envSuppliedSecrets.push(name);
    else toStore[name] = value;
  }

  let backend: AiSecretBackend = 'none';
  const storedSecrets = Object.keys(toStore);
  if (storedSecrets.length > 0) {
    const keychain = await resolveAiKeychain(deps);
    if (keychain.available) {
      await writeAiKeychainSecrets(keychain.adapter, providerKey, toStore);
      // The keychain now owns these values; do not leave an older plaintext copy behind
      await removeFromLegacyFile(projectRoot, providerKey, storedSecrets);
      backend = 'os-keychain';
    } else if (isPlaintextOptIn(deps.env)) {
      const legacy = await readLegacySecretsFile(projectRoot);
      if (legacy.corrupt) {
        throw new AiCredentialStoreError(
          `${aiProviderSecretsPath(projectRoot)} is not valid JSON, so it was left untouched. Fix or delete it, then run the command again.`,
        );
      }
      const all = { ...legacy.data };
      all[providerKey] = { ...(all[providerKey] ?? {}), ...toStore };
      await writeLegacySecretsFile(projectRoot, all);
      backend = 'plaintext-file';
    } else {
      throw new AiCredentialStoreError(
        `The AI provider key cannot be stored safely: ${keychain.reason}\n` +
          `Use one of these:\n` +
          `  - set the key in your environment (it is then used directly and never stored)\n` +
          `  - choose the provider's interactive CLI login\n` +
          `  - set ${PLAINTEXT_OPT_IN_ENV}=1 to accept a plaintext, gitignored file in this project`,
      );
    }
  }

  const prefs = await ConfigManager.loadPreferences();
  const inputs = { ...(prefs.ai_provider_inputs ?? {}) };
  if (Object.keys(resolved.nonSecrets).length > 0) {
    inputs[providerKey] = { ...(inputs[providerKey] ?? {}), ...resolved.nonSecrets };
  }
  await ConfigManager.updatePreferences({
    default_ai_provider_lib: providerKey,
    ai_provider_inputs: inputs,
  });

  return { backend, storedSecrets, envSuppliedSecrets };
}

export interface RemoveAiProviderConfigOptions extends AiCredentialStoreDeps {
  /** Secret input names to remove from the keychain (the ones a failed run stored). */
  secretNames?: string[];
  /** Keep the provider choice and non-secret inputs; remove only the stored secrets. */
  keepPreferences?: boolean;
}

// @intent Reverse persistAiProviderConfig for bootstrap rollback (AC-1.4) and `ai logout`
export async function removeAiProviderConfig(
  projectRoot: string,
  providerKey: string,
  options: RemoveAiProviderConfigOptions = {},
): Promise<void> {
  const names = options.secretNames ?? [];
  if (names.length > 0) {
    const keychain = await resolveAiKeychain(options);
    if (keychain.available) {
      await deleteAiKeychainSecrets(keychain.adapter, providerKey, names);
    }
  }
  await removeFromLegacyFile(projectRoot, providerKey);

  if (options.keepPreferences) return;
  try {
    const prefs = await ConfigManager.loadPreferences();
    const inputs = { ...(prefs.ai_provider_inputs ?? {}) };
    delete inputs[providerKey];
    const updates: Partial<UserPreferences> = { ai_provider_inputs: inputs };
    if (prefs.default_ai_provider_lib === providerKey) {
      updates.default_ai_provider_lib = undefined;
    }
    await ConfigManager.updatePreferences(updates);
  } catch {
    // preferences may not exist yet; nothing to roll back
  }
}

