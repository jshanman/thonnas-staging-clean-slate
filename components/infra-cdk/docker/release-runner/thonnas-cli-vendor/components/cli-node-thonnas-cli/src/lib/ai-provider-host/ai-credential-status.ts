/**
 * Host AI Provider — read-only credential status (FEAT-020)
 *
 * Says where each of a provider's secret inputs comes from, for
 * `thonnas ai status` and `thonnas doctor ai`. It never returns a value.
 */

import { KeychainError } from '../../config/resolution/keychain/types';
import {
  readAiKeychainSecrets,
  resolveAiKeychain,
  type AiCredentialStoreDeps,
} from './ai-credential-store';
import { AUTH_METHOD_INPUT_NAME } from './init-auth-methods';
import { readLegacySecretsFile } from './init-persist';
import type { AiProviderManifest } from './manifest-types';
import { loadProjectPreferences } from './operation-prefs';
import { usesCliLogin } from './provider-secrets';

export type AiCredentialSource =
  | 'environment'
  | 'os-keychain'
  | 'plaintext-file'
  | 'cli-login'
  | 'missing';

export interface AiCredentialEntry {
  name: string;
  envAlias?: string;
  source: AiCredentialSource;
}

export interface AiCredentialStatus {
  provider: string;
  /** Saved auth method id, when the provider declares auth methods. */
  authMethod?: string;
  keychain: { available: boolean; reason?: string };
  secrets: AiCredentialEntry[];
}

export interface DescribeAiCredentialDeps extends AiCredentialStoreDeps {
  loadPrefs?: typeof loadProjectPreferences;
}

// @intent Report where each secret input of a provider is held, without reading values out
export async function describeAiCredential(
  projectRoot: string,
  providerKey: string,
  manifest: AiProviderManifest,
  deps: DescribeAiCredentialDeps = {},
): Promise<AiCredentialStatus> {
  const env = deps.env ?? process.env;
  const prefs = await (deps.loadPrefs ?? loadProjectPreferences)(projectRoot);
  const authMethod = prefs?.ai_provider_inputs?.[providerKey]?.[AUTH_METHOD_INPUT_NAME];
  const cliLogin = usesCliLogin(manifest, authMethod);

  let keychain: AiCredentialStatus['keychain'];
  let inKeychain: Record<string, string> = {};
  const specs = (manifest.inputs ?? []).filter((spec) => spec.secret);
  try {
    const state = await resolveAiKeychain(deps);
    if (state.available) {
      keychain = { available: true };
      inKeychain = await readAiKeychainSecrets(
        state.adapter,
        providerKey,
        specs.map((spec) => spec.name),
      );
    } else {
      keychain = { available: false, reason: state.reason };
    }
  } catch (error) {
    if (!(error instanceof KeychainError)) throw error;
    keychain = { available: false, reason: error.hint };
  }

  const legacy = (await readLegacySecretsFile(projectRoot)).data[providerKey] ?? {};

  const secrets = specs.map((spec): AiCredentialEntry => {
    let source: AiCredentialSource = 'missing';
    if (spec.env_alias && env[spec.env_alias]) source = 'environment';
    else if (inKeychain[spec.name] !== undefined) source = 'os-keychain';
    else if (legacy[spec.name]) source = 'plaintext-file';
    else if (cliLogin) source = 'cli-login';
    return { name: spec.name, envAlias: spec.env_alias, source };
  });

  return { provider: providerKey, authMethod, keychain, secrets };
}

const SOURCE_TEXT: Record<AiCredentialSource, string> = {
  environment: 'environment variable (not stored by thonnas)',
  'os-keychain': 'OS keychain (your user account)',
  'plaintext-file': 'plaintext file .thonnas/ai-provider-secrets.json',
  'cli-login': "provider's own sign-in (held outside thonnas)",
  missing: 'not set',
};

// @intent One human line per secret input, for status and doctor output
export function formatAiCredentialLines(status: AiCredentialStatus): string[] {
  if (status.secrets.length === 0) {
    return ['Credential:    none needed'];
  }
  return status.secrets.map((entry) => {
    const label = entry.envAlias ? `${entry.name} (${entry.envAlias})` : entry.name;
    return `Credential:    ${label}: ${SOURCE_TEXT[entry.source]}`;
  });
}

