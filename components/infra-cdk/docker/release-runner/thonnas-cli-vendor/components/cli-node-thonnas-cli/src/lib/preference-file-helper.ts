/**
 * Read/write arbitrary preference files under project/preferences/<name>.json
 * with dot-notation get/set. Used by `thonnas pref --pref-file <name>` for
 * component and module preference files.
 */

import * as fs from 'fs-extra';
import * as path from 'path';

/** Safe filename stem: alphanumeric, hyphen, underscore only (no path separators or .json) */
const PREF_FILE_NAME_REGEX = /^[a-zA-Z0-9_-]+$/;

/**
 * Resolve project/preferences/<name>.json path. Validates name for safety.
 */
export function getPreferenceFilePath(projectRoot: string, prefFileName: string): string {
  assertPrefFileName(prefFileName);
  return path.join(projectRoot, 'project', 'preferences', `${prefFileName}.json`);
}

function assertPrefFileName(prefFileName: string): void {
  if (!PREF_FILE_NAME_REGEX.test(prefFileName)) {
    throw new Error(
      `Invalid --pref-file name "${prefFileName}". Use only letters, numbers, hyphens, and underscores (e.g. thonnas-cli, tm-session-lifecycle).`,
    );
  }
}

/**
 * Resolve the user-level preference file `<globalRoot>/.thonnas/preferences/<name>.json` (FEAT-017).
 * Same name validation as the project files, so a name can never escape the preferences directory.
 */
// @intent User-level preference file path under the global root (never under a project)
export function getGlobalPreferenceFilePath(globalRoot: string, prefFileName: string): string {
  assertPrefFileName(prefFileName);
  return path.join(globalRoot, '.thonnas', 'preferences', `${prefFileName}.json`);
}

/**
 * Load a preference file as JSON. Returns {} if file does not exist.
 */
export async function loadPreferenceFile(
  filePath: string,
): Promise<Record<string, unknown>> {
  try {
    if (!(await fs.pathExists(filePath))) {
      return {};
    }
    const raw = await fs.readFile(filePath, 'utf-8');
    const data = JSON.parse(raw);
    return typeof data === 'object' && data !== null ? data : {};
  } catch (error) {
    throw new Error(
      `Failed to read preference file ${filePath}: ${(error as Error).message}`,
    );
  }
}

/**
 * Write a preference file. Creates parent directory if needed.
 */
export async function savePreferenceFile(
  filePath: string,
  data: Record<string, unknown>,
): Promise<void> {
  const dir = path.dirname(filePath);
  await fs.ensureDir(dir);
  await fs.writeFile(filePath, JSON.stringify(data, null, 2) + '\n', 'utf-8');
}

/**
 * Get a value by dot-notation path from a plain object.
 */
export function getNestedFromObject(
  data: Record<string, unknown>,
  dotPath: string,
): unknown {
  const keys = dotPath.split('.');
  let current: unknown = data;
  for (const key of keys) {
    if (current === null || current === undefined || typeof current !== 'object') {
      return undefined;
    }
    current = (current as Record<string, unknown>)[key];
  }
  return current;
}

/**
 * Set a value by dot-notation path; creates intermediate objects. Mutates data.
 */
export function setNestedOnObject(
  data: Record<string, unknown>,
  dotPath: string,
  value: unknown,
): void {
  const keys = dotPath.split('.');
  const lastKey = keys.pop();
  if (!lastKey) {
    throw new Error('Invalid preference path: empty key');
  }
  let current: Record<string, unknown> = data;
  for (const key of keys) {
    if (
      current[key] === undefined ||
      current[key] === null ||
      typeof current[key] !== 'object'
    ) {
      current[key] = {};
    }
    current = current[key] as Record<string, unknown>;
  }
  current[lastKey] = value;
}

