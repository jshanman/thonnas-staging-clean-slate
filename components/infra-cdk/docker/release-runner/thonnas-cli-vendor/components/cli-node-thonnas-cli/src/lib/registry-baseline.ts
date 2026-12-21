/**
 * Registry baseline helpers for module extract (wiring file at component version).
 * Fetches a component package from the registry and returns a single file's content for use as wiring baseline.
 */

import * as fs from 'fs-extra';
import * as path from 'path';
import * as os from 'os';
import { exec } from 'child_process';
import { promisify } from 'util';
import { RegistryClient } from './registry-client';
import { PackageExtractor } from './package-extractor';
import { Logger } from './logger';
import { PackageSourceConfigManager } from './package-source-config';
import { isCreatePatchContent } from './module-patch-paths';

const execAsync = promisify(exec);

interface BaselinePatchManifestEntry {
  file?: unknown;
}

interface BaselinePatchManifest {
  patches?: BaselinePatchManifestEntry[];
}

// @intent Normalize package file paths across Windows and package patch layouts
function baselineFileCandidates(tempDir: string, packageName: string, relativeFilePath: string): string[] {
  const normalized = relativeFilePath.replace(/\\/g, '/');
  const packageSlug = packageName.replace(/^@thonnas\//, '');
  return [
    path.join(tempDir, normalized),
    path.join(tempDir, 'components', packageSlug, normalized),
  ];
}

// @intent Resolve manifest patch paths while supporting legacy file layouts.
function resolveManifestPatchPath(tempDir: string, patchDir: string, manifestFile: string): string {
  if (!manifestFile.endsWith('.patch')) {
    throw new Error(`Invalid baseline package patch entry in manifest: ${manifestFile}`);
  }

  let relativePatchPath = manifestFile.trim().replace(/\\/g, '/');
  if (path.isAbsolute(relativePatchPath) || relativePatchPath.split('/').includes('..')) {
    throw new Error(`Invalid baseline package patch path in manifest: ${manifestFile}`);
  }
  if (relativePatchPath.startsWith('patches/')) {
    relativePatchPath = relativePatchPath.slice('patches/'.length);
  }

  const resolved = relativePatchPath.startsWith('initial/')
    ? path.resolve(tempDir, 'patches', ...relativePatchPath.split('/'))
    : path.resolve(patchDir, ...relativePatchPath.split('/'));
  const patchRoot = path.resolve(tempDir, 'patches');
  if (resolved !== patchRoot && !resolved.startsWith(`${patchRoot}${path.sep}`)) {
    throw new Error(`Invalid baseline package patch path in manifest: ${manifestFile}`);
  }
  return resolved;
}

// @intent Apply only manifest-listed patches so stale package files cannot break baselines.
async function getManifestPatchFiles(tempDir: string, patchDir: string): Promise<Array<{ file: string; path: string }>> {
  const manifestPath = path.join(tempDir, 'patches', 'manifest.json');
  if (!(await fs.pathExists(manifestPath))) {
    throw new Error(`patches/manifest.json not found in baseline package: ${manifestPath}`);
  }

  const manifest = await fs.readJson(manifestPath) as BaselinePatchManifest;
  if (!Array.isArray(manifest.patches)) {
    throw new Error(`Invalid patches/manifest.json in baseline package: patches must be an array`);
  }

  const patchEntries: Array<{ file: string; path: string }> = [];
  const manifestPatchPaths = new Set<string>();
  for (const entry of manifest.patches) {
    if (typeof entry.file !== 'string' || entry.file.trim().length === 0) {
      throw new Error(`Invalid baseline package patch entry in manifest: missing file`);
    }
    const patchFile = entry.file.trim();
    const patchPath = resolveManifestPatchPath(tempDir, patchDir, patchFile);
    if (!(await fs.pathExists(patchPath))) {
      throw new Error(`Manifest-listed baseline package patch not found: ${patchFile}`);
    }
    manifestPatchPaths.add(path.resolve(patchPath));
    patchEntries.push({ file: patchFile, path: patchPath });
  }

  const unreferencedPatchFiles = (await fs.readdir(patchDir))
    .filter((file) => file.endsWith('.patch'))
    .filter((file) => !manifestPatchPaths.has(path.resolve(patchDir, file)))
    .sort();
  for (const patchFile of unreferencedPatchFiles) {
    Logger.warn(`Ignoring unreferenced baseline package patch: ${patchFile}`);
  }

  return patchEntries;
}

// @intent Rebuild patch-based component packages before reading baseline files
async function applyInitialPatchesIfPresent(tempDir: string): Promise<void> {
  const patchDir = path.join(tempDir, 'patches', 'initial');
  if (!(await fs.pathExists(patchDir))) return;

  const patchFiles = await getManifestPatchFiles(tempDir, patchDir);

  for (const patchFile of patchFiles) {
    const patchPath = patchFile.path;
    await execAsync(`git apply --whitespace=nowarn "${patchPath}"`, { cwd: tempDir }).catch((err: any) => {
      if (err.stderr) Logger.debug(`baseline git apply stderr (${patchFile.file}): ${err.stderr}`);
      throw new Error(`Failed to apply baseline package patch ${patchFile.file}: ${err.message ?? err}`);
    });
  }
}

// @intent Read a baseline file from materialized or reconstructed package paths
async function readBaselineFile(
  tempDir: string,
  packageName: string,
  relativeFilePath: string,
  options: { preferComponentTree?: boolean } = {},
): Promise<string | null> {
  const candidates = baselineFileCandidates(tempDir, packageName, relativeFilePath);
  // @intent In a reconstructed patch-based package the component tree is the truth; the package root holds marketplace metadata
  if (options.preferComponentTree) candidates.reverse();
  for (const candidate of candidates) {
    if (await fs.pathExists(candidate)) {
      return fs.readFile(candidate, 'utf8');
    }
  }
  return null;
}

export interface MaterializedBaselinePackage {
  dir: string;
  resolvedVersion: string;
  initialPatchPromise?: Promise<void>;
}

// @intent Keep one materialized component baseline per extract run
export class ComponentBaselineCache {
  private readonly tempRoot: string;
  private readonly packageCache = new Map<string, Promise<MaterializedBaselinePackage>>();
  private tempRootCreated = false;

  constructor(tempRoot?: string) {
    this.tempRoot =
      tempRoot ??
      path.join(
        os.tmpdir(),
        `thonnas-registry-baseline-cache-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      );
  }

  // @intent Read requested files from cached registry package materializations
  async readFile(packageName: string, version: string, relativeFilePath: string): Promise<string> {
    const localBaselineRoot = process.env.THONNAS_EXTRACT_BASELINE_DIR;
    if (localBaselineRoot) {
      const pkgDir = path.join(localBaselineRoot, packageName.replace(/^@thonnas\//, ''));
      // @intent A local baseline laid out like a reconstructed patch-based package (component tree under components/<key>/) is read component-first, like the registry path
      const componentTree = await fs.pathExists(path.join(pkgDir, 'components', packageName.replace(/^@thonnas\//, '')));
      const localContent = await readBaselineFile(pkgDir, packageName, relativeFilePath, { preferComponentTree: componentTree });
      if (localContent === null) {
        throw new Error(
          `Baseline file not found: ${relativeFilePath} in ${pkgDir} ` +
            `(THONNAS_EXTRACT_BASELINE_DIR=${localBaselineRoot})`,
        );
      }
      return localContent;
    }

    const materialized = await this.getMaterializedPackage(packageName, version);
    // @intent A patch-based package keeps marketplace metadata at its root under names a component also uses
    // (package.json, README.md, thonnas-package.json). Reconstruct first and read the component tree, so a wiring
    // baseline for components/<key>/package.json is the component's npm manifest, never the tarball descriptor (FEAT-001 P5a).
    if (await fs.pathExists(path.join(materialized.dir, 'patches', 'initial'))) {
      await this.applyInitialPatchesOnce(materialized);
      const componentContent = await readBaselineFile(materialized.dir, packageName, relativeFilePath, { preferComponentTree: true });
      if (componentContent !== null) return componentContent;
      throw new Error(
        `File not found in package: ${relativeFilePath} (in ${packageName}@${materialized.resolvedVersion})`,
      );
    }
    const directContent = await readBaselineFile(materialized.dir, packageName, relativeFilePath);
    if (directContent !== null) return directContent;

    await this.applyInitialPatchesOnce(materialized);
    const reconstructedContent = await readBaselineFile(materialized.dir, packageName, relativeFilePath);
    if (reconstructedContent === null) {
      throw new Error(
        `File not found in package: ${relativeFilePath} (in ${packageName}@${materialized.resolvedVersion})`,
      );
    }
    return reconstructedContent;
  }

  // @intent Materialize a full component package once for metadata/discovery consumers
  async materializePackage(
    packageName: string,
    version: string,
    options: { applyInitialPatches?: boolean } = {},
  ): Promise<MaterializedBaselinePackage> {
    const localBaselineRoot = process.env.THONNAS_EXTRACT_BASELINE_DIR;
    if (localBaselineRoot) {
      const pkgDir = path.join(localBaselineRoot, packageName.replace(/^@thonnas\//, ''));
      if (!(await fs.pathExists(pkgDir))) {
        throw new Error(
          `Baseline package not found: ${pkgDir} (THONNAS_EXTRACT_BASELINE_DIR=${localBaselineRoot})`,
        );
      }
      return { dir: pkgDir, resolvedVersion: version };
    }

    const materialized = await this.getMaterializedPackage(packageName, version);
    if (options.applyInitialPatches) {
      await this.applyInitialPatchesOnce(materialized);
    }
    return materialized;
  }

  // @intent Remove cached baseline packages after extraction completes
  async cleanup(): Promise<void> {
    this.packageCache.clear();
    if (!this.tempRootCreated) return;
    await fs.remove(this.tempRoot).catch((err) => Logger.debug(`Cleanup baseline cache: ${err.message}`));
    this.tempRootCreated = false;
  }

  // @intent Reuse package resolution and extraction for repeated file reads
  private async getMaterializedPackage(
    packageName: string,
    version: string,
  ): Promise<MaterializedBaselinePackage> {
    const cacheKey = `${packageName}@${version}`;
    const cached = this.packageCache.get(cacheKey);
    if (cached) return cached;

    const materialization = this.downloadAndExtractPackage(packageName, version).catch((err) => {
      this.packageCache.delete(cacheKey);
      throw err;
    });
    this.packageCache.set(cacheKey, materialization);
    return materialization;
  }

  // @intent Download and extract one component package into the baseline cache
  private async downloadAndExtractPackage(packageName: string, version: string): Promise<MaterializedBaselinePackage> {
    const registryUrl = PackageSourceConfigManager.getInstance().getRegistryUrl();
    const registry = new RegistryClient({ registryUrl });
    const metadata = await registry.resolvePackage(packageName, version);
    const specificVersion = metadata.version;
    if (!specificVersion) {
      throw new Error(`Could not resolve version for ${packageName}@${version}`);
    }

    await fs.ensureDir(this.tempRoot);
    this.tempRootCreated = true;

    const packageDir = path.join(this.tempRoot, this.toCacheDirName(packageName, version));
    await fs.emptyDir(packageDir);
    const tarballPath = path.join(packageDir, 'package.tgz');

    await registry.downloadTarball(metadata.dist.tarball, tarballPath);
    await PackageExtractor.extractPackage(tarballPath, packageDir, {
      validate: false,
      cleanup: false,
    });

    return {
      dir: packageDir,
      resolvedVersion: specificVersion,
    };
  }

  // @intent Apply package reconstruction patches at most once per cached package
  private async applyInitialPatchesOnce(materialized: MaterializedBaselinePackage): Promise<void> {
    if (!materialized.initialPatchPromise) {
      materialized.initialPatchPromise = applyInitialPatchesIfPresent(materialized.dir);
    }
    await materialized.initialPatchPromise;
  }

  // @intent Derive filesystem-safe directory names for package baseline cache keys
  private toCacheDirName(packageName: string, version: string): string {
    return `${packageName}@${version}`.replace(/[^a-zA-Z0-9._-]+/g, '_');
  }
}

/**
 * Fetch a single file from a component package at a given version (registry baseline for wiring).
 * When THONNAS_EXTRACT_BASELINE_DIR is set, reads from that dir (e.g. e2e fixtures) instead of the registry.
 * Otherwise downloads the package tarball, extracts to temp, reads the file, then cleans up.
 * @intent Provide registry file-at-version for extract wiring baseline (AC-2.1)
 * @param packageName - Registry package name (e.g. @thonnas/api-nest)
 * @param version - Version from component thonnas-package.json (resolved to specific if "latest" or range)
 * @param relativeFilePath - Path relative to package root (e.g. src/app.module.ts)
 * @returns File content as string
 */
export async function fetchComponentFileAtVersion(
  packageName: string,
  version: string,
  relativeFilePath: string,
): Promise<string> {
  const cache = new ComponentBaselineCache();
  try {
    return await cache.readFile(packageName, version, relativeFilePath);
  } finally {
    await cache.cleanup();
  }
}

/**
 * Apply a git-format patch (diff(cleaned, workspace)) to baseline content to produce baseline + module wiring.
 * Uses a temp dir: write baseline to relativePath, run git apply, read result.
 * @param baselineContent - Clean component file content from registry
 * @param patchContent - Unified diff patch (from AIModuleWiringExtractor)
 * @param relativePath - Path used in patch headers (e.g. src/app.module.ts), forward slashes
 * @returns Patched file content (baseline + module wiring)
 */
// @intent Distinguish missing baseline files from registry/package failures
export function isMissingBaselineFileError(err: unknown): boolean {
  const message = String((err as { message?: string })?.message ?? err);
  return message.includes('File not found in package:') || message.includes('Baseline file not found:');
}

// @intent Fail module build early when install patches do not apply to registry baseline
export async function assertPatchAppliesToBaseline(
  baselineContent: string,
  patchContent: string,
  relativePath: string,
): Promise<void> {
  const normalizedPath = relativePath.replace(/\\/g, '/');
  const tempDir = path.join(
    os.tmpdir(),
    `thonnas-patch-check-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
  );
  await fs.ensureDir(tempDir);
  const patchFile = path.join(tempDir, 'wiring.patch');
  await fs.writeFile(patchFile, patchContent, 'utf8');

  if (!isCreatePatchContent(patchContent)) {
    const targetFile = path.join(tempDir, normalizedPath);
    await fs.ensureDir(path.dirname(targetFile));
    await fs.writeFile(targetFile, baselineContent, 'utf8');
  }

  try {
    await execAsync(`git apply --check "${patchFile}"`, { cwd: tempDir }).catch((err: any) => {
      if (err.stderr) Logger.debug(`git apply --check stderr: ${err.stderr}`);
      throw new Error(
        `Install wiring patch does not apply to registry baseline (${normalizedPath}): ${err.message ?? err}`,
      );
    });
  } finally {
    await fs.remove(tempDir).catch((err) => Logger.debug(`Cleanup patch check temp dir: ${err.message}`));
  }
}

export async function applyPatchToBaseline(
  baselineContent: string,
  patchContent: string,
  relativePath: string,
): Promise<string> {
  const normalizedPath = relativePath.replace(/\\/g, '/');
  const tempDir = path.join(
    os.tmpdir(),
    `thonnas-apply-patch-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
  );
  await fs.ensureDir(tempDir);
  const targetFile = path.join(tempDir, normalizedPath);
  await fs.ensureDir(path.dirname(targetFile));
  await fs.writeFile(targetFile, baselineContent, 'utf8');
  const patchFile = path.join(tempDir, 'wiring.patch');
  await fs.writeFile(patchFile, patchContent, 'utf8');

  try {
    const { stderr } = await execAsync(`git apply "${patchFile}"`, { cwd: tempDir }).catch((err: any) => {
      if (err.stderr) Logger.debug(`git apply stderr: ${err.stderr}`);
      throw new Error(
        `Failed to apply wiring patch to baseline (${normalizedPath}): ${err.message ?? err}. ` +
          'Baseline may differ from AI-cleaned workspace; ensure component version matches.',
      );
    });
    if (stderr) Logger.debug(`git apply: ${stderr}`);
    const result = await fs.readFile(targetFile, 'utf8');
    return result;
  } finally {
    await fs.remove(tempDir).catch((err) => Logger.debug(`Cleanup apply temp dir: ${err.message}`));
  }
}

