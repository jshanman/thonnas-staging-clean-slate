/**
 * `thonnas pref` command — read and write preferences via dot-notation.
 *
 * Subcommands:
 *   thonnas pref get <key>          — print the preference value
 *   thonnas pref set <key> <value>  — persist a new preference value
 *
 * Use -g/--global for the user-level file ~/.thonnas/preferences/thonnas-cli.json (e.g. ai.global.enabled).
 * Use --pref-file <name> to target project/preferences/<name>.json (default: thonnas-cli).
 * Enables component/module preference files (e.g. --pref-file tm-session-lifecycle).
 */

import { Command } from 'commander';
import { ConfigManager } from '../../lib/config-manager';
import { OutputFormatter } from '../../lib/output-formatter';
import { findThonnasProjectRoot } from '../../lib/thonnas-project-root';
import { assertGlobalRootIsolatedInTests, getGlobalRoot } from '../../lib/thonnas-paths';
import {
  getGlobalPreferenceFilePath,
  getPreferenceFilePath,
  loadPreferenceFile,
  savePreferenceFile,
  getNestedFromObject,
  setNestedOnObject,
} from '../../lib/preference-file-helper';

const DEFAULT_PREF_FILE = 'thonnas-cli';

// @intent Resolve the user-level preference file; only the default file exists at user level
function resolveGlobalPrefFile(prefFile: string): string {
  if (prefFile !== DEFAULT_PREF_FILE) {
    throw new Error('--global cannot be combined with --pref-file: only the default thonnas-cli preferences exist at user level.');
  }
  assertGlobalRootIsolatedInTests();
  return getGlobalPreferenceFilePath(getGlobalRoot(), DEFAULT_PREF_FILE);
}

// @intent Register pref get/set subcommands; --pref-file selects which project/preferences/*.json to use
export function registerPrefCommand(parent: Command): void {
  const prefCmd = parent
    .command('pref')
    .description(
      'Manage preferences (default: project/preferences/thonnas-cli.json; use --pref-file for component/module files)',
    );

  prefCmd
    .command('get <key>')
    .description('Read a preference value (supports dot-notation, e.g. default_provider_inputs.ai-provider-ollama.base_url)')
    .option(
      '--pref-file <name>',
      `Preference file under project/preferences/ (default: ${DEFAULT_PREF_FILE}). E.g. tm-session-lifecycle.`,
      DEFAULT_PREF_FILE,
    )
    .option('-g, --global', 'Read the user-level preference file (~/.thonnas/preferences/thonnas-cli.json), e.g. ai.global.enabled')
    .action(async (key: string, arg2?: { prefFile?: string; global?: boolean } | Command) => {
      const opts = typeof (arg2 as Command)?.opts === 'function' ? (arg2 as Command).opts() : (arg2 as { prefFile?: string; global?: boolean } | undefined);
      const prefFile = opts?.prefFile ?? DEFAULT_PREF_FILE;
      try {
        let value: unknown;
        if (opts?.global) {
          const data = await loadPreferenceFile(resolveGlobalPrefFile(prefFile));
          value = getNestedFromObject(data, key);
        } else if (prefFile === DEFAULT_PREF_FILE) {
          if (key === 'mode' && process.env.THONNAS_MODE) {
            const envMode = process.env.THONNAS_MODE.toLowerCase();
            value = envMode === 'workspace' || envMode === 'project' ? envMode : await ConfigManager.getNestedPreference(key);
          } else {
            value = await ConfigManager.getNestedPreference(key);
          }
        } else {
          const projectRoot = findThonnasProjectRoot(process.cwd());
          const filePath = getPreferenceFilePath(projectRoot, prefFile);
          const data = await loadPreferenceFile(filePath);
          value = getNestedFromObject(data, key);
        }

        if (value === undefined) {
          OutputFormatter.warning(`Preference "${key}" is not set.`);
        } else if (typeof value === 'object' && value !== null) {
          console.log(JSON.stringify(value, null, 2));
        } else {
          console.log(String(value));
        }
      } catch (error: unknown) {
        OutputFormatter.error('Failed to read preference', error instanceof Error ? error : undefined);
        process.exit(1);
      }
    });

  prefCmd
    .command('set <key> <value>')
    .description('Write a preference value (supports dot-notation, e.g. default_provider_inputs.ai-provider-ollama.base_url "http://localhost:11434")')
    .option(
      '--pref-file <name>',
      `Preference file under project/preferences/ (default: ${DEFAULT_PREF_FILE}). File created if missing.`,
      DEFAULT_PREF_FILE,
    )
    .option('-g, --global', 'Write the user-level preference file (~/.thonnas/preferences/thonnas-cli.json), e.g. ai.global.enabled false')
    .action(async (key: string, rawValue: string, arg3?: { prefFile?: string; global?: boolean } | Command) => {
      const opts = typeof (arg3 as Command)?.opts === 'function' ? (arg3 as Command).opts() : (arg3 as { prefFile?: string; global?: boolean } | undefined);
      const prefFile = opts?.prefFile ?? DEFAULT_PREF_FILE;
      try {
        const value = coerceValue(rawValue);
        if (opts?.global) {
          const filePath = resolveGlobalPrefFile(prefFile);
          const data = await loadPreferenceFile(filePath);
          setNestedOnObject(data, key, value);
          await savePreferenceFile(filePath, data);
        } else if (prefFile === DEFAULT_PREF_FILE) {
          await ConfigManager.setNestedPreference(key, value);
        } else {
          const projectRoot = findThonnasProjectRoot(process.cwd());
          const filePath = getPreferenceFilePath(projectRoot, prefFile);
          const data = await loadPreferenceFile(filePath);
          setNestedOnObject(data, key, value);
          await savePreferenceFile(filePath, data);
        }
        OutputFormatter.success(`Set "${key}" = ${JSON.stringify(value)}`);
      } catch (error: unknown) {
        OutputFormatter.error('Failed to write preference', error instanceof Error ? error : undefined);
        process.exit(1);
      }
    });
}

/**
 * Coerce a CLI string argument to its natural JSON type:
 *  - "true" / "false" → boolean
 *  - numeric strings → number
 *  - everything else stays a string
 */
// @intent Coerce CLI string to boolean/number/string
function coerceValue(raw: string): unknown {
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  if (raw !== '' && !isNaN(Number(raw))) return Number(raw);
  return raw;
}

