/**
 * Cross-platform symlink/junction create and remove for dev-link.
 * Windows: directory junction (absolute target). Linux/macOS: directory symlink.
 */

import * as fs from 'fs-extra';
import * as path from 'path';

/** Symlink type for directory: junction on Windows, dir on Unix. */
function getSymlinkType(): 'junction' | 'dir' {
  return process.platform === 'win32' ? 'junction' : 'dir';
}

/**
 * Create a directory link at linkPath pointing to targetPath.
 * On Windows uses junction (absolute target required). On Unix uses dir symlink.
 * Target is always resolved to absolute so the link works regardless of cwd.
 * If linkPath already exists and is a link, it is removed first. If it exists and is not a link, throws.
 */
export async function createDevLink(linkPath: string, targetPath: string): Promise<void> {
  const type = getSymlinkType();
  const linkPathAbs = path.resolve(linkPath);
  const targetResolved = path.resolve(targetPath);

  if (await fs.pathExists(linkPathAbs)) {
    const stat = await fs.lstat(linkPathAbs);
    if (stat.isSymbolicLink()) {
      await fs.remove(linkPathAbs);
    } else {
      throw new Error(
        `Path already exists and is not a link; cannot create dev-link: ${linkPathAbs}`,
      );
    }
  }

  await fs.ensureDir(path.dirname(linkPathAbs));
  await fs.ensureSymlink(targetResolved, linkPathAbs, type);
}

/**
 * Remove the symlink/junction at linkPath. Does not follow the link (removes the link only).
 * Throws if path does not exist or is not a symbolic link.
 */
export async function removeDevLink(linkPath: string): Promise<void> {
  if (!(await fs.pathExists(linkPath))) {
    throw new Error(`No dev-link at path: ${linkPath}`);
  }
  const stat = await fs.lstat(linkPath);
  if (!stat.isSymbolicLink()) {
    throw new Error(
      `Path is not a symlink/junction; use OS tools to remove: ${linkPath}`,
    );
  }
  await fs.remove(linkPath);
}

/**
 * Return true if path exists and is a symbolic link.
 */
export async function isSymlink(p: string): Promise<boolean> {
  try {
    const stat = await fs.lstat(p);
    return stat.isSymbolicLink();
  } catch {
    return false;
  }
}

