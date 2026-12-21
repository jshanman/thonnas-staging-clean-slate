/**
 * Host AI Provider — init persistence
 *
 * Persists the bootstrapped provider choice + its inputs:
 *  - secrets → gitignored `.thonnas/ai-provider-secrets.json` (keyed by provider)
 *  - non-secrets + default provider key → CLI preferences (committed)
 *
 * `removeAiProviderConfig` reverses both for rollback (AC-1.4). Secrets use an
 * explicit `projectRoot` path (Phase 2 learning L-7); preferences go through the
 * existing cwd-rooted `ConfigManager`.
 */

import * as fs from 'fs-extra';
import * as path from 'path';
import { ConfigManager } from '../config-manager';
import { ensureOperationalThonnasGitignored } from '../thonnas-gitignore';
import type { UserPreferences } from '../types';
import type { ResolvedAiProviderInputs } from './init-inputs';

// @intent Resolve the gitignored provider-secrets file for a project root
export function aiProviderSecretsPath(projectRoot: string): string {
  return path.join(projectRoot, '.thonnas', 'ai-provider-secrets.json');
}

export async function readSecretsFile(projectRoot: string): Promise<Record<string, Record<string, string>>> {
  const p = aiProviderSecretsPath(projectRoot);
  if (!(await fs.pathExists(p))) return {};
  try {
    return (await fs.readJson(p)) as Record<string, Record<string, string>>;
  } catch {
    return {};
  }
}

// @intent Persist provider choice + inputs to secrets file and preferences
export async function persistAiProviderConfig(
  projectRoot: string,
  providerKey: string,
  resolved: ResolvedAiProviderInputs,
): Promise<void> {
  if (Object.keys(resolved.secrets).length > 0) {
    const all = await readSecretsFile(projectRoot);
    all[providerKey] = { ...(all[providerKey] ?? {}), ...resolved.secrets };
    const secretsPath = aiProviderSecretsPath(projectRoot);
    await fs.ensureDir(path.dirname(secretsPath));
    await fs.writeJson(secretsPath, all, { spaces: 2 });
    await ensureOperationalThonnasGitignored(projectRoot);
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
}

// @intent Reverse persistAiProviderConfig for bootstrap rollback (AC-1.4)
export async function removeAiProviderConfig(
  projectRoot: string,
  providerKey: string,
): Promise<void> {
  const secretsPath = aiProviderSecretsPath(projectRoot);
  if (await fs.pathExists(secretsPath)) {
    const all = await readSecretsFile(projectRoot);
    delete all[providerKey];
    if (Object.keys(all).length === 0) {
      await fs.remove(secretsPath);
    } else {
      await fs.writeJson(secretsPath, all, { spaces: 2 });
    }
  }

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

