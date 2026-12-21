/**
 * Package Docs Validator
 *
 * Shared required-file check for the docs every listable component/module/lib
 * package must ship: `docs/package-overview.md` (an AI/human-friendly overview
 * of the package, shown wherever the package is listed) and
 * `docs/changelog.<version>.md` (what changed in this version). Used by all
 * three build commands (component, module, lib) so a package can never reach a
 * publishable dist without them.
 *
 */

import * as fs from 'fs-extra';
import * as path from 'path';

export const PACKAGE_OVERVIEW_DOC = 'docs/package-overview.md';

export interface PackageDocsCheckResult {
  valid: boolean;
  missing: string[];
}

/**
 * @intent packageRoot is the package's own root directory (the one containing
 * thonnas-package.json) -- for a module, that's the module repo root, not a
 * nested component/module subdirectory.
 */
export async function checkPackageDocs(
  packageRoot: string,
  version: string,
): Promise<PackageDocsCheckResult> {
  const missing: string[] = [];

  if (!(await fs.pathExists(path.join(packageRoot, ...PACKAGE_OVERVIEW_DOC.split('/'))))) {
    missing.push(PACKAGE_OVERVIEW_DOC);
  }

  const changelogRel = `docs/changelog.${version}.md`;
  if (!(await fs.pathExists(path.join(packageRoot, 'docs', `changelog.${version}.md`)))) {
    missing.push(changelogRel);
  }

  return { valid: missing.length === 0, missing };
}

/** @intent Shared, consistently-worded failure message across all three build commands. */
export function formatPackageDocsError(missing: string[]): string {
  return (
    `Missing required package doc(s): ${missing.join(', ')}. ` +
    `${PACKAGE_OVERVIEW_DOC} must describe the package's purpose/value/features; ` +
    'docs/changelog.<version>.md must describe what changed in this version.'
  );
}

