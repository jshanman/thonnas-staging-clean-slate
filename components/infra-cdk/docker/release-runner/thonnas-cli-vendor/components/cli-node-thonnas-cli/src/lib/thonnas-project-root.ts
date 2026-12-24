/**
 * Resolve thonnas project root by walking up from a directory.
 * Used so preferences, dev-links, and .gitignore updates always use the project root
 * (e.g. when running thonnas from components/compA we still operate at repo root).
 */

import * as os from 'os';
import * as path from 'path';
import * as fs from 'fs-extra';
import { isGlobalRoot } from './thonnas-paths';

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
  return walkUpForProjectRoot(startDir) ?? startDir;
}

/**
 * Like findThonnasProjectRoot but returns null when no project exists (instead of startDir).
 * Never returns the OS temp dir or the global root (home with ~/.thonnas).
 */
// @intent Let callers distinguish "no project" from "project rooted at cwd" (FEAT-017 AC-3.2, AC-5.5)
export function tryFindThonnasProjectRoot(startDir: string): string | null {
  // A directory whose thonnas-package.json declares a project counts too (a project right after `init`, before any install)
  return walkUpForProjectRoot(startDir, { includeProjectManifest: true });
}

// @intent A thonnas-package.json with thonnas.package_type "project" marks a project root
function declaresProject(dir: string): boolean {
  try {
    const manifest = path.join(dir, 'thonnas-package.json');
    if (!fs.existsSync(manifest)) return false;
    return fs.readJsonSync(manifest)?.thonnas?.package_type === 'project';
  } catch {
    return false;
  }
}

// @intent Shared walk-up that skips the OS temp dir and the global root
function walkUpForProjectRoot(startDir: string, options: { includeProjectManifest?: boolean } = {}): string | null {
  let current = path.resolve(startDir);
  // @intent A single fallback, set on the first (closest) directory with EITHER signal --
  // not one slot per signal with hardcoded .thonnas-over-components precedence. The latter let
  // a farther ancestor's bare .thonnas folder (no real project content, e.g. a stray global
  // .thonnasrc) outrank a closer ancestor that actually has the project's own components/,
  // misrouting lib ci and other project-root-dependent commands to the wrong directory.
  let fallbackAny: string | null = null;
  let fallbackManifest: string | null = null;
  while (true) {
    if (!isOsTempOrAncestor(current) && !isGlobalRoot(current)) {
      const thonnasPath = path.join(current, THONNAS_DIR);
      const componentsPath = path.join(current, COMPONENTS_DIR);
      const hasThonnas = fs.existsSync(thonnasPath) && fs.statSync(thonnasPath).isDirectory();
      const hasComponents = fs.existsSync(componentsPath) && fs.statSync(componentsPath).isDirectory();
      if (hasThonnas && hasComponents) return current;
      if ((hasThonnas || hasComponents) && fallbackAny === null) fallbackAny = current;
      if (options.includeProjectManifest && fallbackManifest === null && declaresProject(current)) fallbackManifest = current;
    }
    const parent = path.dirname(current);
    if (parent === current) return fallbackAny ?? fallbackManifest;
    current = parent;
  }
}

