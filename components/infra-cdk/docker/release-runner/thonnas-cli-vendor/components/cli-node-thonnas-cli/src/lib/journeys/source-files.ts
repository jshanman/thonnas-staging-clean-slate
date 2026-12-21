/**
 * Source-file listing shared by the journeys validator (`@usecase` text scan) and `journeys coverage`
 * (FEAT-015 design amendment A5), so the dead-journey scope and the coverage denominator cannot drift.
 *
 * @usecase JourneyCoverage@1.0.0
 */

import * as fs from 'fs-extra';
import * as path from 'path';

/** File extensions scanned for `@usecase` tags (the validator's text scan). */
export const SOURCE_FILE_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.jsx', '.go', '.dart']);
// @intent Test fixtures legitimately contain literal "@usecase <name>" strings that aren't real
// production annotations (confirmed by dogfooding this scanner against this repo) — exclude them
export const TEST_PATH_SEGMENT_RE = /(^|[\\/])(__tests__|test|tests)([\\/]|$)/;
export const TEST_FILE_SUFFIX_RE = /\.(test|spec)\.[jt]sx?$/;

export interface ListSourceFilesOptions {
  /** Additional directory names (exact match) skipped anywhere in the tree. */
  extraExcludeDirs?: string[];
  /** Additional file-name suffixes (e.g. `_test.go`, `.d.ts`) whose files are skipped. */
  extraExcludeSuffixes?: string[];
}

// @intent List the non-test source files under a unit directory, deterministically ordered (entries sorted by name);
// default behavior is identical to the validator's previous private lister
export async function listUnitSourceFiles(dir: string, options: ListSourceFilesOptions = {}): Promise<string[]> {
  const results: string[] = [];
  const extraDirs = new Set(options.extraExcludeDirs ?? []);
  const extraSuffixes = options.extraExcludeSuffixes ?? [];
  let entries: fs.Dirent[];
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return results;
  }
  entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const entry of entries) {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name.startsWith('.')) {
      continue;
    }
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (TEST_PATH_SEGMENT_RE.test(entry.name) || extraDirs.has(entry.name)) continue;
      results.push(...(await listUnitSourceFiles(fullPath, options)));
    } else if (
      SOURCE_FILE_EXTENSIONS.has(path.extname(entry.name)) &&
      !TEST_FILE_SUFFIX_RE.test(entry.name) &&
      !extraSuffixes.some((suffix) => entry.name.endsWith(suffix))
    ) {
      results.push(fullPath);
    }
  }
  return results;
}

