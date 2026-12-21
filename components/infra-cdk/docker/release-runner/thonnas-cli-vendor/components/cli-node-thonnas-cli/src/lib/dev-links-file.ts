/**
 * Load and save .thonnas/dev-links.json. Paths are resolved relative to repo root (cwd).
 */

import * as fs from 'fs-extra';
import * as path from 'path';
import { DevLinksFile, DevLinkEntry } from './types';
import {
  getDevLinksPath,
  DEV_LINKS_SCHEMA_VERSION,
} from './dev-links-constants';

const DEFAULT_DEV_LINKS: DevLinksFile = {
  schema_version: DEV_LINKS_SCHEMA_VERSION,
  dev_links: {},
};

/**
 * Load dev-links from .thonnas/dev-links.json. Returns default if file missing.
 */
export async function loadDevLinks(repoRoot: string): Promise<DevLinksFile> {
  const filePath = getDevLinksPath(repoRoot);
  if (!(await fs.pathExists(filePath))) {
    return { ...DEFAULT_DEV_LINKS };
  }
  const content = await fs.readFile(filePath, 'utf-8');
  const data = JSON.parse(content) as DevLinksFile;
  return {
    schema_version: data.schema_version ?? DEV_LINKS_SCHEMA_VERSION,
    dev_links: data.dev_links && typeof data.dev_links === 'object' ? data.dev_links : {},
  };
}

/**
 * Save dev-links to .thonnas/dev-links.json. Ensures .thonnas dir exists.
 */
export async function saveDevLinks(repoRoot: string, data: DevLinksFile): Promise<void> {
  const filePath = getDevLinksPath(repoRoot);
  await fs.ensureDir(path.dirname(filePath));
  await fs.writeJson(filePath, data, { spaces: 2 });
}

/**
 * Validate component name: same rules as component init (lowercase, hyphens, no tm- prefix).
 */
export function validateComponentName(name: string): void {
  if (!name || name.trim().length === 0) {
    throw new Error('Component name is required.');
  }
  if (/\s/.test(name)) {
    throw new Error(`Component name must not contain spaces: "${name}"`);
  }
  if (name !== name.toLowerCase()) {
    throw new Error(`Component name must be lowercase: "${name}"`);
  }
  if (!/^[a-z][a-z0-9-]*$/.test(name)) {
    throw new Error(
      `Component name must start with a letter and contain only lowercase letters, digits, and hyphens: "${name}"`,
    );
  }
  if (name.startsWith('tm-')) {
    throw new Error(`Component name must not start with "tm-" (that prefix is reserved for modules): "${name}"`);
  }
}

/**
 * Validate that source path exists and is a directory. Path is resolved relative to repoRoot.
 */
export async function validateSourcePath(repoRoot: string, sourceRaw: string): Promise<string> {
  const resolved = path.resolve(repoRoot, sourceRaw);
  if (!(await fs.pathExists(resolved))) {
    throw new Error(`Source path does not exist: ${resolved}`);
  }
  const stat = await fs.stat(resolved);
  if (!stat.isDirectory()) {
    throw new Error(`Source path is not a directory: ${resolved}`);
  }
  return resolved;
}

/**
 * Validate that source subpath exists and is a directory.
 */
export async function validateSourceSubPath(
  sourceResolved: string,
  subPath: string,
): Promise<string> {
  const resolved = path.join(sourceResolved, subPath);
  if (!(await fs.pathExists(resolved))) {
    throw new Error(`Source subpath does not exist: ${resolved}`);
  }
  const stat = await fs.stat(resolved);
  if (!stat.isDirectory()) {
    throw new Error(`Source subpath is not a directory: ${resolved}`);
  }
  return resolved;
}

/**
 * Parse a dev-link entry (string or object) into DevLinkEntry.
 */
export function parseDevLinkEntry(entry: string | DevLinkEntry): DevLinkEntry {
  if (typeof entry === 'string') {
    return { source: entry };
  }
  return {
    source: entry.source,
    path: entry.path,
    worktree: entry.worktree,
    worktree_path: entry.worktree_path,
    branch: entry.branch,
    base_branch: entry.base_branch,
  };
}

/**
 * Get the gitignore path for a dev-link (full symlinked path, including subpath if any).
 */
export function getDevLinkGitignorePath(componentsDir: string, component: string, subPath?: string): string {
  if (subPath) {
    return path.join(componentsDir, component, subPath).replace(/\\/g, '/');
  }
  return path.join(componentsDir, component).replace(/\\/g, '/');
}

