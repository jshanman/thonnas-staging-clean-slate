/**
 * Load and save .thonnas/lib-dev-links.json for thonnas lib dest-link / dest-unlink.
 */

import * as fs from 'fs-extra';
import * as path from 'path';
import { LibDevLinkEntry, LibDevLinksFile } from './types';
import { getLibDevLinksPath } from './dev-links-constants';

const LIB_DEV_LINKS_SCHEMA_VERSION = '1.0';

const DEFAULT_LIB_DEV_LINKS: LibDevLinksFile = {
  schema_version: LIB_DEV_LINKS_SCHEMA_VERSION,
  lib_dev_links: {},
};

// @intent Load recorded lib dest-links; missing file means no skips
export async function loadLibDevLinks(repoRoot: string): Promise<LibDevLinksFile> {
  const filePath = getLibDevLinksPath(repoRoot);
  if (!(await fs.pathExists(filePath))) {
    return { ...DEFAULT_LIB_DEV_LINKS, lib_dev_links: {} };
  }
  const content = await fs.readFile(filePath, 'utf-8');
  const data = JSON.parse(content) as LibDevLinksFile;
  return {
    schema_version: data.schema_version ?? LIB_DEV_LINKS_SCHEMA_VERSION,
    lib_dev_links:
      data.lib_dev_links && typeof data.lib_dev_links === 'object' ? data.lib_dev_links : {},
  };
}

// @intent Persist lib dest-link records under .thonnas without mixing component dest-links
export async function saveLibDevLinks(repoRoot: string, data: LibDevLinksFile): Promise<void> {
  const filePath = getLibDevLinksPath(repoRoot);
  await fs.ensureDir(path.dirname(filePath));
  await fs.writeJson(filePath, data, { spaces: 2 });
}

export async function setLibDevLinkEntry(
  repoRoot: string,
  libKey: string,
  entry: LibDevLinkEntry,
): Promise<void> {
  const data = await loadLibDevLinks(repoRoot);
  data.lib_dev_links[libKey] = entry;
  await saveLibDevLinks(repoRoot, data);
}

export async function removeLibDevLinkEntry(repoRoot: string, libKey: string): Promise<void> {
  const data = await loadLibDevLinks(repoRoot);
  delete data.lib_dev_links[libKey];
  await saveLibDevLinks(repoRoot, data);
}

export async function getRecordedLibDevLinkKeys(repoRoot: string): Promise<Set<string>> {
  const data = await loadLibDevLinks(repoRoot);
  return new Set(Object.keys(data.lib_dev_links));
}

