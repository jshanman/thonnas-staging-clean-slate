/**
 * Load and save .thonnas/module-dev-links.json for thonnas module dev-link / dev-unlink.
 */

import * as fs from 'fs-extra';
import * as path from 'path';
import { ModuleDevLinksFile, ModuleDevLinkEntry } from './types';
import { getModuleDevLinksPath } from './dev-links-constants';

const MODULE_DEV_LINKS_SCHEMA_VERSION = '1.0';

const DEFAULT_MODULE_DEV_LINKS: ModuleDevLinksFile = {
  schema_version: MODULE_DEV_LINKS_SCHEMA_VERSION,
  module_dev_links: {},
};

/**
 * Load module dev-links from .thonnas/module-dev-links.json. Returns default if file missing.
 */
export async function loadModuleDevLinks(repoRoot: string): Promise<ModuleDevLinksFile> {
  const filePath = getModuleDevLinksPath(repoRoot);
  if (!(await fs.pathExists(filePath))) {
    return { ...DEFAULT_MODULE_DEV_LINKS };
  }
  const content = await fs.readFile(filePath, 'utf-8');
  const data = JSON.parse(content) as ModuleDevLinksFile;
  return {
    schema_version: data.schema_version ?? MODULE_DEV_LINKS_SCHEMA_VERSION,
    module_dev_links:
      data.module_dev_links && typeof data.module_dev_links === 'object' ? data.module_dev_links : {},
  };
}

/**
 * Save module dev-links to .thonnas/module-dev-links.json. Ensures .thonnas dir exists.
 */
export async function saveModuleDevLinks(repoRoot: string, data: ModuleDevLinksFile): Promise<void> {
  const filePath = getModuleDevLinksPath(repoRoot);
  await fs.ensureDir(path.dirname(filePath));
  await fs.writeJson(filePath, data, { spaces: 2 });
}

/**
 * Add or update one module dev-link entry and save.
 */
export async function setModuleDevLinkEntry(
  repoRoot: string,
  tmName: string,
  entry: ModuleDevLinkEntry,
): Promise<void> {
  const data = await loadModuleDevLinks(repoRoot);
  data.module_dev_links[tmName] = entry;
  await saveModuleDevLinks(repoRoot, data);
}

/**
 * Remove one module dev-link entry and save.
 */
export async function removeModuleDevLinkEntry(repoRoot: string, tmName: string): Promise<void> {
  const data = await loadModuleDevLinks(repoRoot);
  delete data.module_dev_links[tmName];
  await saveModuleDevLinks(repoRoot, data);
}

