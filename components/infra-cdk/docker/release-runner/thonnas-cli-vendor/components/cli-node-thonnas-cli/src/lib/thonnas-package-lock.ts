/**
 * Committed thonnas-package-lock.json helper.
 *
 * This is the authored package pin file at the project root. It is not the
 * process lock in lock-manager.ts (.thonnas/.lock).
 */

import { promises as nodeFs } from 'fs';
import * as fs from 'fs-extra';
import * as path from 'path';
import * as semver from 'semver';
import type { PackageType } from './types';

export const THONNAS_PACKAGE_LOCK_FILENAME = 'thonnas-package-lock.json';
export const THONNAS_PACKAGE_LOCK_VERSION = 1 as const;

export interface ThonnasLockedPackage {
  version: string;
  package_type: PackageType;
  key: string;
  direct: boolean;
  dependencies?: Record<string, string>;
  resolved_one_of?: Record<string, string>;
  integrity?: string;
  resolved?: string;
}

export interface ThonnasPackageLock {
  lockfileVersion: typeof THONNAS_PACKAGE_LOCK_VERSION;
  name: string;
  version: string;
  packages: Record<string, ThonnasLockedPackage>;
}

export interface ThonnasPackageLockGraphNode {
  name: string;
  version: string;
  packageType: PackageType;
  dependencies?: Record<string, string>;
  resolvedOneOf?: Record<string, string>;
  depth: number;
  key?: string;
  integrity?: string;
  resolved?: string;
}

export interface ThonnasPackageManifestForLock {
  name?: string;
  version?: string;
  dependencies?: Record<string, string>;
}

export interface PersistThonnasPackageLockAfterInstallOptions {
  projectRoot: string;
  mode: 'replace' | 'merge';
  graph: ThonnasPackageLockGraphNode[];
  dryRun?: boolean;
}

export interface ValidateLockAgainstManifestResult {
  valid: boolean;
  errors: string[];
}

// @intent Point at the committed lock beside thonnas-package.json, never under .thonnas/
export function getThonnasPackageLockPath(projectRoot: string): string {
  return path.join(projectRoot, THONNAS_PACKAGE_LOCK_FILENAME);
}

// @intent Derive a filesystem-safe lock key from the package name when the tarball omits thonnas.key
export function lockKeyFromPackageName(packageName: string): string {
  const segment = packageName.split('/').pop();
  return segment && segment.length > 0 ? segment : packageName;
}

// @intent Load the authored lock, or null when the file is absent
export async function loadThonnasPackageLock(projectRoot: string): Promise<ThonnasPackageLock | null> {
  const lockPath = getThonnasPackageLockPath(projectRoot);
  if (!(await fs.pathExists(lockPath))) {
    return null;
  }
  return (await fs.readJson(lockPath)) as ThonnasPackageLock;
}

export interface ValidateLockAgainstManifestOptions {
  /** Only lib entries are checked: components and modules are git-tracked source, not restored from the lock, so their pins are not `lib ci`'s concern. */
  libsOnly?: boolean;
}

// @intent A dist-tag range (`latest`, `beta`) is not semver: it means "whatever the registry tags", so any locked version satisfies it
function lockedVersionSatisfies(version: string, range: string): boolean {
  if (semver.validRange(range) === null) {
    return true;
  }
  return semver.satisfies(version, range, { includePrerelease: true });
}

// @intent Check root deps exist, locked versions satisfy ranges, and direct entries are declared. With `libsOnly` (lib ci) only lib entries are checked:
// a root dependency with no lock entry cannot be classified, so it is skipped rather than reported
export function validateLockAgainstManifest(
  lock: ThonnasPackageLock,
  manifest: ThonnasPackageManifestForLock,
  options: ValidateLockAgainstManifestOptions = {},
): ValidateLockAgainstManifestResult {
  const errors: string[] = [];
  const rootDependencies = manifest.dependencies ?? {};
  const libsOnly = options.libsOnly === true;

  for (const [name, range] of Object.entries(rootDependencies)) {
    const entry = lock.packages[name];
    if (!entry) {
      if (!libsOnly) {
        errors.push(`Lock is missing root dependency ${name} (${range}).`);
      }
      continue;
    }
    if (libsOnly && entry.package_type !== 'lib') {
      continue;
    }
    if (!lockedVersionSatisfies(entry.version, range)) {
      errors.push(
        `Locked ${name}@${entry.version} does not satisfy manifest range ${range}.`,
      );
    }
  }

  for (const [name, entry] of Object.entries(lock.packages)) {
    if (libsOnly && entry.package_type !== 'lib') {
      continue;
    }
    if (entry.direct && rootDependencies[name] === undefined) {
      errors.push(`Lock marks ${name} as direct, but it is not declared on the root manifest.`);
    }
  }

  return {
    valid: errors.length === 0,
    errors,
  };
}

// @intent Map a resolved install graph to lock entries without inventing checksums
export function buildThonnasPackageLockFromGraph(params: {
  name: string;
  version: string;
  graph: ThonnasPackageLockGraphNode[];
}): ThonnasPackageLock {
  const packages: Record<string, ThonnasLockedPackage> = {};

  for (const node of params.graph) {
    const entry: ThonnasLockedPackage = {
      version: node.version,
      package_type: node.packageType,
      key: node.key && node.key.length > 0 ? node.key : lockKeyFromPackageName(node.name),
      direct: node.depth === 0,
    };

    if (node.dependencies && Object.keys(node.dependencies).length > 0) {
      entry.dependencies = { ...node.dependencies };
    }
    if (node.resolvedOneOf && Object.keys(node.resolvedOneOf).length > 0) {
      entry.resolved_one_of = { ...node.resolvedOneOf };
    }
    if (node.integrity) {
      entry.integrity = node.integrity;
    }
    if (node.resolved) {
      entry.resolved = node.resolved;
    }

    packages[node.name] = entry;
  }

  return {
    lockfileVersion: THONNAS_PACKAGE_LOCK_VERSION,
    name: params.name,
    version: params.version,
    packages: sortPackages(packages),
  };
}

// @intent Replace the lock packages set with the resolved graph for this run
export async function writeReplaceThonnasPackageLock(
  projectRoot: string,
  lock: ThonnasPackageLock,
): Promise<void> {
  await writeLockFileAtomic(projectRoot, {
    ...lock,
    lockfileVersion: THONNAS_PACKAGE_LOCK_VERSION,
    packages: sortPackages(lock.packages),
  });
}

// @intent Drop removed packages from the authored lock; no-op when there is no lock
export async function removePackagesFromThonnasPackageLock(
  projectRoot: string,
  packageNames: string[],
): Promise<void> {
  const existing = await loadThonnasPackageLock(projectRoot);
  if (!existing) return;
  const packages = { ...existing.packages };
  let changed = false;
  for (const name of packageNames) {
    if (name in packages) {
      delete packages[name];
      changed = true;
    }
  }
  if (!changed) return;
  await writeReplaceThonnasPackageLock(projectRoot, { ...existing, packages });
}

// @intent Merge subgraph packages into any existing lock without dropping unrelated entries
export async function writeMergeThonnasPackageLock(
  projectRoot: string,
  incoming: ThonnasPackageLock,
): Promise<void> {
  const existing = await loadThonnasPackageLock(projectRoot);
  const merged: ThonnasPackageLock = {
    lockfileVersion: THONNAS_PACKAGE_LOCK_VERSION,
    name: incoming.name || existing?.name || '',
    version: incoming.version || existing?.version || '0.0.0',
    packages: sortPackages({
      ...(existing?.packages ?? {}),
      ...incoming.packages,
    }),
  };
  await writeLockFileAtomic(projectRoot, merged);
}

// @intent Write the authored lock after a successful install, skipping dry-run
export async function persistThonnasPackageLockAfterInstall(
  options: PersistThonnasPackageLockAfterInstallOptions,
): Promise<void> {
  if (options.dryRun) {
    return;
  }

  const manifestPath = path.join(options.projectRoot, 'thonnas-package.json');
  let name = '';
  let version = '0.0.0';
  if (await fs.pathExists(manifestPath)) {
    const manifest = (await fs.readJson(manifestPath)) as ThonnasPackageManifestForLock;
    if (typeof manifest.name === 'string') {
      name = manifest.name;
    }
    if (typeof manifest.version === 'string' && manifest.version.length > 0) {
      version = manifest.version;
    }
  }

  const lock = buildThonnasPackageLockFromGraph({
    name,
    version,
    graph: options.graph,
  });

  if (options.mode === 'replace') {
    await writeReplaceThonnasPackageLock(options.projectRoot, lock);
    return;
  }

  await writeMergeThonnasPackageLock(options.projectRoot, lock);
}

function sortPackages(
  packages: Record<string, ThonnasLockedPackage>,
): Record<string, ThonnasLockedPackage> {
  const sorted: Record<string, ThonnasLockedPackage> = {};
  for (const name of Object.keys(packages).sort((a, b) => a.localeCompare(b))) {
    sorted[name] = packages[name];
  }
  return sorted;
}

async function writeLockFileAtomic(projectRoot: string, lock: ThonnasPackageLock): Promise<void> {
  const lockPath = getThonnasPackageLockPath(projectRoot);
  const tempPath = `${lockPath}.${process.pid}.${Date.now()}.tmp`;
  const payload = `${JSON.stringify(lock, null, 2)}\n`;
  try {
    await nodeFs.writeFile(tempPath, payload, 'utf8');
    await fs.move(tempPath, lockPath, { overwrite: true });
  } catch (error) {
    await fs.remove(tempPath).catch(() => undefined);
    throw error;
  }
}

