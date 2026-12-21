/**
 * Constants for dev-link / dev-unlink: dev-links.json path and .gitignore section markers.
 * Section comments are fixed so the CLI can parse and rewrite only that block.
 */

import * as path from 'path';

/** Filename for dev-links state under .thonnas */
export const DEV_LINKS_FILENAME = 'dev-links.json';

/** Filename for module dev-links state under .thonnas (thonnas module dev-link) */
export const MODULE_DEV_LINKS_FILENAME = 'module-dev-links.json';

/** Filename for lib dest-links state under .thonnas (thonnas lib dest-link) */
export const LIB_DEV_LINKS_FILENAME = 'lib-dev-links.json';

/** Default schema version for DevLinksFile */
export const DEV_LINKS_SCHEMA_VERSION = '1.0';

/**
 * Resolve path to .thonnas/dev-links.json relative to repo root (cwd).
 */
export function getDevLinksPath(repoRoot: string): string {
  return path.join(repoRoot, '.thonnas', DEV_LINKS_FILENAME);
}

/** Path to .thonnas/module-dev-links.json for module dev-link state. */
export function getModuleDevLinksPath(repoRoot: string): string {
  return path.join(repoRoot, '.thonnas', MODULE_DEV_LINKS_FILENAME);
}

/** Path to .thonnas/lib-dev-links.json for lib dest-link state. */
export function getLibDevLinksPath(repoRoot: string): string {
  return path.join(repoRoot, '.thonnas', LIB_DEV_LINKS_FILENAME);
}

// --- .gitignore managed section (do not edit these strings; they are the contract) ---

/** Begin marker for the thonnas dev-links block in .gitignore. Do not manually edit that section. */
export const GITIGNORE_DEV_LINKS_BEGIN =
  '# --- Begin: thonnas dev-links (do not edit; managed by thonnas component dev-link / dev-unlink) ---';

/** End marker for the thonnas dev-links block in .gitignore. */
export const GITIGNORE_DEV_LINKS_END = '# --- End: thonnas dev-links ---';

