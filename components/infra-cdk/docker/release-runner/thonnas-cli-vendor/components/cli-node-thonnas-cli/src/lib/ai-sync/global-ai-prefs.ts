/**
 * User-level preferences for the global AI pass (FEAT-017 Phase 4, AC-6.4).
 *
 * Stored in `<global root>/.thonnas/preferences/thonnas-cli.json` (set with `thonnas pref set <key> <value> -g`):
 *   ai.global.enabled  boolean, default true
 *   ai.global.targets  list or comma-separated string of tool targets, default none (built-in defaults apply)
 * There is deliberately no `ai.global.features`: no opt-in feature can be enabled safely yet.
 */
import * as fs from 'fs-extra';
import { getGlobalPreferenceFilePath, getNestedFromObject, loadPreferenceFile } from '../preference-file-helper';
import { parseRulesyncTargets } from './rulesync-runner';

export const GLOBAL_PREF_FILE = 'thonnas-cli';

export interface GlobalAiPrefs {
  enabled?: boolean;
  targets?: string[];
}

export interface GlobalAiPrefsResult extends GlobalAiPrefs {
  /** Invalid values that were ignored (the default applies instead). */
  warnings: string[];
}

// @usecase GlobalLibSync@1.0.0
// @intent Read ai.global.enabled and ai.global.targets from the user-level preference file; missing file means defaults
export async function readGlobalAiPrefs(globalRoot: string): Promise<GlobalAiPrefsResult> {
  const warnings: string[] = [];
  const file = getGlobalPreferenceFilePath(globalRoot, GLOBAL_PREF_FILE);
  if (!(await fs.pathExists(file))) return { warnings };

  let data: Record<string, unknown>;
  try {
    data = await loadPreferenceFile(file);
  } catch (error) {
    return { warnings: [`Ignoring the user-level preferences: ${(error as Error).message}`] };
  }

  const result: GlobalAiPrefsResult = { warnings };

  const enabled = getNestedFromObject(data, 'ai.global.enabled');
  if (enabled !== undefined) {
    if (typeof enabled === 'boolean') result.enabled = enabled;
    else warnings.push(`Ignoring preference ai.global.enabled: expected true or false, got ${JSON.stringify(enabled)}.`);
  }

  const targets = getNestedFromObject(data, 'ai.global.targets');
  if (targets !== undefined) {
    const parsed =
      typeof targets === 'string'
        ? parseRulesyncTargets(targets)
        : Array.isArray(targets) && targets.every((t) => typeof t === 'string')
          ? parseRulesyncTargets(targets as string[])
          : undefined;
    if (parsed && parsed.length > 0) result.targets = parsed;
    else warnings.push(`Ignoring preference ai.global.targets: expected a list or comma-separated string of targets, got ${JSON.stringify(targets)}.`);
  }
  return result;
}

