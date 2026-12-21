/**
 * Host AI Provider — per-operation preferences resolution
 *
 * Reads `ai.operations.<id>` overrides from project/preferences/thonnas-cli.json
 * before falling back to lib capability resolution.
 */

import * as fs from 'fs-extra';
import * as path from 'path';
import type { UserPreferences } from '../types';

/** AI operations that support per-operation provider/model overrides. */
export type AiOperationId =
  | 'patch_merge'
  | 'patch_validation'
  | 'wiring_extraction'
  | 'module_removal'
  | 'ai_prompt';

export interface AiOperationOverride {
  provider_lib?: string;
  model?: string;
}

export interface AiPreferencesBlock {
  operations?: Partial<Record<AiOperationId, AiOperationOverride>>;
}

// @intent Load thonnas-cli.json from a explicit project root (testable, cwd-independent)
export async function loadProjectPreferences(projectRoot: string): Promise<UserPreferences> {
  const configFile = path.join(projectRoot, 'project', 'preferences', 'thonnas-cli.json');
  if (!(await fs.pathExists(configFile))) {
    return {};
  }
  try {
    return (await fs.readJson(configFile)) as UserPreferences;
  } catch {
    return {};
  }
}

// @intent Resolve optional provider_lib / model for a named AI operation
export function resolveOperationAiPrefs(
  prefs: UserPreferences,
  operation?: AiOperationId,
): AiOperationOverride | undefined {
  if (!operation) return undefined;
  const block = (prefs as UserPreferences & { ai?: AiPreferencesBlock }).ai;
  return block?.operations?.[operation];
}

