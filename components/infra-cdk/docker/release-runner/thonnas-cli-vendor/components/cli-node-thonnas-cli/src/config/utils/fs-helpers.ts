import fs from 'node:fs';
import fsPromises from 'node:fs/promises';
import path from 'node:path';

// @intent Check if a path exists without throwing. Used by discovery code to avoid noisy errors.
export const pathExists = async (targetPath: string): Promise<boolean> => {
  try {
    await fsPromises.access(targetPath);
    return true;
  } catch {
    return false;
  }
};

// @intent Synchronous existence check for contexts where async would be cumbersome.
export const pathExistsSync = (targetPath: string): boolean => {
  try {
    fs.accessSync(targetPath);
    return true;
  } catch {
    return false;
  }
};

// @intent Normalize paths so registry lookups and caches behave consistently across OSes.
export const normalizePath = (targetPath: string): string =>
  path.resolve(targetPath).replace(/\\/g, '/');

// @intent Resolve project root to canonical path so symlinked project dirs work for file access.
export const resolveProjectRoot = async (root: string): Promise<string> => {
  try {
    return await fsPromises.realpath(root);
  } catch {
    return root;
  }
};


