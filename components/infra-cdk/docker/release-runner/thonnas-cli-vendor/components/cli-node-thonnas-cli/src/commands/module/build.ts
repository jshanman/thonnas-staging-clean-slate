/**
 * Module Build Command — generate dist artifacts when run from module repo root.
 * Uses shared discovery; enforces clean git; supports initial and --prev-version build.
 */

import { enforceBuildScope } from '../../lib/scope-check';
import { CommandBase } from '../../lib/command-base';
import { Logger } from '../../lib/logger';
import { OutputFormatter } from '../../lib/output-formatter';
import { GlobalOptions } from '../../lib/types';
import {
  contentHasExactModuleReference,
  discoverModuleRelevantFiles,
  validateModuleDependencies,
  type DiscoveredModule,
  type ModuleOwnedFileEntry,
  type ModuleRelevantDiscoveryResult,
  type ModuleReferencingFileEntry,
} from '../../lib/discovery';
import { GitValidator } from '../../lib/git-validator';
import {
  ModulePackageGenerator,
  type ModuleOwnedPatchEntry,
  type WiringPatchEntry,
} from '../../lib/module-package-generator';
import {
  assertPatchAppliesToBaseline,
  ComponentBaselineCache,
  isMissingBaselineFileError,
} from '../../lib/registry-baseline';
import { PackageSourceConfigManager } from '../../lib/package-source-config';
import {
  rewriteModulePatchContentToProjectRoot,
  toProjectRootModulePatchPath,
} from '../../lib/module-patch-paths';
import { HostAiProvider } from '../../lib/ai-provider-host/host-ai-provider';
import { AIModuleWiringExtractor } from '../../lib/ai-module-wiring-extractor';
import {
  INLINE_MODULE_BUILD_BUNDLE_REL_POSIX,
  INLINE_MODULE_BUILD_RESULTS_DIR,
  getInlineModuleBuildWiringArtifactNames,
  readInlineModuleBuildWiringResult,
  isInlineAiProviderSpec,
  writeInlineModuleBuildWiringPromptArtifact,
} from './inline-extract-wiring';
import { NotAGitRepositoryError, DirtyWorkingDirectoryError, BaselineUnresolvedError } from '../../lib/errors';
import { acquire, resolveBaseline, type BaselineHandle, type BaselinePlan } from '../../lib/prev-baseline';
// Pure helpers are imported from their own file (not the barrel) so they stay real under jest.mock of the barrel
import { describeBaseline, findBaselineFlagConflict, releaseBaseline } from '../../lib/prev-baseline/command-baseline';
import { readRootModuleManifest, rootModuleManifestPath } from '../../lib/module-manifest-module-json';
import { checkPackageDocs, formatPackageDocsError } from '../../lib/package-docs-validator';
import * as fs from 'fs-extra';
import * as path from 'path';
import {
  buildFileUpdatePatch,
  createAddFilePatch,
  createDiffPatch,
  readThonnasPackageVersion,
} from '../../lib/patch-diff';

export interface ModuleBuildOptions {
  useAiExtractor?: boolean;
  aiProvider?: string;
  /** Module version for generated metadata (e.g. dist/ package name). */
  version?: string;
  /** Path to previous module repo root for update build (diff vs current). Skips tag auto-detection. */
  prevVersion?: string;
  /** Previous release as a version or any git ref (`--prev-ref`); read from git, no checkout needed. */
  prevRef?: string;
  /** Build the create-all set only; do not auto-detect a previous release (`--no-update-set`). */
  noUpdateSet?: boolean;
  /** Output directory for dist artifacts (default: dist). */
  outputDir?: string;
}

export { findBaselineFlagConflict };

/**
 * @intent Detect a --prev-version path that sits beside the build root (the old sibling-checkout habit)
 * Same parent directory but a different directory; case-insensitive on Windows.
 */
export function isSiblingOfBuildRoot(prevPath: string, buildRoot: string): boolean {
  const norm = (p: string): string => {
    const resolved = path.resolve(p).replace(/[\\/]+$/, '');
    return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
  };
  const a = norm(prevPath);
  const b = norm(buildRoot);
  return a !== b && path.dirname(a) === path.dirname(b);
}

interface ExtractedRepoDiscoveryResult {
  discovery: ModuleRelevantDiscoveryResult;
  searchedPaths: string[];
}

// @intent Orchestrate module build from module repo: clean git, shared discovery, patches + intent to dist (AC-3.x)
// @usecase ModuleBuild@1.0.0
export class ModuleBuildCommand extends CommandBase {
  private readonly moduleNameOrPath: string;
  private readonly buildOptions: ModuleBuildOptions;
  /** Previous-release baseline for this run; released in `finally`. */
  private baseline?: BaselineHandle;

  constructor(options: GlobalOptions, moduleNameOrPath: string, buildOptions: ModuleBuildOptions = {}) {
    super(options);
    this.moduleNameOrPath = moduleNameOrPath;
    this.buildOptions = buildOptions;
  }

  getCommandName(): string {
    return 'module build';
  }

  getTransactionId(): string {
    return `module-build-${this.getModuleName()}-${Date.now()}`;
  }

  private getModuleName(): string {
    return path.basename(this.moduleNameOrPath);
  }

  async execute(): Promise<void> {
    await this.runPreflightChecks({
      requiresCleanGit: false,
      requiresLock: false,
      checkNodeVersion: false,
      requiresGitRepo: false,
    });

    // @intent Reject contradictory baseline flags before any git or filesystem work (AC-5.2)
    const flagConflict = findBaselineFlagConflict(this.buildOptions);
    if (flagConflict) {
      OutputFormatter.error(flagConflict);
      process.exitCode = 1;
      return;
    }

    const moduleName = this.getModuleName();

    if (!moduleName.startsWith('tm-')) {
      const msg = `Module name must start with "tm-" prefix. Got: "${moduleName}". Example: tm-${moduleName}`;
      OutputFormatter.error(msg);
      process.exitCode = 1;
      return;
    }

    if (!this.options.quiet) {
      Logger.info(`Building module: ${moduleName}`);
    }

    let baselineCache: ComponentBaselineCache | undefined;
    // @intent Track success so the baseline is removed only after a good build
    let succeeded = false;
    this.baseline = undefined;
    let baselinePlan: BaselinePlan = { source: 'none' };
    let baselineRequest: Parameters<typeof acquire>[1] | undefined;

    try {
      // @intent Run from module repo root; use options.projectRoot when set (--repo-root / symlink compatibility). AC-3.1
      const projectRoot = this.options.projectRoot
        ? path.resolve(this.options.projectRoot)
        : path.resolve(process.cwd());

      // @intent Enforce clean git in module repo; fail with clear message if dirty (AC-3.1)
      try {
        GitValidator.ensureCleanWorkingDirectoryAt(projectRoot);
      } catch (err: any) {
        if (err instanceof NotAGitRepositoryError) {
          OutputFormatter.error(`Not a git repository: ${projectRoot}. Run "thonnas module build" from the module repo root.`);
        } else if (err instanceof DirtyWorkingDirectoryError) {
          OutputFormatter.error(`Module repo working tree is not clean. Commit or stash changes, then run build again.`);
        } else {
          OutputFormatter.error(`Git check failed: ${err.message}`);
        }
        process.exitCode = 1;
        return;
      }

      // @intent Optional: detect module repo layout for clear failure
      const componentsDir = path.join(projectRoot, 'components');
      const rootPkgPath = path.join(projectRoot, 'thonnas-package.json');
      if (!(await fs.pathExists(componentsDir)) || !(await fs.pathExists(rootPkgPath))) {
        OutputFormatter.error(
          'Current directory does not look like a module repo (missing components/ or thonnas-package.json). Run from module repo root after extract.'
        );
        process.exitCode = 1;
        return;
      }

      const rootPkg = await fs.readJson(rootPkgPath);
      if (rootPkg.version) {
        const packageDocsCheck = await checkPackageDocs(projectRoot, rootPkg.version);
        if (!packageDocsCheck.valid) {
          OutputFormatter.error(formatPackageDocsError(packageDocsCheck.missing));
          process.exitCode = 1;
          return;
        }
      }

      const rootModuleManifest = await readRootModuleManifest(projectRoot);
      if (!rootModuleManifest) {
        OutputFormatter.error(
          `Module repo is missing ${path.basename(rootModuleManifestPath(projectRoot))} at the repo root. ` +
            "Create it with the module's universal dependencies/requires_strategies (see docs); " +
            "per-host dependencies belong in each target's own nested thonnas-package.json instead.",
        );
        process.exitCode = 1;
        return;
      }

      // @intent Fail fast on an unresolvable previous release, before discovery/AI work; creates nothing
      baselineRequest = {
        kind: 'module',
        buildRoot: projectRoot,
        packageName: typeof rootPkg.name === 'string' && rootPkg.name ? rootPkg.name : moduleName,
        unscopedName: moduleName,
        currentVersion: this.buildOptions.version ?? rootPkg.version ?? '',
        prevVersionPath: this.buildOptions.prevVersion,
        prevRef: this.buildOptions.prevRef,
        noUpdateSet: this.buildOptions.noUpdateSet,
        quiet: this.options.quiet,
      };
      baselinePlan = await resolveBaseline(baselineRequest);

      // @intent Point old sibling-checkout habits at the new default without changing behavior (AC-5.3)
      if (
        baselinePlan.source === 'path' &&
        isSiblingOfBuildRoot(baselinePlan.path, projectRoot) &&
        !this.options.quiet
      ) {
        Logger.info(
          'Hint: --prev-version points at a sibling of this repo. By default the previous release is now read from git tags, so --prev-version can usually be omitted.',
        );
      }

      const rootModulePackage = await this.readRootModulePackage(projectRoot);
      baselineCache = new ComponentBaselineCache();
      let searchedExtractedModulePaths: string[] = [];

      // @intent Shared discovery with module repo root as projectRoot (AC-3.2)
      if (!this.options.quiet) Logger.info('Discovering module-relevant files...');
      let discovery = await discoverModuleRelevantFiles(projectRoot, moduleName);

      if (discovery.modules.length === 0) {
        const extractedRepoDiscovery = await this.discoverFromExtractedComponentFolders(
          projectRoot,
          moduleName,
          rootModulePackage,
          baselineCache,
        );
        if (extractedRepoDiscovery) {
          discovery = extractedRepoDiscovery.discovery;
          searchedExtractedModulePaths = extractedRepoDiscovery.searchedPaths;
        }
      }

      if (discovery.modules.length === 0) {
        const searchedDetails = searchedExtractedModulePaths.length > 0
          ? ` Searched component/module paths:\n${searchedExtractedModulePaths.map((p) => `  - ${p}`).join('\n')}`
          : '';
        OutputFormatter.error(
          `Module "${moduleName}" not found in any component under this module repo.${searchedDetails}`,
        );
        process.exitCode = 1;
        return;
      }

      await validateModuleDependencies(discovery.modules);

      if (!this.options.quiet) {
        Logger.info(`  Found ${discovery.modules.length} component(s), ${discovery.moduleOwnedFiles.length} module-owned files, ${discovery.referencingFiles.length} wiring file(s)`);
      }

      const generatorInputs = this.buildGeneratorInputs(discovery);
      // @intent Prefer the built module's package name over module-repo root thonnas-package.json
      const modulePackageName =
        discovery.modules[0]?.package?.name ??
        rootModulePackage?.name;
      // @intent Check the package scope of the module being built, before generating anything; no default scope (AC-4.1, 4.2, 4.6)
      if (!(await enforceBuildScope(modulePackageName, projectRoot, this.options.quiet))) return;
      const moduleVersion =
        this.buildOptions.version ??
        rootModulePackage?.version ??
        discovery.modules[0]?.package?.version ??
        '0.0.1';

      let updateWiringPatches: Map<string, string | WiringPatchEntry> | undefined;
      let updateModuleOwnedPatches: Map<string, ModuleOwnedPatchEntry[]> | undefined;
      let fromVersion: string | undefined;
      let inlineWiringDeferred = 0;
      let inlineWiringCompleted = 0;

      // @intent Always emit create-all patches so a published version is a fresh install
      const initial = await this.buildWiringPatchesInitial(
        discovery,
        projectRoot,
        moduleName,
        rootModulePackage,
        baselineCache,
      );
      const wiringPatches: Map<string, string | WiringPatchEntry> = initial.wiringPatches;
      inlineWiringDeferred = initial.inlineWiringDeferred;
      inlineWiringCompleted = initial.inlineWiringCompleted;

      // @intent Create the baseline snapshot only now, after every early-return validation above
      this.baseline = await acquire(baselinePlan, baselineRequest!);
      const baselinePath = this.baseline.path;
      if (baselinePath) {
        // @intent The baseline is the upgrade-half input; it must not drop the create-all half
        updateWiringPatches = await this.buildWiringPatchesUpdate(discovery, projectRoot, moduleName, baselinePath);
        updateModuleOwnedPatches = await this.buildModuleOwnedPatches(discovery, projectRoot, moduleName, baselinePath);
        fromVersion = this.baseline.version ?? (await readThonnasPackageVersion(path.resolve(baselinePath)));
      }

      const outputDir = this.buildOptions.outputDir ?? 'dist';
      const generator = new ModulePackageGenerator();
      const result = await generator.generateDistArtifacts({
        moduleName,
        modulePackageName,
        moduleVersion,
        components: generatorInputs,
        useAiExtractor: false,
        aiProvider: this.buildOptions.aiProvider,
        projectRoot,
        wiringPatches,
        updateWiringPatches,
        updateModuleOwnedPatches,
        fromVersion,
        outputDir,
        rootModulePackage,
        rootModuleManifest,
      });
      const autoDetectedBinaryFiles = result.autoDetectedBinaryFiles ?? [];
      const skippedLargeFiles = result.skippedLargeFiles ?? [];
      const skippedBinaryFiles = result.skippedBinaryFiles ?? [];

      if (this.options.json) {
        OutputFormatter.success('Module build complete', {
          module: moduleName,
          version: moduleVersion,
          packageDir: result.packageDir,
          patchCount: result.patchCount,
          updatePatchCount: result.updatePatchCount ?? 0,
          fromVersion,
          copyCount: result.copyCount ?? 0,
          auto_detected_binary_files: autoDetectedBinaryFiles,
          skipped_large_files: skippedLargeFiles,
          skipped_binary_files: skippedBinaryFiles,
          components: generatorInputs.map((g) => g.componentKey),
          prevVersion: !!baselinePath,
          baseline: describeBaseline(this.baseline, fromVersion),
          ...(inlineWiringDeferred > 0
            ? {
                inline_wiring_deferred: inlineWiringDeferred,
                inline_wiring_status: 'deferred_package_incomplete',
                inline_tasks_path: path.join(projectRoot, INLINE_MODULE_BUILD_BUNDLE_REL_POSIX, 'TASKS.md').replace(
                  /\\/g,
                  '/',
                ),
                inline_results_dir: path.join(projectRoot, INLINE_MODULE_BUILD_RESULTS_DIR).replace(/\\/g, '/'),
              }
            : {}),
          ...(inlineWiringDeferred === 0 && inlineWiringCompleted > 0
            ? {
                inline_wiring_completed: inlineWiringCompleted,
                inline_wiring_status: 'completed_from_results',
              }
            : {}),
        });
      } else if (!this.options.quiet) {
        OutputFormatter.success(`Module "${moduleName}" built successfully`);
        Logger.info(`  Output: ${result.packageDir}`);
        Logger.info(`  Patches: ${result.patchCount} initial`);
        if ((result.updatePatchCount ?? 0) > 0 || baselinePath) {
          Logger.info(`  Update patches: ${result.updatePatchCount ?? 0}` + (fromVersion ? ` (from ${fromVersion})` : ''));
        }
        Logger.info(`  Copy artifacts: ${result.copyCount ?? 0}`);
        if (skippedLargeFiles.length > 0) {
          Logger.warn(`  Skipped large files: ${skippedLargeFiles.length}`);
        }
        if (autoDetectedBinaryFiles.length > 0) {
          Logger.warn(`  Auto-detected binary copy artifacts: ${autoDetectedBinaryFiles.length}`);
        }
        if (inlineWiringDeferred > 0) {
          Logger.warn(
            `Inline AI: ${inlineWiringDeferred} wiring file(s) deferred — complete prompts under ${INLINE_MODULE_BUILD_BUNDLE_REL_POSIX}/ then re-run build or use a live --ai-provider.`,
          );
          Logger.error('');
          Logger.error(`NEXT STEPS (inline wiring): open ${INLINE_MODULE_BUILD_BUNDLE_REL_POSIX}/TASKS.md`);
        }
        Logger.info('');
        Logger.info('Next steps:');
        Logger.info('  1. thonnas module validate ' + moduleName);
        Logger.info('  2. thonnas module pack ' + moduleName);
      }

      process.exitCode = 0;
      succeeded = true;
    } catch (error: any) {
      if (error instanceof BaselineUnresolvedError) {
        // @intent Keep exit code 3 (not the generic 1) so callers can tell "no baseline" from other failures
        OutputFormatter.error(error.message);
        process.exitCode = error.exitCode;
      } else {
        OutputFormatter.error(`Module build failed: ${error.message}`);
        process.exitCode = 1;
      }
    } finally {
      if (baselineCache && !this.options.debug) {
        await baselineCache.cleanup();
      }
      await this.releaseBaseline(succeeded);
    }
  }

  // @intent Remove the baseline after success, keep it after failure (shared with component and lib build)
  private async releaseBaseline(success: boolean): Promise<void> {
    const handle = this.baseline;
    this.baseline = undefined;
    await releaseBaseline(handle, success);
  }

  // @intent Discover extracted module repos using published component metadata
  private async discoverFromExtractedComponentFolders(
    projectRoot: string,
    moduleName: string,
    rootModulePackage: any,
    baselineCache: ComponentBaselineCache,
  ): Promise<ExtractedRepoDiscoveryResult | null> {
    const componentsDir = path.join(projectRoot, 'components');
    if (!(await fs.pathExists(componentsDir))) {
      return null;
    }

    let componentEntries: fs.Dirent[];
    try {
      componentEntries = await fs.readdir(componentsDir, { withFileTypes: true });
    } catch {
      return null;
    }
    const componentKeys = componentEntries
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
      .map((entry) => entry.name)
      .sort();
    if (componentKeys.length === 0) {
      return null;
    }

    const modules: DiscoveredModule[] = [];
    const moduleOwnedFiles: ModuleOwnedFileEntry[] = [];
    const referencingFiles: ModuleReferencingFileEntry[] = [];
    const searchedPaths: string[] = [];

    for (const componentKey of componentKeys) {
      const { packageName, version: requestedVersion } = this.resolveCompatibleComponentPackage(
        rootModulePackage,
        componentKey,
      );
      const materialized = await this.materializeCompatibleComponent(
        baselineCache,
        componentKey,
        packageName,
        requestedVersion,
      );
      const materializedComponentRoot = await this.resolveMaterializedComponentRoot(
        materialized.dir,
        packageName,
        componentKey,
      );
      const componentPackagePath = path.join(materializedComponentRoot, 'thonnas-package.json');
      const componentPackage = await fs.readJson(componentPackagePath);
      const modulePath = this.normalizePackageRelativePath(componentPackage?.thonnas?.module_path);
      if (!modulePath) {
        throw new Error(
          `Resolved component "${componentKey}" (${packageName}@${requestedVersion}) is missing required ` +
            'thonnas.module_path in thonnas-package.json.',
        );
      }

      const moduleRepoComponentPath = path.join(projectRoot, 'components', componentKey);
      const moduleRepoModulePath = path.join(moduleRepoComponentPath, modulePath, moduleName);
      const modulePackagePath = path.join(moduleRepoModulePath, 'thonnas-package.json');
      searchedPaths.push(moduleRepoModulePath.replace(/\\/g, '/'));

      if (!(await fs.pathExists(moduleRepoModulePath)) || !(await fs.pathExists(modulePackagePath))) {
        continue;
      }

      const modulePackage = await fs.readJson(modulePackagePath);
      if (modulePackage?.thonnas?.package_type && modulePackage.thonnas.package_type !== 'module') {
        continue;
      }

      const discoveredModule: DiscoveredModule = {
        name: modulePackage.name ?? `@thonnas/${moduleName}`,
        version: modulePackage.version ?? rootModulePackage?.version ?? '0.0.1',
        path: moduleRepoModulePath,
        packagePath: modulePackagePath,
        package: modulePackage,
        parentComponent: componentPackage.name ?? packageName,
        parentComponentPath: moduleRepoComponentPath,
        parentComponentType: componentPackage.thonnas?.component_type ?? 'custom',
      };
      (discoveredModule as any).parentComponentPackage = componentPackage;
      modules.push(discoveredModule);
      moduleOwnedFiles.push(...await this.collectModuleOwnedFiles(moduleRepoModulePath, moduleRepoComponentPath, discoveredModule));
      referencingFiles.push(
        ...await this.collectComponentReferencingFiles(
          moduleRepoComponentPath,
          moduleRepoModulePath,
          componentKey,
          moduleName,
        ),
      );
    }

    return {
      discovery: {
        modules,
        moduleOwnedFiles,
        referencingFiles: this.dedupeReferencingFiles(referencingFiles),
      },
      searchedPaths,
    };
  }

  // @intent Resolve component packages with source-aware errors for build discovery
  private async materializeCompatibleComponent(
    baselineCache: ComponentBaselineCache,
    componentKey: string,
    packageName: string,
    version: string,
  ): Promise<{ dir: string; resolvedVersion: string }> {
    try {
      return await baselineCache.materializePackage(packageName, version, { applyInitialPatches: true });
    } catch (err: any) {
      throw new Error(
        `Failed to resolve/download compatible component "${componentKey}" (${packageName}@${version}) ` +
          `from ${this.describePackageSource()}: ${err?.message ?? err}`,
      );
    }
  }

  // @intent Find the component root inside either flat or components/<key> package layouts
  private async resolveMaterializedComponentRoot(
    packageDir: string,
    packageName: string,
    componentKey: string,
  ): Promise<string> {
    const packageSlug = packageName.replace(/^@thonnas\//, '');
    const candidates = [
      packageDir,
      path.join(packageDir, 'components', packageSlug),
      path.join(packageDir, 'components', componentKey),
    ];
    for (const candidate of candidates) {
      if (await fs.pathExists(path.join(candidate, 'thonnas-package.json'))) {
        return candidate;
      }
    }
    throw new Error(
      `Resolved component "${componentKey}" package is missing component-root thonnas-package.json. ` +
        `Checked: ${candidates.map((candidate) => candidate.replace(/\\/g, '/')).join(', ')}`,
    );
  }

  // @intent Resolve component package names/versions from root deps, defaulting to latest
  private resolveCompatibleComponentPackage(
    rootModulePackage: any,
    componentKey: string,
  ): { packageName: string; version: string } {
    const dependencyBlocks = [
      rootModulePackage?.optionalDependencies,
      rootModulePackage?.dependencies,
      rootModulePackage?.devDependencies,
      rootModulePackage?.peerDependencies,
    ];
    for (const dependencies of dependencyBlocks) {
      if (!dependencies || typeof dependencies !== 'object') continue;
      for (const [dependencyName, version] of Object.entries(dependencies)) {
        if (this.packageNameToComponentKey(dependencyName) === componentKey) {
          return { packageName: dependencyName, version: String(version) };
        }
      }
    }
    return { packageName: `@thonnas/${componentKey}`, version: 'latest' };
  }

  // @intent Match scoped component package names to extracted component folder keys
  private packageNameToComponentKey(packageName: string): string {
    return packageName.replace(/^@[^/]+\//, '').replace(/^\/+|\/+$/g, '');
  }

  // @intent Read module-owned file entries from the extracted module repo
  private async collectModuleOwnedFiles(
    modulePath: string,
    componentPath: string,
    mod: DiscoveredModule,
  ): Promise<ModuleOwnedFileEntry[]> {
    const files = await this.walkBuildFiles(modulePath);
    return files.map((filePath) => ({
      path: filePath,
      componentName: path.basename(componentPath),
      relativePath: path.relative(componentPath, filePath),
      module: mod,
    }));
  }

  // @intent Find module-referencing wiring files in the extracted module repo component copy
  private async collectComponentReferencingFiles(
    componentPath: string,
    modulePath: string,
    componentKey: string,
    moduleName: string,
  ): Promise<ModuleReferencingFileEntry[]> {
    if (!(await fs.pathExists(componentPath))) {
      return [];
    }

    const files = await this.walkBuildFiles(componentPath);
    const moduleRoot = path.resolve(modulePath);
    const refs: ModuleReferencingFileEntry[] = [];
    for (const filePath of files) {
      const resolved = path.resolve(filePath);
      if (resolved === moduleRoot || resolved.startsWith(moduleRoot + path.sep)) {
        continue;
      }
      if (this.shouldSkipReferenceFile(filePath)) {
        continue;
      }
      try {
        const content = await fs.readFile(filePath, 'utf8');
        if (contentHasExactModuleReference(content, moduleName)) {
          refs.push({
            path: filePath,
            componentName: componentKey,
            relativePath: path.relative(componentPath, filePath),
          });
        }
      } catch {
        // Skip unreadable files; build can still produce module-owned patches.
      }
    }
    return refs;
  }

  // @intent Walk build inputs while ignoring generated and dependency folders
  private async walkBuildFiles(dir: string): Promise<string[]> {
    if (!(await fs.pathExists(dir))) {
      return [];
    }

    const entries = await fs.readdir(dir, { withFileTypes: true });
    const files: string[] = [];
    for (const entry of entries) {
      if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === 'dist' || entry.name === '.thonnas') {
        continue;
      }
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        files.push(...await this.walkBuildFiles(fullPath));
      } else if (entry.isFile()) {
        files.push(fullPath);
      }
    }
    return files;
  }

  // @intent Avoid binary assets during extracted module repo reference scans
  private shouldSkipReferenceFile(filePath: string): boolean {
    return new Set([
      '.png', '.jpg', '.jpeg', '.gif', '.ico', '.webp', '.svg', '.avif',
      '.pdf', '.woff', '.woff2', '.ttf', '.eot', '.otf',
      '.zip', '.tar', '.gz', '.tgz', '.bz2', '.xz', '.7z', '.rar',
      '.mp3', '.mp4', '.webm', '.ogg', '.wav', '.m4a', '.mov', '.avi',
      '.exe', '.dll', '.so', '.dylib', '.bin',
    ]).has(path.extname(filePath).toLowerCase());
  }

  // @intent Keep one referencing entry per component-relative file
  private dedupeReferencingFiles(refs: ModuleReferencingFileEntry[]): ModuleReferencingFileEntry[] {
    const seen = new Set<string>();
    const out: ModuleReferencingFileEntry[] = [];
    for (const ref of refs) {
      const key = `${ref.componentName}:${ref.relativePath.replace(/\\/g, '/')}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(ref);
    }
    return out;
  }

  // @intent Normalize package metadata paths before joining module repo paths
  private normalizePackageRelativePath(value: string | undefined): string {
    if (!value) {
      return '';
    }
    const normalized = path.posix.normalize(value.replace(/\\/g, '/'));
    return normalized === '.' ? '' : normalized.replace(/^\/+|\/+$/g, '');
  }

  // @intent Name the active component package source in operator-facing errors
  private describePackageSource(): string {
    const configManager = PackageSourceConfigManager.getInstance();
    const config = configManager.getConfig();
    if (config.source === 'remote') {
      return `registry ${configManager.getRegistryUrl()}`;
    }
    return `local package source ${config.localRegistryPath ?? '.thonnas/packages/mocks/@thonnas'}`;
  }

  private buildGeneratorInputs(discovery: ModuleRelevantDiscoveryResult): Array<{
    componentKey: string;
    componentPath: string;
    modulePath: string;
    wiringFilePath?: string;
    thonnasPackage: any;
  }> {
    const wiringByComponent = new Map<string, ModuleReferencingFileEntry>();
    for (const ref of discovery.referencingFiles) {
      if (!wiringByComponent.has(ref.componentName)) {
        wiringByComponent.set(ref.componentName, ref);
      }
    }

    return discovery.modules.map((mod) => {
      const componentKey = path.basename(mod.parentComponentPath);
      const wiring = wiringByComponent.get(componentKey);
      return {
        componentKey,
        componentPath: mod.parentComponentPath,
        modulePath: mod.path,
        wiringFilePath: wiring?.path,
        thonnasPackage: (mod as any).parentComponentPackage ?? mod.package,
      };
    });
  }

  private async readRootModulePackage(projectRoot: string): Promise<{ name?: string; version?: string } | undefined> {
    try {
      return await fs.readJson(path.join(projectRoot, 'thonnas-package.json'));
    } catch {
      return undefined;
    }
  }

  private async buildWiringPatchesInitial(
    discovery: ModuleRelevantDiscoveryResult,
    projectRoot: string,
    moduleName: string,
    rootModulePackage: { name?: string; version?: string } | undefined,
    baselineCache: ComponentBaselineCache,
  ): Promise<{
    wiringPatches: Map<string, WiringPatchEntry>;
    inlineWiringDeferred: number;
    inlineWiringCompleted: number;
  }> {
    const wiringPatches = new Map<string, WiringPatchEntry>();
    if (discovery.referencingFiles.length === 0) {
      return { wiringPatches, inlineWiringDeferred: 0, inlineWiringCompleted: 0 };
    }

    let inlineWiringCompleted = 0;
    const refsMissingInlineResults: Array<{ ref: ModuleReferencingFileEntry; promptIndex: number }> = [];
    for (let i = 0; i < discovery.referencingFiles.length; i++) {
      const ref = discovery.referencingFiles[i];
      const promptIndex = i + 1;

      const registryPatch = await this.tryBuildWiringPatchFromRegistryBaseline(
        ref,
        rootModulePackage,
        baselineCache,
      );
      if (registryPatch) {
        wiringPatches.set(this.wiringPatchKey(ref), registryPatch);
        inlineWiringCompleted += 1;
        if (!this.options.quiet) {
          Logger.info(`  Wiring patch from registry baseline: ${ref.componentName}/${ref.relativePath}`);
        }
        continue;
      }

      const inlinePatch = await this.readInlineWiringResultIfPresent(projectRoot, ref, promptIndex);
      if (!inlinePatch) {
        refsMissingInlineResults.push({ ref, promptIndex });
        continue;
      }
      const installPatch = await this.validateInlineWiringPatchAgainstBaseline(
        ref,
        inlinePatch,
        rootModulePackage,
        baselineCache,
      );
      wiringPatches.set(this.wiringPatchKey(ref), installPatch);
      inlineWiringCompleted += 1;
    }

    if (refsMissingInlineResults.length === 0) {
      return { wiringPatches, inlineWiringDeferred: 0, inlineWiringCompleted };
    }

    const providerString = this.buildOptions.aiProvider || this.options.aiProvider || '';

    if (isInlineAiProviderSpec(providerString)) {
      const languageMap: Record<string, string> = {
        '.ts': 'typescript',
        '.js': 'javascript',
        '.go': 'go',
        '.py': 'python',
      };
      let inlineWiringDeferred = 0;
      for (const { ref, promptIndex } of refsMissingInlineResults) {
        try {
          const fileContent = await fs.readFile(ref.path, 'utf8');
          const ext = path.extname(ref.path).toLowerCase();
          const language = languageMap[ext] || 'typescript';
          const baseline = await this.fetchRegistryBaselineForWiring(ref, rootModulePackage, baselineCache);
          await writeInlineModuleBuildWiringPromptArtifact({
            projectRoot,
            moduleName,
            ref,
            fileContent,
            language,
            promptIndex,
            baselineContent: baseline.content,
            baselineMissing: baseline.missing,
            pkgName: baseline.packageName,
            pkgVersion: baseline.version,
          });
          inlineWiringDeferred += 1;
          if (!this.options.quiet && !OutputFormatter.isJsonMode()) {
            Logger.info(
              `Inline AI provider: deferred wiring for ${ref.componentName}/${ref.relativePath} (prompt #${promptIndex}; see ${INLINE_MODULE_BUILD_BUNDLE_REL_POSIX}/TASKS.md).`,
            );
          }
        } catch (err: any) {
          Logger.warn(`  Failed inline wiring prompt for ${ref.componentName}: ${err.message}`);
        }
      }
      return { wiringPatches, inlineWiringDeferred, inlineWiringCompleted };
    }

    const useAi = this.buildOptions.useAiExtractor ?? true;
    if (!useAi) return { wiringPatches, inlineWiringDeferred: 0, inlineWiringCompleted };

    // @intent Resolve the project's host AI provider (P10b); skip wiring when none configured
    const providerInstance = await HostAiProvider.create(projectRoot, 'wiring_extraction');
    if (!providerInstance) {
      if (!this.options.quiet) {
        Logger.warn(
          'No AI provider configured — skipping wiring patches (run `thonnas init --ai-provider-lib <key>` or use --ai-provider inline)',
        );
      }
      return { wiringPatches, inlineWiringDeferred: 0, inlineWiringCompleted };
    }
    const finalSpec = providerInstance.name;

    const extractor = new AIModuleWiringExtractor(providerInstance);
    const languageMap: Record<string, string> = {
      '.ts': 'typescript', '.js': 'javascript', '.go': 'go', '.py': 'python',
    };

    for (const { ref } of refsMissingInlineResults) {
      try {
        const registryPatch = await this.tryBuildWiringPatchFromRegistryBaseline(
          ref,
          rootModulePackage,
          baselineCache,
        );
        if (registryPatch) {
          wiringPatches.set(this.wiringPatchKey(ref), registryPatch);
          if (!this.options.quiet) {
            Logger.info(`  Wiring patch from registry baseline: ${ref.componentName}/${ref.relativePath}`);
          }
          continue;
        }

        const ext = path.extname(ref.path).toLowerCase();
        const language = languageMap[ext] || 'typescript';
        const mod = discovery.modules.find((m) => path.basename(m.parentComponentPath) === ref.componentName);
        const componentPath = mod?.parentComponentPath ?? path.join(path.dirname(ref.path), '..');
        const result = await extractor.extractModuleWiringPatch({
          moduleName,
          wiringFilePath: ref.path,
          language,
          componentPath,
          aiProvider: finalSpec,
        });
        if (result?.patchContent) {
          const installPatch = await this.validateInlineWiringPatchAgainstBaseline(
            ref,
            result.patchContent,
            rootModulePackage,
            baselineCache,
          );
          wiringPatches.set(this.wiringPatchKey(ref), installPatch);
          if (!this.options.quiet) Logger.info(`  Wiring patch for ${ref.componentName}/${ref.relativePath}`);
        }
      } catch (err: any) {
        Logger.warn(`  Failed wiring patch for ${ref.componentName}: ${err.message}`);
      }
    }

    return { wiringPatches, inlineWiringDeferred: 0, inlineWiringCompleted };
  }

  // @intent Derive install-time wiring patches from registry baseline → module repo target file
  private async tryBuildWiringPatchFromRegistryBaseline(
    ref: ModuleReferencingFileEntry,
    rootModulePackage: { name?: string; version?: string } | undefined,
    baselineCache: ComponentBaselineCache,
  ): Promise<WiringPatchEntry | null> {
    try {
      const baseline = await this.fetchRegistryBaselineForWiring(ref, rootModulePackage, baselineCache);
      if (baseline.unavailable) {
        return null;
      }

      const targetContent = await fs.readFile(ref.path, 'utf8');
      const projectRelativePath = toProjectRootModulePatchPath(ref.componentName, ref.relativePath);

      let patchContent: string;
      if (baseline.missing) {
        patchContent = createAddFilePatch(projectRelativePath, targetContent);
      } else if (baseline.content === targetContent) {
        return null;
      } else {
        patchContent = await createDiffPatch(baseline.content, targetContent, projectRelativePath);
      }

      const installPatch = this.buildInstallWiringPatchEntry(ref, patchContent);
      await assertPatchAppliesToBaseline(
        baseline.missing ? '' : baseline.content,
        installPatch.patchContent,
        installPatch.targetPath,
      );
      return installPatch;
    } catch (err: any) {
      Logger.debug(
        `Registry baseline wiring patch skipped for ${ref.componentName}/${ref.relativePath}: ${err?.message ?? err}`,
      );
      return null;
    }
  }

  // @intent Read pinned component package file used as install patch preimage
  private async fetchRegistryBaselineForWiring(
    ref: ModuleReferencingFileEntry,
    rootModulePackage: { name?: string; version?: string } | undefined,
    baselineCache: ComponentBaselineCache,
  ): Promise<{
    content: string;
    missing: boolean;
    unavailable: boolean;
    packageName: string;
    version: string;
  }> {
    const { packageName, version } = this.resolveCompatibleComponentPackage(
      rootModulePackage,
      ref.componentName,
    );
    const relativePath = ref.relativePath.replace(/\\/g, '/');
    try {
      return {
        content: await baselineCache.readFile(packageName, version, relativePath),
        missing: false,
        unavailable: false,
        packageName,
        version,
      };
    } catch (err: any) {
      if (isMissingBaselineFileError(err)) {
        return { content: '', missing: true, unavailable: false, packageName, version };
      }
      Logger.debug(
        `Registry baseline unavailable for ${packageName}@${version}:${relativePath}: ${err?.message ?? err}`,
      );
      return { content: '', missing: false, unavailable: true, packageName, version };
    }
  }

  // @intent Reject inline/AI wiring patches that do not apply to the registry baseline
  private async validateInlineWiringPatchAgainstBaseline(
    ref: ModuleReferencingFileEntry,
    patchContent: string,
    rootModulePackage: { name?: string; version?: string } | undefined,
    baselineCache: ComponentBaselineCache,
  ): Promise<WiringPatchEntry> {
    const installPatch = this.buildInstallWiringPatchEntry(ref, patchContent);
    const baseline = await this.fetchRegistryBaselineForWiring(ref, rootModulePackage, baselineCache);
    if (!baseline.unavailable && !baseline.missing) {
      await assertPatchAppliesToBaseline(
        baseline.content,
        installPatch.patchContent,
        installPatch.targetPath,
      );
    }
    return installPatch;
  }

  // @intent Read completed inline module-removal patch results without touching source files
  private async readInlineWiringResultIfPresent(
    projectRoot: string,
    ref: ModuleReferencingFileEntry,
    promptIndex: number,
  ): Promise<string | null> {
    return readInlineModuleBuildWiringResult(projectRoot, ref, promptIndex);
  }

  // @intent Wrap precomputed install-time wiring patches with explicit target paths
  private buildInstallWiringPatchEntry(
    ref: ModuleReferencingFileEntry,
    patchContent: string,
  ): WiringPatchEntry {
    const normalizedTarget = toProjectRootModulePatchPath(ref.componentName, ref.relativePath);
    return {
      targetPath: normalizedTarget,
      patchContent: rewriteModulePatchContentToProjectRoot(ref.componentName, patchContent),
    };
  }

  // @intent Key precomputed wiring patches by component and component-relative path
  private wiringPatchKey(ref: ModuleReferencingFileEntry): string {
    return `${ref.componentName}:${ref.relativePath.replace(/\\/g, '/')}`;
  }

  /** @intent Build update-set module-owned patches: diff/add/delete vs --prev-version. */
  private async buildModuleOwnedPatches(
    discovery: ModuleRelevantDiscoveryResult,
    projectRoot: string,
    moduleName: string,
    baselinePath: string
  ): Promise<Map<string, ModuleOwnedPatchEntry[]>> {
    const prevPath = path.resolve(baselinePath);
    const byComponent = new Map<string, ModuleOwnedPatchEntry[]>();
    const currentRels = new Set<string>();

    for (const entry of discovery.moduleOwnedFiles) {
      const componentKey = path.basename(entry.module.parentComponentPath);
      const relFromRoot = path.relative(projectRoot, entry.path);
      const normalizedTarget = relFromRoot.replace(/\\/g, '/');
      currentRels.add(normalizedTarget);
      const prevFilePath = path.join(prevPath, relFromRoot);

      try {
        const currentContent = await fs.readFile(entry.path, 'utf8');
        const previousContent = (await fs.pathExists(prevFilePath))
          ? await fs.readFile(prevFilePath, 'utf8')
          : null;
        const update = await buildFileUpdatePatch({
          targetPath: normalizedTarget,
          currentContent,
          previousContent,
        });
        if (!update) continue;
        const list = byComponent.get(componentKey) ?? [];
        list.push({ targetPath: normalizedTarget, patchContent: update.patchContent, operation: update.operation });
        byComponent.set(componentKey, list);
      } catch (e: any) {
        Logger.warn(`Skipping module-owned file ${entry.path}: ${e.message}`);
      }
    }

    let prevDiscovery: ModuleRelevantDiscoveryResult | undefined;
    try {
      prevDiscovery = await discoverModuleRelevantFiles(prevPath, moduleName);
    } catch {
      prevDiscovery = undefined;
    }
    if (prevDiscovery) {
      for (const entry of prevDiscovery.moduleOwnedFiles) {
        const relFromPrev = path.relative(prevPath, entry.path).replace(/\\/g, '/');
        if (relFromPrev.startsWith('..') || path.isAbsolute(relFromPrev)) continue;
        if (currentRels.has(relFromPrev)) continue;
        const componentKey = path.basename(entry.module.parentComponentPath);
        try {
          const previousContent = await fs.readFile(entry.path, 'utf8');
          const update = await buildFileUpdatePatch({
            targetPath: relFromPrev,
            currentContent: null,
            previousContent,
          });
          if (!update) continue;
          const list = byComponent.get(componentKey) ?? [];
          list.push({ targetPath: relFromPrev, patchContent: update.patchContent, operation: 'delete' });
          byComponent.set(componentKey, list);
        } catch {
          // ignore unreadable prev files
        }
      }
    }

    return byComponent;
  }

  // @intent Build update-set wiring patches keyed by component:relativePath
  private async buildWiringPatchesUpdate(
    discovery: ModuleRelevantDiscoveryResult,
    projectRoot: string,
    moduleName: string,
    baselinePath: string
  ): Promise<Map<string, WiringPatchEntry>> {
    const prevPath = path.resolve(baselinePath);
    if (!(await fs.pathExists(prevPath))) {
      throw new Error(`Previous version path does not exist: ${prevPath}`);
    }

    let prevDiscovery: ModuleRelevantDiscoveryResult;
    try {
      prevDiscovery = await discoverModuleRelevantFiles(prevPath, moduleName);
    } catch (e: any) {
      throw new Error(`Failed to discover files in previous version path: ${e.message}`);
    }

    const wiringPatches = new Map<string, WiringPatchEntry>();
    const currentRels = new Set<string>();

    for (const ref of discovery.referencingFiles) {
      const relPath = path.relative(projectRoot, ref.path).replace(/\\/g, '/');
      currentRels.add(relPath);
      const prevFilePath = path.join(prevPath, relPath);
      try {
        const currentContent = await fs.readFile(ref.path, 'utf8');
        const previousContent = (await fs.pathExists(prevFilePath))
          ? await fs.readFile(prevFilePath, 'utf8')
          : null;
        const update = await buildFileUpdatePatch({
          targetPath: relPath,
          currentContent,
          previousContent,
        });
        if (!update) continue;
        wiringPatches.set(this.wiringPatchKey(ref), this.buildInstallWiringPatchEntry(ref, update.patchContent));
      } catch (e: any) {
        Logger.warn(`Skipping wiring file ${ref.path}: ${e.message}`);
      }
    }

    for (const prevRef of prevDiscovery.referencingFiles) {
      const relPath = path.relative(prevPath, prevRef.path).replace(/\\/g, '/');
      if (relPath.startsWith('..') || path.isAbsolute(relPath)) continue;
      if (currentRels.has(relPath)) continue;
      try {
        const previousContent = await fs.readFile(prevRef.path, 'utf8');
        const update = await buildFileUpdatePatch({
          targetPath: relPath,
          currentContent: null,
          previousContent,
        });
        if (!update) continue;
        wiringPatches.set(this.wiringPatchKey(prevRef), this.buildInstallWiringPatchEntry(prevRef, update.patchContent));
      } catch {
        // ignore unreadable prev wiring
      }
    }

    return wiringPatches;
  }
}

