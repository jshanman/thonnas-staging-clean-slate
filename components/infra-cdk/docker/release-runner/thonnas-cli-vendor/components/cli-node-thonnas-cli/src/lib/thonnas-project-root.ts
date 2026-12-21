/**
 * Resolve thonnas project root by walking up from a directory.
 * Used so preferences, dev-links, and .gitignore updates always use the project root
 * (e.g. when running thonnas from components/compA we still operate at repo root).
 */

import * as os from 'os';
import * as path from 'path';
import * as fs from 'fs-extra';

const THONNAS_DIR = '.thonnas';
const COMPONENTS_DIR = 'components';

// @intent Ignore leftover .thonnas/components under the OS temp root
function normalizeDir(dir: string): string {
  return path.resolve(dir).replace(/[\\/]+$/, '').toLowerCase();
}

// @intent Skip os.tmpdir() and its parents so walk-up does not treat Temp as a repo
function isOsTempOrAncestor(dir: string): boolean {
  const tmp = normalizeDir(os.tmpdir());
  const resolved = normalizeDir(dir);
  if (resolved === tmp) return true;
  return tmp.startsWith(`${resolved}${path.sep}`);
}

/**
 * Find the thonnas project root by traversing up from startDir.
 * Prefers a directory that has both .thonnas and a direct "components" child (monorepo layout),
 * so dev-link creates links under the shared components/ folder, not inside a component.
 * Otherwise first directory with .thonnas; else first with components; else startDir.
 * Never treats the OS temp directory or its ancestors as a project root.
 */
export function findThonnasProjectRoot(startDir: string): string {
  let current = path.resolve(startDir);
  let fallbackThonnas: string | null = null;
  let fallbackComponents: string | null = null;
  while (true) {
    if (!isOsTempOrAncestor(current)) {
      const thonnasPath = path.join(current, THONNAS_DIR);
      const componentsPath = path.join(current, COMPONENTS_DIR);
      const hasThonnas = fs.existsSync(thonnasPath) && fs.statSync(thonnasPath).isDirectory();
      const hasComponents = fs.existsSync(componentsPath) && fs.statSync(componentsPath).isDirectory();
      if (hasThonnas && hasComponents) return current;
      if (hasThonnas && fallbackThonnas === null) fallbackThonnas = current;
      if (hasComponents && fallbackComponents === null) fallbackComponents = current;
    }
    const parent = path.dirname(current);
    if (parent === current) return fallbackThonnas ?? fallbackComponents ?? startDir;
    current = parent;
  }
}

