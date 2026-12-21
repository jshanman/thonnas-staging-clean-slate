/**
 * Shared helpers for `thonnas lib ci` (deploy recopy from the committed lock).
 * Never writes thonnas-package.json or thonnas-package-lock.json.
 */

import * as fs from 'fs-extra';
import * as path from 'path';
import { Logger } from './logger';
import { getLibsDir } from './thonnas-paths';
import { InstallationTracker } from './installation-tracker';
import type { ThonnasLockedPackage, ThonnasPackageLock } from './thonnas-package-lock';
import { getRecordedLibDevLinkKeys } from './lib-dev-links-file';

export interface MissingLibPeer {
  name: string;
  version: string;
  package_type: string;
  key: string;
  required_by: string;
  detail: string;
}

export interface LockedLibEntry {
  name: string;
  version: string;
  key: string;
  package_type: string;
}

// @intent List lock packages whose artifact type is lib
export function listLockedLibEntries(lock: ThonnasPackageLock): LockedLibEntry[] {
  const entries: LockedLibEntry[] = [];
  for (const [name, entry] of Object.entries(lock.packages)) {
    if (entry.package_type === 'lib') {
      entries.push({
        name,
        version: entry.version,
        key: entry.key,
        package_type: entry.package_type,
      });
    }
  }
  return entries;
}

// @intent Fail deploy when a locked lib's component/module peers are missing or wrong version
export async function collectMissingLibPeers(
  projectRoot: string,
  lock: ThonnasPackageLock,
  tracker: InstallationTracker,
): Promise<MissingLibPeer[]> {
  const missing: MissingLibPeer[] = [];

  for (const [libName, libEntry] of Object.entries(lock.packages)) {
    if (libEntry.package_type !== 'lib') {
      continue;
    }
    for (const depName of Object.keys(libEntry.dependencies ?? {})) {
      const dep = lock.packages[depName];
      if (!dep) {
        missing.push({
          name: depName,
          version: 'unknown',
          package_type: 'unknown',
          key: depName,
          required_by: libName,
          detail: `not listed in thonnas-package-lock.json (required by ${libName})`,
        });
        continue;
      }
      if (dep.package_type !== 'component' && dep.package_type !== 'module') {
        continue;
      }
      const ok = await isPeerOnDisk(projectRoot, depName, dep, tracker);
      if (!ok) {
        missing.push({
          name: depName,
          version: dep.version,
          package_type: dep.package_type,
          key: dep.key,
          required_by: libName,
          detail: `missing or wrong version on disk (need ${dep.package_type} ${depName}@${dep.version}, key=${dep.key})`,
        });
      }
    }
  }

  return missing;
}

async function isPeerOnDisk(
  projectRoot: string,
  depName: string,
  dep: ThonnasLockedPackage,
  tracker: InstallationTracker,
): Promise<boolean> {
  if (dep.package_type === 'component') {
    const manifestPath = path.join(projectRoot, 'components', dep.key, 'thonnas-package.json');
    if (!(await fs.pathExists(manifestPath))) {
      return false;
    }
    const pkg = (await fs.readJson(manifestPath)) as { version?: string };
    return pkg.version === dep.version;
  }

  if (await tracker.isInstalled(depName, dep.version)) {
    return true;
  }

  const manifestPath = path.join(projectRoot, 'components', dep.key, 'thonnas-package.json');
  if (await fs.pathExists(manifestPath)) {
    const pkg = (await fs.readJson(manifestPath)) as { name?: string; version?: string };
    return pkg.name === depName && pkg.version === dep.version;
  }
  return false;
}

// @intent Wipe copied libs except keys recorded in lib-dev-links.json
export async function wipeUnrecordedLibCopies(projectRoot: string): Promise<string[]> {
  const libsDir = getLibsDir(projectRoot);
  const removed: string[] = [];
  if (!(await fs.pathExists(libsDir))) {
    return removed;
  }
  const recorded = await getRecordedLibDevLinkKeys(projectRoot);
  const names = await fs.readdir(libsDir);
  for (const name of names) {
    if (recorded.has(name)) {
      Logger.warn(`lib ci: keeping recorded dest-link ${name}`);
      continue;
    }
    await fs.remove(path.join(libsDir, name));
    removed.push(name);
  }
  return removed;
}

