/**
 * Host AI Provider — runtime secret application
 *
 * Loads gitignored `.thonnas/ai-provider-secrets.json` and maps declared
 * `inputs[].env_alias` values into the process environment before runtime calls.
 */

import type { AiProviderManifest } from './manifest-types';
import { aiProviderSecretsPath, readSecretsFile } from './init-persist';

// @intent Load persisted provider secrets for a project
export async function readProviderSecrets(
  projectRoot: string,
): Promise<Record<string, Record<string, string>>> {
  return readSecretsFile(projectRoot);
}

// @intent Apply a provider's secret inputs to env vars without overwriting existing values
export function applyProviderSecretsToEnv(
  providerKey: string,
  manifest: AiProviderManifest,
  secrets: Record<string, Record<string, string>>,
  env: NodeJS.ProcessEnv = process.env,
): void {
  const providerSecrets = secrets[providerKey] ?? {};
  for (const spec of manifest.inputs ?? []) {
    if (!spec.secret || !spec.env_alias) continue;
    const value = providerSecrets[spec.name];
    if (!value || env[spec.env_alias]) continue;
    env[spec.env_alias] = value;
  }
}

// @intent Load secrets from disk and apply env aliases for the active provider
export async function applyProviderSecretsForRuntime(
  projectRoot: string,
  providerKey: string,
  manifest: AiProviderManifest,
  env: NodeJS.ProcessEnv = process.env,
): Promise<void> {
  const secrets = await readProviderSecrets(projectRoot);
  applyProviderSecretsToEnv(providerKey, manifest, secrets, env);
}

