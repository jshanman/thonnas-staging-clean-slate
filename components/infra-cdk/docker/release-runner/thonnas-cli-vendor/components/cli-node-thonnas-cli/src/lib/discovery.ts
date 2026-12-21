/**
 * Component and Module Discovery Utilities
 *
 * Shared utilities for discovering components and modules in Thonnas projects.
 * Used by: component list, module create, infra commands, doctor command.
 * Treats symlinks (and Windows junctions) to directories as valid component/module folders.
 */

import * as fs from 'fs-extra';
import { open as fsOpen } from 'fs/promises';
import * as path from 'path';
import { isPathIgnoredByGitignore, isPathIgnoredByThonnasIgnore } from './copy-with-gitignore';
import { Logger } from './logger';
import { PackageParser } from './package-parser';
import { PackageType, ThonnasPackage } from './types';
import { getComponentsDir, getLibsDir } from './thonnas-paths';

/**
 * Return true if path is a directory or a symlink/junction that resolves to a directory.
 * Use this when discovering components so dev-linked (symlinked) components are included.
 */
export async function isDirectoryOrSymlinkToDir(fullPath: string): Promise<boolean> {
  try {
    const stat = await fs.stat(fullPath);
    return stat.isDirectory();
  } catch {
    return false;
  }
}

/** Sync version for callers that need it (e.g. infra base). */
export function isDirectoryOrSymlinkToDirSync(fullPath: string): boolean {
  try {
    return fs.statSync(fullPath).isDirectory();
  } catch {
    return false;
  }
}

/**
 * Discovered component information
 */
export interface DiscoveredComponent {
  /** Component name from package.json */
  name: string;
  /** Component version */
  version: string;
  /** Full path to component directory */
  path: string;
  /** Full path to thonnas-package.json */
  packagePath: string;
  /** Parsed thonnas-package.json */
  package: ThonnasPackage;
}

/**
 * Discovered module information
 */
export interface DiscoveredModule {
  /** Module name from package.json */
  name: string;
  /** Module version */
  version: string;
  /** Full path to module directory */
  path: string;
  /** Full path to thonnas-package.json */
  packagePath: string;
  /** Parsed thonnas-package.json */
  package: ThonnasPackage;
  /** Parent component name */
  parentComponent: string;
  /** Parent component path */
  parentComponentPath: string;
  /** Parent component type from thonnas-package.json (e.g. api, web) */
  parentComponentType?: string;
}

/**
 * Discovered lib information
 */
export interface DiscoveredLib {
  /** Lib name from package.json */
  name: string;
  /** Lib version */
  version: string;
  /** Full path to lib directory */
  path: string;
  /** Full path to thonnas-package.json */
  packagePath: string;
  /** Parsed thonnas-package.json */
  package: ThonnasPackage;
  /** Stable lib key used under .thonnas/libs/{key} */
  key: string;
  /** Optional lib category, e.g. sdk or template-pack */
  libType?: string;
}

/**
 * Result entry for discover-by-filename (e.g. thonnas discover <filename>).
 * path is absolute; component/module identity optional; valid set when --with-validation is used.
 */
export interface DiscoveredFileEntry {
  path: string;
  component?: string;
  module?: string;
  lib?: string;
  valid?: boolean;
}

/**
 * Unified discovered item (component or module)
 * Useful when processing both types uniformly
 */
export interface DiscoveredItem {
  /** Component or module name */
  name: string;
  /** Item version */
  version: string;
  /** Full path to item directory */
  path: string;
  /** Full path to thonnas-package.json */
  packagePath: string;
  /** 'component', 'module', or 'lib' */
  type: PackageType;
  /** Parent component name (for modules only) */
  parentComponent?: string;
  /** Parsed thonnas-package.json */
  package: ThonnasPackage;
}

/**
 * Convert a DiscoveredComponent to a DiscoveredItem
 */
export function componentToItem(component: DiscoveredComponent): DiscoveredItem {
  return {
    name: component.name,
    version: component.version,
    path: component.path,
    packagePath: component.packagePath,
    type: 'component',
    package: component.package,
  };
}

/**
 * Convert a DiscoveredModule to a DiscoveredItem
 */
export function moduleToItem(module: DiscoveredModule): DiscoveredItem {
  return {
    name: module.name,
    version: module.version,
    path: module.path,
    packagePath: module.packagePath,
    type: 'module',
    parentComponent: module.parentComponent,
    package: module.package,
  };
}

/**
 * Convert a DiscoveredLib to a DiscoveredItem
 */
export function libToItem(lib: DiscoveredLib): DiscoveredItem {
  return {
    name: lib.name,
    version: lib.version,
    path: lib.path,
    packagePath: lib.packagePath,
    type: 'lib',
    package: lib.package,
  };
}

export interface DiscoveryOptions {
  /** Only include components with package_type: 'component' (default: true) */
  filterByPackageType?: boolean;
  /** Include hidden directories (default: false) */
  includeHidden?: boolean;
}

export interface DiscoverFilePathOptions {
  packageTypes?: PackageType[];
}

const DEFAULT_DISCOVER_FILE_PACKAGE_TYPES: PackageType[] = ['component', 'module'];

/**
 * Test a component or module name against a glob-style pattern.
 * Only matches the name itself (no path separators). * = any characters, ? = single character.
 * @intent Support --skip patterns for setup/build/start/stop (e.g. "mobile*", "tm-health-check")
 */
export function nameMatchesGlob(name: string, pattern: string): boolean {
  if (!pattern) return false;
  const re = new RegExp(
    '^' +
      pattern
        .replace(/[.+^${}()|[\]\\]/g, '\\$&')
        .replace(/\*/g, '.*')
        .replace(/\?/g, '.') +
      '$',
  );
  return re.test(name);
}

/**
 * Return true if the component or module should be skipped given a list of glob patterns.
 * A unit is skipped if any pattern matches its componentKey or (when present) its moduleAlias.
 * @intent Filter discovered units by --skip for setup/build/start/stop
 */
export function shouldSkipByPatterns(
  componentKey: string,
  moduleAlias: string | undefined,
  skipPatterns: string[],
): boolean {
  if (!skipPatterns.length) return false;
  for (const p of skipPatterns) {
    if (nameMatchesGlob(componentKey, p)) return true;
    if (moduleAlias && nameMatchesGlob(moduleAlias, p)) return true;
  }
  return false;
}

/**
 * Discover all components in a project
 * 
 * Searches the `components/` directory for directories containing
 * thonnas-package.json files.
 * 
 * @param projectRoot - Root path of the project
 * @param options - Discovery options
 * @returns Array of discovered components
 */
export async function discoverComponents(
  projectRoot: string,
  options: DiscoveryOptions = {},
): Promise<DiscoveredComponent[]> {
  const { filterByPackageType = true, includeHidden = false } = options;
  const components: DiscoveredComponent[] = [];
  const componentsDir = getComponentsDir(projectRoot);

  if (!(await fs.pathExists(componentsDir))) {
    Logger.debug(`Components directory not found: ${componentsDir}`);
    return components;
  }

  try {
    const entries = await fs.readdir(componentsDir, { withFileTypes: true });

    for (const entry of entries) {
      // Skip hidden directories unless requested
      if (!includeHidden && entry.name.startsWith('.')) {
        continue;
      }

      if (entry.name === 'node_modules') continue;

      const componentDir = path.join(componentsDir, entry.name);
      if (!(await isDirectoryOrSymlinkToDir(componentDir))) continue;
      const packagePath = path.join(componentDir, 'thonnas-package.json');

      if (!(await fs.pathExists(packagePath))) {
        continue;
      }

      try {
        // @intent Lenient discovery parse; skip install-time infra_provider rules
        const pkg = await PackageParser.parseThonnasPackage(packagePath, { strict: false });

        // Filter by package_type if requested
        if (filterByPackageType && pkg.thonnas.package_type !== 'component') {
          continue;
        }

        components.push({
          name: pkg.name,
          version: pkg.version,
          path: componentDir,
          packagePath,
          package: pkg,
        });
      } catch (error) {
        Logger.debug(`Failed to parse package at ${packagePath}: ${(error as Error).message}`);
      }
    }
  } catch (error) {
    Logger.debug(`Failed to search components directory: ${(error as Error).message}`);
  }

  return components;
}

/**
 * Discover modules within a component
 * 
 * Uses the `thonnas.module_path` field from the component's thonnas-package.json
 * to locate the modules directory.
 * 
 * @param component - The parent component
 * @returns Array of discovered modules
 */
export async function discoverModules(
  component: DiscoveredComponent,
): Promise<DiscoveredModule[]> {
  const modules: DiscoveredModule[] = [];
  const modulePath = component.package.thonnas.module_path;

  if (!modulePath) {
    return modules;
  }

  const modulesDir = path.join(component.path, modulePath);

  if (!(await fs.pathExists(modulesDir))) {
    Logger.debug(`Module path ${modulesDir} does not exist for ${component.name}`);
    return modules;
  }

  try {
    const entries = await fs.readdir(modulesDir, { withFileTypes: true });

    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue;

      const moduleDir = path.join(modulesDir, entry.name);
      if (!(await isDirectoryOrSymlinkToDir(moduleDir))) continue;
      const packagePath = path.join(moduleDir, 'thonnas-package.json');

      if (!(await fs.pathExists(packagePath))) {
        continue;
      }

      try {
        // @intent Use lenient parsing for discovery; strict business rules not needed here
        const pkg = await PackageParser.parseThonnasPackage(packagePath, { strict: false });

        // Only include module packages
        if (pkg.thonnas.package_type !== 'module') {
          continue;
        }

        modules.push({
          name: pkg.name,
          version: pkg.version,
          path: moduleDir,
          packagePath,
          package: pkg,
          parentComponent: component.name,
          parentComponentPath: component.path,
          parentComponentType: component.package.thonnas?.component_type ?? 'custom',
        });
      } catch (error) {
        Logger.debug(`Failed to parse module package at ${packagePath}: ${(error as Error).message}`);
      }
    }
  } catch (error) {
    Logger.debug(`Failed to search modules in ${modulesDir}: ${(error as Error).message}`);
  }

  return modules;
}

// @intent Walk installed lib roots and collect lib package manifests
async function collectLibPackagePaths(directory: string, packagePaths: string[]): Promise<void> {
  if (!(await fs.pathExists(directory))) return;

  const entries = await fs.readdir(directory, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name === 'node_modules' || entry.name === '.git') continue;

    const fullPath = path.join(directory, entry.name);
    if (!(await isDirectoryOrSymlinkToDir(fullPath))) continue;

    const packagePath = path.join(fullPath, 'thonnas-package.json');
    if (await fs.pathExists(packagePath)) {
      packagePaths.push(packagePath);
    }

    await collectLibPackagePaths(fullPath, packagePaths);
  }
}

/**
 * Discover all installed libs below .thonnas/libs.
 */
export async function discoverLibs(projectRoot: string): Promise<DiscoveredLib[]> {
  const libs: DiscoveredLib[] = [];
  const libsDir = getLibsDir(projectRoot);

  if (!(await fs.pathExists(libsDir))) {
    Logger.debug(`Libs directory not found: ${libsDir}`);
    return libs;
  }

  try {
    const packagePaths: string[] = [];
    await collectLibPackagePaths(libsDir, packagePaths);

    for (const packagePath of packagePaths) {
      try {
        const pkg = await PackageParser.parseThonnasPackage(packagePath, { strict: false });
        if (pkg.thonnas.package_type !== 'lib') {
          continue;
        }

        const libPath = path.dirname(packagePath);
        libs.push({
          name: pkg.name,
          version: pkg.version,
          path: libPath,
          packagePath,
          package: pkg,
          key: pkg.thonnas.key || path.basename(libPath),
          libType: pkg.thonnas.lib_type,
        });
      } catch (error) {
        Logger.debug(`Failed to parse lib package at ${packagePath}: ${(error as Error).message}`);
      }
    }
  } catch (error) {
    Logger.debug(`Failed to search libs directory: ${(error as Error).message}`);
  }

  return libs;
}

/**
 * Discover all components and their modules
 * 
 * Convenience function that calls discoverComponents and then
 * discoverModules for each component.
 * 
 * @param projectRoot - Root path of the project
 * @param options - Discovery options
 * @returns Object containing arrays of components and modules
 */
export async function discoverAll(
  projectRoot: string,
  options: DiscoveryOptions = {},
): Promise<{
  components: DiscoveredComponent[];
  modules: DiscoveredModule[];
  libs: DiscoveredLib[];
}> {
  const components = await discoverComponents(projectRoot, options);
  const modules: DiscoveredModule[] = [];

  for (const component of components) {
    const componentModules = await discoverModules(component);
    modules.push(...componentModules);
  }

  const libs = await discoverLibs(projectRoot);

  return { components, modules, libs };
}

// @intent Find all components that contain a specific module by name, composing discoverAll
export async function discoverComponentsWithModule(
  projectRoot: string,
  moduleName: string,
  options: DiscoveryOptions = {},
): Promise<DiscoveredModule[]> {
  const { modules } = await discoverAll(projectRoot, options);
  return modules.filter(m => {
    const baseName = path.basename(m.path);
    return baseName === moduleName;
  });
}

// @intent Validate that discovered module paths exist and are consistent
export async function validateModuleDependencies(
  modules: DiscoveredModule[],
): Promise<void> {
  for (const mod of modules) {
    if (!(await fs.pathExists(mod.path))) {
      throw new Error(
        `Module path does not exist: ${mod.path} (in component ${mod.parentComponent})`
      );
    }
    if (!(await fs.pathExists(mod.packagePath))) {
      throw new Error(
        `Module thonnas-package.json missing: ${mod.packagePath} (in component ${mod.parentComponent})`
      );
    }
    if (!(await fs.pathExists(mod.parentComponentPath))) {
      throw new Error(
        `Parent component path does not exist: ${mod.parentComponentPath}`
      );
    }
  }
}

/**
 * Discover all paths where a given filename exists under component roots and module_path-derived dirs.
 * Composes discoverComponents and discoverModules; checks each location for the file.
 * @param projectRoot - Project root (components/ lives here)
 * @param filename - Filename to look for (e.g. thonnas-ai.json)
 * @returns List of absolute paths with optional component/module identity
 */
export async function discoverFilePaths(
  projectRoot: string,
  filename: string,
  options: DiscoverFilePathOptions = {},
): Promise<DiscoveredFileEntry[]> {
  const entries: DiscoveredFileEntry[] = [];
  const packageTypes = new Set(options.packageTypes ?? DEFAULT_DISCOVER_FILE_PACKAGE_TYPES);
  const needsComponents = packageTypes.has('component') || packageTypes.has('module');
  const discoveredComponents = needsComponents ? await discoverComponents(projectRoot) : [];
  const components = packageTypes.has('component') ? discoveredComponents : [];
  const modules = packageTypes.has('module')
    ? (await Promise.all(discoveredComponents.map((component) => discoverModules(component)))).flat()
    : [];
  const libs = packageTypes.has('lib')
    ? await discoverLibs(projectRoot)
    : [];

  for (const comp of components) {
    const filePath = path.join(comp.path, filename);
    if (await fs.pathExists(filePath)) {
      entries.push({ path: path.resolve(filePath), component: comp.name });
    }
  }

  for (const mod of modules) {
    const filePath = path.join(mod.path, filename);
    if (await fs.pathExists(filePath)) {
      entries.push({
        path: path.resolve(filePath),
        component: mod.parentComponent,
        module: mod.name,
      });
    }
  }

  for (const lib of libs) {
    const filePath = path.join(lib.path, filename);
    if (await fs.pathExists(filePath)) {
      entries.push({
        path: path.resolve(filePath),
        lib: lib.name,
      });
    }
  }

  return entries;
}

/**
 * Entry for a module-owned file (under component's module_path/<tm-name>).
 * @intent Shared module-relevant discovery for extract and build (AC-8.1)
 */
export interface ModuleOwnedFileEntry {
  /** Absolute path to the file */
  path: string;
  /** Component name (e.g. api-nest) */
  componentName: string;
  /** Path relative to component root */
  relativePath: string;
  /** Parent discovered module */
  module: DiscoveredModule;
}

/**
 * Entry for a file outside module path that references the module (e.g. wiring file).
 * @intent Shared module-relevant discovery for extract and build (AC-8.1)
 */
export interface ModuleReferencingFileEntry {
  /** Absolute path to the file */
  path: string;
  /** Component name (folder under components/); empty for root-level refs */
  componentName: string;
  /** Path relative to component root, or relative to project root when isRoot */
  relativePath: string;
  /** True when file is outside components/ (e.g. project root, project/preferences) */
  isRoot?: boolean;
}

/**
 * Result of discoverModuleRelevantFiles.
 * Used by extract (what to copy and which wiring files to process) and by build (AI-remove scope).
 */
export interface ModuleRelevantDiscoveryResult {
  /** All files under each component's module_path/<tm-name> */
  moduleOwnedFiles: ModuleOwnedFileEntry[];
  /** Files outside those paths that reference the module (imports, includes, comments, annotations) */
  referencingFiles: ModuleReferencingFileEntry[];
  /** Discovered modules (for structure and metadata) */
  modules: DiscoveredModule[];
}

/**
 * Extensions to skip when scanning for module references (binary / non-text).
 * Content-based binary detection (null byte / non-printable) is also applied so
 * renamed or unknown binaries are skipped regardless of extension.
 */
const BINARY_SKIP_EXTENSIONS = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.ico', '.webp', '.svg', '.avif',
  '.pdf', '.woff', '.woff2', '.ttf', '.eot', '.otf',
  '.zip', '.tar', '.gz', '.tgz', '.bz2', '.xz', '.7z', '.rar',
  '.mp3', '.mp4', '.webm', '.ogg', '.wav', '.m4a', '.mov', '.avi',
  '.exe', '.dll', '.so', '.dylib', '.bin',
  '.pyc', '.pyo', '.class', '.o', '.obj', '.a', '.lib',
]);

const BINARY_DETECT_SAMPLE_SIZE = 8192;
const BINARY_NON_PRINTABLE_RATIO_THRESHOLD = 0.3;

/**
 * Detect if a file is likely binary by reading the first 8KB.
 * Skips files that contain a null byte or where >30% of bytes are non-printable
 * (control chars other than \t \n \r). Works regardless of extension.
 * On open/read error returns false so caller can try readFile; unreadable files are skipped when readFile throws.
 */
async function isLikelyBinaryFile(filePath: string): Promise<boolean> {
  let f: Awaited<ReturnType<typeof fsOpen>> | undefined;
  try {
    f = await fsOpen(filePath, 'r');
    const buf = Buffer.alloc(BINARY_DETECT_SAMPLE_SIZE);
    const { bytesRead } = await f.read(buf, 0, BINARY_DETECT_SAMPLE_SIZE, 0);
    await f.close();
    f = undefined;
    if (bytesRead === 0) return false;
    const chunk = buf.subarray(0, bytesRead);
    if (chunk.includes(0)) return true;
    let nonPrintable = 0;
    for (let i = 0; i < bytesRead; i++) {
      const b = chunk[i];
      if (b < 9 || (b > 13 && b < 32) || b === 127) nonPrintable++;
    }
    return nonPrintable / bytesRead > BINARY_NON_PRINTABLE_RATIO_THRESHOLD;
  } catch {
    return false;
  } finally {
    if (f !== undefined) {
      try {
        await f.close();
      } catch {
        // ignore
      }
    }
  }
}

function shouldSkipFileByExtension(filePath: string): boolean {
  return BINARY_SKIP_EXTENSIONS.has(path.extname(filePath).toLowerCase());
}

async function shouldSkipFileForReferenceScan(filePath: string): Promise<boolean> {
  if (shouldSkipFileByExtension(filePath)) return true;
  return isLikelyBinaryFile(filePath);
}

function escapeRegexLiteral(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// @intent Match whole tm-module references without catching longer module names
export function contentHasExactModuleReference(content: string, moduleName: string): boolean {
  if (!moduleName) return false;
  const escaped = escapeRegexLiteral(moduleName);
  const exactRef = new RegExp(`(^|[^A-Za-z0-9_-])${escaped}(?=$|[^A-Za-z0-9_-])`);
  return exactRef.test(content);
}

// @intent List exact tm-module references while preserving module-name boundaries
export function discoverExactTmModuleReferences(content: string): string[] {
  const modules = new Set<string>();
  const tmRef = /(^|[^A-Za-z0-9_-])(tm-[a-z0-9][a-z0-9-]*)(?=$|[^A-Za-z0-9_-])/g;
  let match: RegExpExecArray | null;
  while ((match = tmRef.exec(content)) !== null) {
    modules.add(match[2]);
  }
  return [...modules].sort();
}

async function walkFiles(dir: string, baseDir: string): Promise<{ path: string; relative: string }[]> {
  const out: { path: string; relative: string }[] = [];
  if (!(await fs.pathExists(dir))) return out;
  const entries = await fs.readdir(dir, { withFileTypes: true });
  for (const e of entries) {
    const full = path.join(dir, e.name);
    const rel = path.relative(baseDir, full);
    if (e.name === 'node_modules' || e.name === '.git') continue;
    if (e.isDirectory()) {
      out.push(...(await walkFiles(full, baseDir)));
    } else if (e.isFile()) {
      out.push({ path: full, relative: rel });
    }
  }
  return out;
}

/**
 * Walk directory for files, skipping paths that are .gitignored (relative to projectRoot).
 * Does not descend into ignored directories, so node_modules/dist/build etc. are never scanned.
 */
async function walkFilesRespectingGitignore(
  projectRoot: string,
  dir: string,
  baseDir: string,
): Promise<{ path: string; relative: string }[]> {
  const out: { path: string; relative: string }[] = [];
  if (!(await fs.pathExists(dir))) return out;
  const entries = await fs.readdir(dir, { withFileTypes: true });
  for (const e of entries) {
    const full = path.join(dir, e.name);
    const relFromBase = path.relative(baseDir, full);
    const relFromProject = path.relative(projectRoot, full).replace(/\\/g, '/');
    if (e.name === 'node_modules' || e.name === '.git') continue;
    if (await isPathIgnoredByGitignore(projectRoot, relFromProject)) continue;
    if (e.isDirectory()) {
      out.push(...(await walkFilesRespectingGitignore(projectRoot, full, baseDir)));
    } else if (e.isFile()) {
      out.push({ path: full, relative: relFromBase });
    }
  }
  return out;
}

/**
 * Walk project root (excluding components/) for files that reference the module; add to referencingFiles with isRoot.
 * Respects .gitignore recursively from project root (and parent dirs) so only non-ignored files are included.
 */
async function addRootLevelReferencingFiles(
  projectRoot: string,
  componentsDir: string,
  moduleName: string,
  referencingFiles: ModuleReferencingFileEntry[],
): Promise<void> {
  const componentsBasename = path.basename(componentsDir);
  if (!(await fs.pathExists(projectRoot))) return;
  const entries = await fs.readdir(projectRoot, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(projectRoot, entry.name);
    const rel = path.relative(projectRoot, full).replace(/\\/g, '/');
    if (entry.name === 'node_modules' || entry.name === '.git') continue;
    if (await isPathIgnoredByGitignore(projectRoot, rel)) continue;
    if (await isPathIgnoredByThonnasIgnore(projectRoot, rel)) continue;
    if (entry.isDirectory()) {
      if (entry.name === componentsBasename) continue;
      await walkRootDirForReferences(full, projectRoot, moduleName, referencingFiles);
    } else if (entry.isFile()) {
      if (await shouldSkipFileForReferenceScan(full)) continue;
      if (await isPathIgnoredByGitignore(projectRoot, rel)) continue;
      if (await isPathIgnoredByThonnasIgnore(projectRoot, rel)) continue;
      try {
        const content = await fs.readFile(full, 'utf8');
        if (contentHasExactModuleReference(content, moduleName)) {
          referencingFiles.push({
            path: full,
            componentName: '',
            relativePath: rel,
            isRoot: true,
          });
        }
      } catch {
        // Skip unreadable files
      }
    }
  }
}

async function walkRootDirForReferences(
  dir: string,
  projectRoot: string,
  moduleName: string,
  referencingFiles: ModuleReferencingFileEntry[],
): Promise<void> {
  if (!(await fs.pathExists(dir))) return;
  const entries = await fs.readdir(dir, { withFileTypes: true });
  for (const e of entries) {
    const full = path.join(dir, e.name);
    const rel = path.relative(projectRoot, full).replace(/\\/g, '/');
    if (e.name === 'node_modules' || e.name === '.git') continue;
    if (await isPathIgnoredByGitignore(projectRoot, rel)) continue;
    if (await isPathIgnoredByThonnasIgnore(projectRoot, rel)) continue;
    if (e.isDirectory()) {
      await walkRootDirForReferences(full, projectRoot, moduleName, referencingFiles);
    } else if (e.isFile()) {
      if (await shouldSkipFileForReferenceScan(full)) continue;
      try {
        const content = await fs.readFile(full, 'utf8');
        if (contentHasExactModuleReference(content, moduleName)) {
          referencingFiles.push({
            path: full,
            componentName: '',
            relativePath: rel,
            isRoot: true,
          });
        }
      } catch {
        // Skip unreadable files
      }
    }
  }
}

/**
 * Discover all module-relevant files: (a) files under module_path/<tm-name>, (b) files that reference the module.
 * Shared by extract (detection) and build (AI-remove scope). Single implementation; no duplicate logic (US-8, AC-8.1).
 * @intent Shared module-relevant discovery for extract and build (AC-1.2, AC-8.1)
 */
export async function discoverModuleRelevantFiles(
  projectRoot: string,
  moduleName: string,
  options: DiscoveryOptions = {},
): Promise<ModuleRelevantDiscoveryResult> {
  const modules = await discoverComponentsWithModule(projectRoot, moduleName, options);
  const moduleOwnedFiles: ModuleOwnedFileEntry[] = [];
  const referencingFiles: ModuleReferencingFileEntry[] = [];
  const modulePaths = new Set(modules.map(m => m.path));

  for (const mod of modules) {
    const files = await walkFiles(mod.path, mod.parentComponentPath);
    for (const { path: filePath, relative: relativePath } of files) {
      moduleOwnedFiles.push({
        path: filePath,
        componentName: mod.parentComponent,
        relativePath,
        module: mod,
      });
    }
  }

  const componentsDir = getComponentsDir(projectRoot);
  const isUnderModulePath = (filePath: string): boolean => {
    const normalized = path.resolve(filePath);
    for (const modPath of modulePaths) {
      const base = path.resolve(modPath);
      if (normalized === base || normalized.startsWith(base + path.sep)) return true;
    }
    return false;
  };

  const componentFoldersWithModule = new Set(modules.map(m => path.basename(m.parentComponentPath)));

  if (await fs.pathExists(componentsDir)) {
    const compEntries = await fs.readdir(componentsDir, { withFileTypes: true });
    for (const entry of compEntries) {
      if (!entry.isDirectory()) continue;
      if (!componentFoldersWithModule.has(entry.name)) continue;
      const compPath = path.join(componentsDir, entry.name);
      const allFiles = await walkFilesRespectingGitignore(projectRoot, compPath, compPath);
      for (const { path: filePath, relative: relativePath } of allFiles) {
        if (isUnderModulePath(filePath)) continue;
        if (await shouldSkipFileForReferenceScan(filePath)) continue;
        if (await isPathIgnoredByThonnasIgnore(compPath, relativePath)) continue;
        try {
          const content = await fs.readFile(filePath, 'utf8');
          if (contentHasExactModuleReference(content, moduleName)) {
            referencingFiles.push({ path: filePath, componentName: entry.name, relativePath });
          }
        } catch {
          // Skip unreadable files
        }
      }
    }
  }

  await addRootLevelReferencingFiles(projectRoot, componentsDir, moduleName, referencingFiles);

  return { moduleOwnedFiles, referencingFiles, modules };
}

