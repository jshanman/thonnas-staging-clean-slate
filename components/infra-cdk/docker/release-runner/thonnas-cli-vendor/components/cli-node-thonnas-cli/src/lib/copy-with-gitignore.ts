/**
 * Copy directory respecting .gitignore and optionally .thonnas-ignore.
 * Uses the "ignore" package for full .gitignore pattern support:
 * negation, anchoring, double-asterisk recursive, trailing-slash semantics.
 * Dev-linked (symlinked or junction) source dirs are supported: fs follows symlinks when reading/copying.
 *
 * .thonnas-ignore is only used during extract (component/module); expected at component root or module root.
 */

import ignore, { Ignore } from 'ignore';
import * as fs from 'fs-extra';
import * as path from 'path';

/** @intent Synthetic leaf under a directory to test dir-only rules (bin/) without passing "." to ignore */
const IGNORE_DIR_PROBE_NAME = '.thonnas-gitignore-dir-probe';

export function relativePathForDirectoryIgnoreCheck(relativeDir: string): string {
  const d = relativeDir.replace(/\\/g, '/').replace(/\/+$/, '');
  return d ? `${d}/${IGNORE_DIR_PROBE_NAME}` : IGNORE_DIR_PROBE_NAME;
}

export interface CopyWithGitignoreOptions {
  /** Root directory for .gitignore; paths are relative to this. Defaults to sourceDir. */
  gitignoreRoot?: string;
  /**
   * Root directory for .thonnas-ignore (component or module root).
   * When set, paths under this root are also excluded if they match .thonnas-ignore.
   */
  thonnasIgnoreRoot?: string;
}

/**
 * Copy sourceDir to targetDir, excluding paths that match .gitignore (and .thonnas-ignore when thonnasIgnoreRoot is set).
 * Paths for .gitignore are relative to gitignoreRoot; paths for .thonnas-ignore are relative to thonnasIgnoreRoot.
 */
export async function copyWithGitignore(
  sourceDir: string,
  targetDir: string,
  options?: CopyWithGitignoreOptions
): Promise<void> {
  // @intent Keep one anchor for .gitignore so parent rules apply to all descendants (matches Git)
  const gitignoreAnchor = options?.gitignoreRoot ?? sourceDir;
  const childOptions: CopyWithGitignoreOptions = {
    ...options,
    gitignoreRoot: gitignoreAnchor,
  };
  const thonnasIgnoreRoot = options?.thonnasIgnoreRoot;
  const thonnasIg = thonnasIgnoreRoot ? await loadThonnasIgnore(thonnasIgnoreRoot) : null;

  await fs.ensureDir(targetDir);

  const entries = await fs.readdir(sourceDir, { withFileTypes: true });
  for (const entry of entries) {
    const srcPath = path.join(sourceDir, entry.name);
    const relFromAnchor = path.relative(gitignoreAnchor, srcPath).replace(/\\/g, '/');
    const targetPath = path.join(targetDir, entry.name);

    if (relFromAnchor.startsWith('..')) {
      continue;
    }

    if (entry.name === 'node_modules' || entry.name === '.git') {
      continue;
    }

    // @intent Directory-only rules (e.g. bin/) match children but not the bare name; probe avoids empty dest dirs
    const ignoredPath =
      (await isPathIgnoredByGitignore(gitignoreAnchor, relFromAnchor)) ||
      (entry.isDirectory() &&
        (await isPathIgnoredByGitignore(
          gitignoreAnchor,
          relativePathForDirectoryIgnoreCheck(relFromAnchor),
        )));
    if (ignoredPath) {
      continue;
    }

    if (thonnasIg && thonnasIgnoreRoot) {
      const relToThonnas = path.relative(thonnasIgnoreRoot, srcPath).replace(/\\/g, '/');
      if (relToThonnas.startsWith('..') === false) {
        const thonnasIgnored =
          thonnasIg.ignores(relToThonnas) ||
          (entry.isDirectory() &&
            thonnasIg.ignores(relativePathForDirectoryIgnoreCheck(relToThonnas)));
        if (thonnasIgnored) continue;
      }
    }

    if (entry.isDirectory()) {
      await copyWithGitignore(srcPath, targetPath, childOptions);
    } else {
      await fs.copy(srcPath, targetPath, { overwrite: false, errorOnExist: false });
    }
  }
}

const gitignoreCache = new Map<string, Ignore>();
const thonnasIgnoreCache = new Map<string, Ignore>();

async function loadGitignore(dir: string): Promise<Ignore> {
  const normalized = path.normalize(dir);
  const cached = gitignoreCache.get(normalized);
  if (cached) return cached;
  const ig = ignore();
  const gitignorePath = path.join(dir, '.gitignore');
  if (await fs.pathExists(gitignorePath)) {
    const content = await fs.readFile(gitignorePath, 'utf-8');
    ig.add(content);
  }
  gitignoreCache.set(normalized, ig);
  return ig;
}

/** Load .thonnas-ignore from a component or module root; same pattern semantics as .gitignore. */
async function loadThonnasIgnore(dir: string): Promise<Ignore> {
  const normalized = path.normalize(dir);
  const cached = thonnasIgnoreCache.get(normalized);
  if (cached) return cached;
  const ig = ignore();
  const thonnasIgnorePath = path.join(dir, '.thonnas-ignore');
  if (await fs.pathExists(thonnasIgnorePath)) {
    const content = await fs.readFile(thonnasIgnorePath, 'utf-8');
    ig.add(content);
  }
  thonnasIgnoreCache.set(normalized, ig);
  return ig;
}

/**
 * Load .gitignore from a root directory for use when walking paths.
 * Caller uses ignores(pathRelativeToRoot) to check if a path is ignored.
 */
export async function loadGitignoreFromRoot(rootDir: string): Promise<Ignore> {
  return loadGitignore(rootDir);
}

/**
 * Check if a path (relative to projectRoot) is ignored by .gitignore in projectRoot or any parent directory.
 * Respects .gitignore recursively up the folder tree including the root .gitignore.
 */
export async function isPathIgnoredByGitignore(projectRoot: string, relativePath: string): Promise<boolean> {
  const normalized = relativePath.replace(/\\/g, '/');
  const parts = normalized.split('/').filter(Boolean);
  for (let i = 0; i <= parts.length; i++) {
    const prefix = parts.slice(0, i);
    const suffix = parts.slice(i).join('/');
    const dir = path.join(projectRoot, ...prefix);
    const ig = await loadGitignore(dir);
    if (suffix && ig.ignores(suffix)) return true;
  }
  return false;
}

/**
 * Check if a path (relative to ignoreRoot) is ignored by .thonnas-ignore at ignoreRoot.
 * Used by discovery to exclude paths that match .thonnas-ignore (e.g. component or project root).
 */
export async function isPathIgnoredByThonnasIgnore(ignoreRoot: string, relativePath: string): Promise<boolean> {
  const normalized = relativePath.replace(/\\/g, '/');
  const ig = await loadThonnasIgnore(ignoreRoot);
  return ig.ignores(normalized);
}

