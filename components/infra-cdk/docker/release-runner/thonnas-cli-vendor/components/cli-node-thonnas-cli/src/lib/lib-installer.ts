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
import { LIB_UPDATE_MANIFEST, type LibUpdateManifest } from './lib-package-generator';

export interface InstallLoadedLibOptions {
  projectRoot: string;
  updateRootDependency?: boolean;
  /** When true, drop a recorded dest-link and copy a published tree. */
  replaceDevLink?: boolean;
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
  const destExists = await fs.pathExists(path.join(destination, 'thonnas-package.json'));
  const updateManifestPath = path.join(loaded.extractedPath, LIB_UPDATE_MANIFEST);
  const copyFilter = (src: string) => path.basename(src) !== '.git';

  if (destExists && (await fs.pathExists(updateManifestPath))) {
    const update = (await fs.readJson(updateManifestPath)) as LibUpdateManifest;
    const destPkg = await fs.readJson(path.join(destination, 'thonnas-package.json'));
    if (update.from_version && destPkg.version && update.from_version !== destPkg.version) {
      throw new Error(
        `Installed lib ${key}@${destPkg.version} does not match this package's previous version ` +
          `${update.from_version}. Install ${update.from_version} first, or remove .thonnas/libs/${key} ` +
          `and install ${loaded.version} as a fresh copy.`,
      );
    }
    Logger.info(`  Updating lib ${key} (${destPkg.version} → ${loaded.version})`);
    await fs.copy(loaded.extractedPath, destination, {
      overwrite: true,
      errorOnExist: false,
      filter: copyFilter,
    });
    for (const rel of update.deleted) {
      const normalized = rel.replace(/\\/g, '/');
      if (!normalized || normalized.split('/').includes('..')) continue;
      await fs.remove(path.join(destination, ...normalized.split('/')));
    }
  } else {
    await fs.remove(destination);
    await fs.copy(loaded.extractedPath, destination, {
      overwrite: true,
      errorOnExist: false,
      filter: copyFilter,
    });
  }
  // Nested node_modules was an obsolete require shim; never keep it after install.
  await fs.remove(path.join(destination, 'node_modules'));

  await ensureLibsGitignored(options.projectRoot);
  if (options.updateRootDependency) {
    await updateRootLibDependency(options.projectRoot, loaded.name, loaded.version);
  }

  return {
    name: loaded.name,
    version: loaded.version,
    key,
    path: destination,
  };
}

