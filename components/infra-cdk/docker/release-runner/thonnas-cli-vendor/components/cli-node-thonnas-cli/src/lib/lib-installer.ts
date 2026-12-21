/**
 * Install Thonnas libs as content packages under .thonnas/libs.
 */
import * as fs from 'fs-extra';
import * as path from 'path';
import type { LoadedPackage } from './package-loader';
import { Logger } from './logger';
import { ensureOperationalThonnasGitignored } from './thonnas-gitignore';
import { getLibsDir } from './thonnas-paths';
import { ThonnasPackage } from './types';
import { ThonnasError } from './errors';
import { LIB_UPDATE_MANIFEST } from './lib-package-generator';

export interface InstallLoadedLibOptions {
  projectRoot: string;
  updateRootDependency?: boolean;
  /** When true, drop a recorded dest-link and copy a published tree. */
  replaceDevLink?: boolean;
  /** Global install: never write .gitignore or a project thonnas-package.json under the root. */
  global?: boolean;
}

export interface InstalledLibResult {
  name: string;
  version: string;
  key: string;
  path: string;
  skipped?: boolean;
  skipReason?: string;
}

// @intent Resolve a filesystem-safe lib key for .thonnas/libs/{key}
export function getLibInstallKey(pkg: ThonnasPackage): string {
  const key = pkg.thonnas?.key || pkg.name.split('/').pop();
  if (!key || key === '.' || key === '..' || /[/\\]/.test(key)) {
    throw new Error(`Invalid lib key for ${pkg.name}. Set thonnas.key to a filesystem-safe name.`);
  }
  if (!/^[A-Za-z0-9._-]+$/.test(key)) {
    throw new Error(`Invalid lib key "${key}" for ${pkg.name}. Use letters, numbers, dots, underscores, or hyphens.`);
  }
  return key;
}

// @intent Ensure operational .thonnas paths are ignored without disturbing content
export async function ensureLibsGitignored(projectRoot: string): Promise<void> {
  await ensureOperationalThonnasGitignored(projectRoot);
}

// @intent Record direct lib dependencies in the root thonnas-package.json
export async function updateRootLibDependency(
  projectRoot: string,
  packageName: string,
  version: string,
): Promise<void> {
  const packagePath = path.join(projectRoot, 'thonnas-package.json');
  if (!(await fs.pathExists(packagePath))) {
    throw new Error('No thonnas-package.json found. Run `thonnas init` to initialize a project first.');
  }

  const projectPackage = await fs.readJson(packagePath);
  if (
    !projectPackage.dependencies ||
    typeof projectPackage.dependencies !== 'object' ||
    Array.isArray(projectPackage.dependencies)
  ) {
    projectPackage.dependencies = {};
  }

  projectPackage.dependencies[packageName] = `^${version}`;
  await fs.writeJson(packagePath, projectPackage, { spaces: 2 });
}

export interface InstallLibDependenciesOptions {
  /**
   * Root of the already-installed lib whose deps are being resolved.
   * Sibling deps install under `path.dirname(libRoot)` (e.g. `.thonnas/libs/`).
   */
  libRoot: string;
  /** Resolve a dependency package to a copyable extracted location. */
  resolveDep: (name: string, range: string) => Promise<LoadedPackage>;
  /** Only deps whose name starts with this scope are installed (default '@thonnas/'). */
  scope?: string;
}

export interface InstalledLibDependency {
  name: string;
  version: string;
  key: string;
  path: string;
}

/**
 * Install a lib's `@thonnas/*` dependencies as **sibling** libs under
 * `dirname(libRoot)` (normally `.thonnas/libs/{key}`).
 *
 * Does **not** create `{libRoot}/node_modules` — Node resolution for provider
 * runtimes is handled by `withThonnasLibsResolveHook` in the AI host loader.
 */
// @intent Install @thonnas/* lib deps as siblings under .thonnas/libs/{key}
export async function installLibDependencies(
  loaded: LoadedPackage,
  options: InstallLibDependenciesOptions,
): Promise<InstalledLibDependency[]> {
  const scope = options.scope ?? '@thonnas/';
  const deps = (loaded.thonnasPackage as ThonnasPackage)?.dependencies ?? {};
  const libsDir = path.dirname(options.libRoot);
  const installed: InstalledLibDependency[] = [];

  for (const [name, range] of Object.entries(deps)) {
    if (!name.startsWith(scope)) continue;
    const resolved = await options.resolveDep(name, range);
    let pkg = resolved.thonnasPackage as ThonnasPackage | undefined;
    if (!pkg) {
      const manifestPath = path.join(resolved.extractedPath, 'thonnas-package.json');
      if (!(await fs.pathExists(manifestPath))) {
        throw new Error(
          `Cannot install lib dependency ${name}: missing thonnas-package.json at ${manifestPath}`,
        );
      }
      pkg = (await fs.readJson(manifestPath)) as ThonnasPackage;
    }
    if (pkg.thonnas?.package_type && pkg.thonnas.package_type !== 'lib') {
      // @intent Mixed graphs install component/module deps via type-specific installers, not as sibling libs
      continue;
    }
    const key = getLibInstallKey(pkg);
    const destination = path.join(libsDir, key);
    await fs.ensureDir(libsDir);
    await fs.remove(destination);
    await fs.copy(resolved.extractedPath, destination, {
      overwrite: true,
      errorOnExist: false,
      filter: (src) => path.basename(src) !== '.git',
    });
    // Drop any leftover nested node_modules from older CLI installs.
    await fs.remove(path.join(destination, 'node_modules'));
    installed.push({
      name: resolved.name,
      version: resolved.version,
      key,
      path: destination,
    });
  }

  return installed;
}

// @intent Install loaded lib contents without applying module/component patches
export async function installLoadedLib(
  loaded: LoadedPackage,
  options: InstallLoadedLibOptions,
): Promise<InstalledLibResult> {
  const pkg = loaded.thonnasPackage as ThonnasPackage;
  if (pkg.thonnas?.package_type !== 'lib') {
    throw new Error(`Package ${loaded.name}@${loaded.version} is not a Thonnas lib.`);
  }

  const key = getLibInstallKey(pkg);
  const libsDir = getLibsDir(options.projectRoot);
  const destination = path.join(libsDir, key);

  const { getRecordedLibDevLinkKeys, removeLibDevLinkEntry } = await import('./lib-dev-links-file');
  const recordedKeys = await getRecordedLibDevLinkKeys(options.projectRoot);
  if (recordedKeys.has(key) && !options.replaceDevLink) {
    Logger.warn(`Skipping lib ${key}: recorded dest-link in .thonnas/lib-dev-links.json`);
    return {
      name: loaded.name,
      version: loaded.version,
      key,
      path: destination,
      skipped: true,
      skipReason: 'dest-linked',
    };
  }
  if (recordedKeys.has(key) && options.replaceDevLink) {
    const { isSymlink, removeDevLink } = await import('./dev-link-symlink');
    if (await isSymlink(destination)) {
      await removeDevLink(destination);
    }
    await removeLibDevLinkEntry(options.projectRoot, key);
  }

  await fs.ensureDir(libsDir);
  const copyFilter = (src: string) => path.basename(src) !== '.git';
  // @intent A lib is not installed inline: its package is the latest code only, so an install is always a clean replace (files dropped
  // in this version disappear with the old copy). A thonnas-update.json from an older packer is ignored, so reinstalling the same lib
  // (a diamond lib graph) or jumping versions never trips a previous-version check.
  await fs.remove(destination);
  await fs.copy(loaded.extractedPath, destination, {
    overwrite: true,
    errorOnExist: false,
    filter: copyFilter,
  });
  await fs.remove(path.join(destination, LIB_UPDATE_MANIFEST));
  // Nested node_modules was an obsolete require shim; never keep it after install.
  await fs.remove(path.join(destination, 'node_modules'));

  // @intent A global root (the home dir) is not a git project; never write .gitignore there
  if (!options.global) {
    await ensureLibsGitignored(options.projectRoot);
  }
  if (options.updateRootDependency && !options.global) {
    await updateRootLibDependency(options.projectRoot, loaded.name, loaded.version);
  }

  return {
    name: loaded.name,
    version: loaded.version,
    key,
    path: destination,
  };
}

// @intent Inverse of updateRootLibDependency: drop a lib from the project thonnas-package.json
export async function removeRootLibDependency(projectRoot: string, packageName: string): Promise<boolean> {
  const packagePath = path.join(projectRoot, 'thonnas-package.json');
  if (!(await fs.pathExists(packagePath))) return false;
  const projectPackage = await fs.readJson(packagePath);
  if (!projectPackage.dependencies || typeof projectPackage.dependencies !== 'object') return false;
  if (!(packageName in projectPackage.dependencies)) return false;
  delete projectPackage.dependencies[packageName];
  await fs.writeJson(packagePath, projectPackage, { spaces: 2 });
  return true;
}

export interface RemoveInstalledLibOptions {
  /** Project root, or the global root for global scope. */
  root: string;
  global?: boolean;
  dryRun?: boolean;
  /** Remove even when another installed package depends on the lib. */
  force?: boolean;
}

export interface RemovedLibEntry {
  key: string;
  name: string;
  path: string;
  reason: 'requested' | 'orphan-dependency';
}

export interface RemoveInstalledLibResult {
  removed: RemovedLibEntry[];
  /** Candidates kept because another package still needs them, with the reason. */
  kept: Array<{ key: string; reason: string }>;
  dryRun: boolean;
  /** Libs directory that was searched. */
  searched: string;
}

// @intent Exit-1 error naming the key and the searched libs dir (AC-2.5)
export class LibNotInstalledError extends ThonnasError {
  constructor(key: string, searched: string, global: boolean) {
    super(
      `Lib "${key}" is not installed ${global ? 'globally' : 'in this project'}. Searched: ${searched}`,
      1,
    );
  }
}

// @intent Refuse to remove a lib another installed package still depends on, unless forced
export class LibHasDependentsError extends ThonnasError {
  constructor(key: string, dependents: string[]) {
    super(
      `Cannot remove lib "${key}": still required by ${dependents.join(', ')}. ` +
        `Remove the dependents first, or pass --force.`,
      1,
    );
  }
}

// @intent A lib key is a single filesystem-safe path segment (same rule as getLibInstallKey)
function isSafeLibKey(key: string): boolean {
  return key !== '.' && key !== '..' && /^[A-Za-z0-9._-]+$/.test(key);
}

// @intent Dependency names declared by a lib manifest
function declaredDependencyNames(pkg: ThonnasPackage | undefined): string[] {
  return Object.keys((pkg?.dependencies ?? {}) as Record<string, string>);
}

// @usecase GlobalLibRemove@1.0.0
// @intent Remove an installed lib and the sibling libs only it needed (project or global scope)
export async function removeInstalledLib(
  key: string,
  options: RemoveInstalledLibOptions,
): Promise<RemoveInstalledLibResult> {
  const { discoverLibs } = await import('./discovery');
  const { InstallationTracker } = await import('./installation-tracker');
  const { getRecordedLibDevLinkKeys, removeLibDevLinkEntry } = await import('./lib-dev-links-file');
  const { removePackagesFromThonnasPackageLock } = await import('./thonnas-package-lock');

  // @intent Reject keys that could resolve outside .thonnas/libs (e.g. "..") before any delete
  if (!isSafeLibKey(key)) {
    throw new ThonnasError(
      `Invalid lib key "${key}". Use the key shown by \`thonnas lib list\` (letters, numbers, dots, underscores or hyphens).`,
      1,
    );
  }

  const root = options.root;
  const libsDir = getLibsDir(root);
  const libs = await discoverLibs(root);
  const tracker = new InstallationTracker(root);
  const installed = await tracker.getAllInstalled();

  const targetDir = path.join(libsDir, key);
  const targetLib = libs.find((lib) => lib.key === key);
  const targetOnDisk = await fs.lstat(targetDir).then(() => true, () => false);
  if (!targetLib && !targetOnDisk) {
    throw new LibNotInstalledError(key, libsDir, options.global === true);
  }
  const target = {
    key,
    name: targetLib?.name ?? key,
    path: targetLib?.path ?? targetDir,
  };

  const libNames = new Set(libs.map((lib) => lib.name));
  const depsOf = new Map<string, string[]>(libs.map((lib) => [lib.key, declaredDependencyNames(lib.package)]));
  const nonLibDependents = (name: string): string[] =>
    Object.values(installed)
      .filter((pkg) => !libNames.has(pkg.name) && pkg.dependencies && name in pkg.dependencies)
      .map((pkg) => pkg.name);

  // Dependents of the requested lib
  const libDependents = libs
    .filter((lib) => lib.key !== key && (depsOf.get(lib.key) ?? []).includes(target.name))
    .map((lib) => lib.name);
  const dependents = [...libDependents, ...nonLibDependents(target.name)];
  if (dependents.length > 0 && !options.force) {
    throw new LibHasDependentsError(key, dependents);
  }

  // Roots: libs that must stay even when nothing depends on them
  let rootNames: Set<string>;
  if (options.global) {
    rootNames = new Set(
      libs.filter((lib) => installed[lib.name]?.direct !== false).map((lib) => lib.name),
    );
  } else {
    const manifestPath = path.join(root, 'thonnas-package.json');
    const manifest = (await fs.pathExists(manifestPath)) ? await fs.readJson(manifestPath) : {};
    rootNames = new Set(Object.keys((manifest.dependencies ?? {}) as Record<string, string>));
  }

  // Candidates: transitive lib dependencies of the requested lib
  const byName = new Map(libs.map((lib) => [lib.name, lib]));
  const candidates = new Set<string>();
  const queue = [...(depsOf.get(key) ?? [])];
  while (queue.length > 0) {
    const name = queue.shift() as string;
    const lib = byName.get(name);
    if (!lib || lib.key === key || candidates.has(lib.key)) continue;
    candidates.add(lib.key);
    queue.push(...(depsOf.get(lib.key) ?? []));
  }

  // Prune to a fixed point: a candidate goes when no remaining package needs it
  const removedKeys = new Set<string>([key]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const candidateKey of candidates) {
      if (removedKeys.has(candidateKey)) continue;
      const candidate = libs.find((lib) => lib.key === candidateKey);
      if (!candidate) continue;
      const neededBy = libs
        .filter((lib) => !removedKeys.has(lib.key) && (depsOf.get(lib.key) ?? []).includes(candidate.name))
        .map((lib) => lib.name);
      const neededByOthers = nonLibDependents(candidate.name);
      const isRoot = rootNames.has(candidate.name);
      if (neededBy.length === 0 && neededByOthers.length === 0 && !isRoot) {
        removedKeys.add(candidateKey);
        changed = true;
      }
    }
  }
  const kept = [...candidates]
    .filter((candidateKey) => !removedKeys.has(candidateKey))
    .map((candidateKey) => ({
      key: candidateKey,
      reason: 'still required by another installed package or requested directly',
    }));

  const removed: RemovedLibEntry[] = [{ ...target, reason: 'requested' }];
  for (const removedKey of removedKeys) {
    if (removedKey === key) continue;
    const lib = libs.find((l) => l.key === removedKey);
    if (lib) {
      removed.push({ key: removedKey, name: lib.name, path: lib.path, reason: 'orphan-dependency' });
    }
  }

  if (options.dryRun) {
    return { removed, kept, dryRun: true, searched: libsDir };
  }

  const recordedDevLinks = await getRecordedLibDevLinkKeys(root);
  for (const entry of removed) {
    // fs.remove on a symlink removes the link, not its target
    await fs.remove(path.join(libsDir, entry.key));
    if (recordedDevLinks.has(entry.key)) {
      await removeLibDevLinkEntry(root, entry.key);
    }
    await tracker.removeInstallation(entry.name);
  }

  if (!options.global) {
    await removeRootLibDependency(root, target.name);
    // The authored lock is keyed by package name, not by lib key
    await removePackagesFromThonnasPackageLock(
      root,
      removed.map((entry) => entry.name),
    );
  }

  return { removed, kept, dryRun: false, searched: libsDir };
}

