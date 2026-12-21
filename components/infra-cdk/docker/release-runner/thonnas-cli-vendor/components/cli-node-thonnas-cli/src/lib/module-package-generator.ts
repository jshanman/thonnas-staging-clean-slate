import * as fs from 'fs-extra';
import * as path from 'path';
import * as crypto from 'crypto';
import * as tar from 'tar';
import { Logger } from './logger';
import { walkFilesForPatchGeneration, classifyPatchSourceBuffer } from './patch-source-files';
import { DiscoveredModule } from './discovery';
import { AIModuleWiringExtractor } from './ai-module-wiring-extractor';
import { HostAiProvider } from './ai-provider-host/host-ai-provider';
import { findThonnasProjectRoot } from './thonnas-project-root';
import { requireScopedPackageName, getPackageDistParts } from './package-naming';
import { Journey, parseJourneysFile } from './journeys/journey-schema';
import { JourneyUnit, resolveE2ESpecPath } from './journeys/journey-validator';
import {
  isCreatePatchContent,
  rewriteModulePatchContentToProjectRoot,
  rewritePatchContentToTargetPath,
  toProjectRootModulePatchPath,
} from './module-patch-paths';
import { exec } from 'child_process';
import { promisify } from 'util';
import {
  CopyArtifactManifestEntry,
  SkippedPackageFile,
  isCommonLockFile,
  readPackageFileRules,
  warnSkippedLargeFile,
  writeCopyArtifact,
} from './package-artifacts';
import { assertUnixScriptUsesLf, normalizeTextToLf } from './text-eol';
import { RootModuleManifest } from './module-manifest-module-json';

const execAsync = promisify(exec);

/**
 * Input for module package generation — decoupled from discovery and old create command.
 * Maps from DiscoveredModule or ComponentModuleInfo.
 */
export interface ModuleGeneratorInput {
  componentKey: string;
  componentPath: string;
  modulePath: string;
  wiringFilePath?: string;
  thonnasPackage: any;
}

/** @intent Same shape as ModuleGeneratorInput; kept for callers that pass legacy module-create style input. */
export type ComponentModuleInfo = ModuleGeneratorInput;

/** @intent Pre-computed module-owned patch (update set: diff for existing, add for new, delete for removed). */
export interface ModuleOwnedPatchEntry {
  targetPath: string;
  patchContent: string;
  operation: 'add' | 'diff' | 'delete';
}

/** @intent Pre-computed install-time wiring patch with explicit component-relative target path. */
export interface WiringPatchEntry {
  targetPath: string;
  patchContent: string;
}

type PatchSetKind = 'initial' | 'update';

interface ModuleArtifactManifest {
  version: string;
  from_version?: string;
  patches: any[];
  update_patches?: any[];
  copy_files: CopyArtifactManifestEntry[];
  update_copy_files?: CopyArtifactManifestEntry[];
  auto_detected_binary_files?: string[];
  skipped_large_files?: SkippedPackageFile[];
  skipped_binary_files?: SkippedPackageFile[];
}

interface ModuleArtifactSummary {
  autoDetectedBinaryFiles: string[];
  skippedLargeFiles: SkippedPackageFile[];
  skippedBinaryFiles: SkippedPackageFile[];
}

/**
 * Generates Thonnas module packages from installed modules
 * 
 * Key differences from component packages:
 * - Modules span multiple components
 * - Requires AI-assisted wiring patch extraction
 * - Per-component patches and intent files
 * - Overall module intent file
 * - Complex dependency management (one-of patterns)
 */
export class ModulePackageGenerator {
  private aiExtractor?: AIModuleWiringExtractor;

  // @intent Convert DiscoveredModule to ModuleGeneratorInput, reading component's wiring_file
  static async fromDiscoveredModule(module: DiscoveredModule): Promise<ModuleGeneratorInput> {
    const componentKey = path.basename(module.parentComponentPath);
    let wiringFilePath: string | undefined;

    try {
      const componentPkgPath = path.join(module.parentComponentPath, 'thonnas-package.json');
      const componentPkg = await fs.readJson(componentPkgPath);
      if (componentPkg?.thonnas?.wiring_file) {
        wiringFilePath = path.join(module.parentComponentPath, componentPkg.thonnas.wiring_file);
      }
    } catch {
      // Component package read failed — wiringFilePath stays undefined
    }

    return {
      componentKey,
      componentPath: module.parentComponentPath,
      modulePath: module.path,
      wiringFilePath,
      thonnasPackage: module.package,
    };
  }

  /**
   * Generate a module package from installed module code
   */
  async generatePackage(options: {
    moduleName: string;
    modulePackageName?: string;
    moduleVersion: string;
    components: (ComponentModuleInfo | ModuleGeneratorInput)[];
    outputDir: string;
    useAiExtractor: boolean;
    aiProvider?: string;
    /** Thonnas project root for loading installed ai-llm-* components */
    projectRoot?: string;
    isNewPackage: boolean;
    wiringPatches?: Map<string, string | WiringPatchEntry>;
    /** @deprecated Unused for initial; update patches go in updateModuleOwnedPatches. */
    moduleOwnedPatches?: Map<string, ModuleOwnedPatchEntry[]>;
    /** Increment vs --prev-version: diffs/adds/deletes written to patches/update/. */
    updateModuleOwnedPatches?: Map<string, ModuleOwnedPatchEntry[]>;
    /** Increment wiring diffs vs --prev-version, written to patches/update/. */
    updateWiringPatches?: Map<string, string | WiringPatchEntry>;
    /** Previous published version this update set was built against. */
    fromVersion?: string;
    /** Module repo root thonnas-package.json — preserves dependencies vs optionalDependencies semantics. */
    rootModulePackage?: Record<string, unknown>;
    /** Module repo root thonnas-package.module.json — sole source of shipped universal dependencies/requires_strategies. */
    rootModuleManifest?: RootModuleManifest;
  }): Promise<string> {
    const { moduleName, moduleVersion, components, outputDir, useAiExtractor, aiProvider, isNewPackage } = options;
    const modulePackageName = requireScopedPackageName(options.modulePackageName, `module "${moduleName}"`);
    const projectRoot = options.projectRoot ?? findThonnasProjectRoot(process.cwd());

    // @intent Initialize AI extractor via the host runtime when requested (P10b)
    if (useAiExtractor) {
      try {
        const providerInstance = await HostAiProvider.create(projectRoot, 'wiring_extraction');
        if (!providerInstance) {
          Logger.warn('useAiExtractor requested but no AI provider is configured; using fallback extraction');
          this.aiExtractor = undefined;
        } else {
          this.aiExtractor = new AIModuleWiringExtractor(providerInstance);
          Logger.success(`✓ AI extractor initialized with ${providerInstance.name}`);
        }
      } catch (error: any) {
        Logger.warn(`Failed to initialize AI extractor: ${error.message}`);
        Logger.warn('Will use fallback extraction if needed');
        this.aiExtractor = undefined;
      }
    }

    // @intent Create package directory structure
    const { scopeDir, packageDirName } = getPackageDistParts({ name: modulePackageName, version: moduleVersion });
    const packageDir = path.join(outputDir, scopeDir, packageDirName);

    Logger.info(`Creating package directory: ${packageDir}`);
    // @intent Recreate package directory so repeated builds cannot retain stale patches.
    await fs.remove(packageDir);
    await fs.ensureDir(packageDir);

    // @intent Create patches directory
    const patchesDir = path.join(packageDir, 'patches');
    const filesDir = path.join(packageDir, 'files');
    await fs.ensureDir(patchesDir);
    await fs.ensureDir(filesDir);

    const initialPatchesDir = path.join(patchesDir, 'initial');
    await fs.ensureDir(initialPatchesDir);

    const updateModuleOwnedPatches = options.updateModuleOwnedPatches ?? options.moduleOwnedPatches;
    const emitUpdateSet = Boolean(
      options.fromVersion ||
      options.updateWiringPatches ||
      updateModuleOwnedPatches,
    );
    const updatePatchesDir = path.join(patchesDir, 'update');
    if (emitUpdateSet) {
      await fs.ensureDir(updatePatchesDir);
    }

    // @intent Generate patches for each component
    const manifest: ModuleArtifactManifest = {
      version: '1.0.0',
      from_version: options.fromVersion,
      patches: [],
      copy_files: [],
      ...(emitUpdateSet ? { update_patches: [] as any[], update_copy_files: [] as CopyArtifactManifestEntry[] } : {}),
    };
    const artifactSummary: ModuleArtifactSummary = {
      autoDetectedBinaryFiles: [],
      skippedLargeFiles: [],
      skippedBinaryFiles: [],
    };

    for (const component of components) {
      Logger.info(`Processing component: ${component.componentKey}`);

      // @intent Always emit create-all patches under patches/initial/ so a published version is a fresh install
      await this.generateModuleFilePatches(component, moduleName, initialPatchesDir, filesDir, manifest, artifactSummary);

      // Look up pre-supplied wiring patches for this component (initial / registry-baseline / AI)
      const preSuppliedPatches = this.getPreSuppliedWiringPatches(component, options.wiringPatches);
      if (preSuppliedPatches.length > 0) {
        await this.writeWiringPatches(component, preSuppliedPatches, initialPatchesDir, manifest, 'initial');
      } else {
        await this.generateWiringPatch(component, moduleName, initialPatchesDir, manifest, aiProvider);
      }

      if (emitUpdateSet) {
        const updateOwned = updateModuleOwnedPatches?.get(component.componentKey);
        if (updateOwned && updateOwned.length > 0) {
          await this.writeModuleOwnedPatches(component, updateOwned, updatePatchesDir, manifest, 'update');
        }
        const updateWiring = this.getPreSuppliedWiringPatches(component, options.updateWiringPatches);
        if (updateWiring.length > 0) {
          await this.writeWiringPatches(component, updateWiring, updatePatchesDir, manifest, 'update');
        }
      }

      await this.generateComponentIntentFile(component, moduleName, initialPatchesDir);
    }

    await this.generateRootConfiguredArtifacts(projectRoot, initialPatchesDir, filesDir, manifest, artifactSummary);

    // @intent Carry the module's own journey declarations into the package, if any
    await this.emitJourneysPatch(projectRoot, initialPatchesDir, manifest);

    // @intent Carry the module's own packaged e2e spec(s) into the package, if any (Phase 6)
    await this.emitE2ESpecPatches(projectRoot, initialPatchesDir, manifest);

    // @intent Create overall module intent file
    await this.generateModuleIntentFile(
      moduleName,
      moduleVersion,
      components,
      patchesDir
    );

    // @intent Write manifest file
    manifest.auto_detected_binary_files = artifactSummary.autoDetectedBinaryFiles;
    manifest.skipped_large_files = artifactSummary.skippedLargeFiles;
    manifest.skipped_binary_files = artifactSummary.skippedBinaryFiles;
    const manifestPath = path.join(patchesDir, 'manifest.json');
    await fs.writeJson(manifestPath, manifest, { spaces: 2 });
    Logger.success(`Manifest created: ${manifestPath}`);

    // @intent Create thonnas-package.json (shipped deps/strategies come only from rootModuleManifest)
    await this.createThonnasPackageJson(
      packageDir,
      moduleName,
      modulePackageName,
      moduleVersion,
      components,
      options.rootModuleManifest,
    );

    // @intent Create package.json (npm-compatible)
    await this.createPackageJson(
      packageDir,
      moduleName,
      modulePackageName,
      moduleVersion,
      components,
      options.rootModuleManifest,
    );

    // @intent Write the install-time-only per-host manifest index (never a patch, never installed).
    await this.writeComponentManifestsIndex(packageDir, components);

    // @intent Create README
    await this.createReadme(
      packageDir,
      moduleName,
      modulePackageName,
      moduleVersion,
      components
    );

    Logger.success(`Module package generated: ${packageDir}`);
    return packageDir;
  }

  // @intent Thin wrapper for build command — generates artifacts to dist/ (or outputDir) without tarball
  async generateDistArtifacts(options: {
    moduleName: string;
    modulePackageName?: string;
    moduleVersion: string;
    components: (ComponentModuleInfo | ModuleGeneratorInput)[];
    useAiExtractor: boolean;
    aiProvider?: string;
    projectRoot?: string;
    wiringPatches?: Map<string, string | WiringPatchEntry>;
    /** @deprecated Prefer updateModuleOwnedPatches; kept so callers can pass either name. */
    moduleOwnedPatches?: Map<string, ModuleOwnedPatchEntry[]>;
    updateModuleOwnedPatches?: Map<string, ModuleOwnedPatchEntry[]>;
    updateWiringPatches?: Map<string, string | WiringPatchEntry>;
    fromVersion?: string;
    /** Output directory for package (default: dist). */
    outputDir?: string;
    /** Module repo root thonnas-package.json — preserves dependencies vs optionalDependencies semantics. */
    rootModulePackage?: Record<string, unknown>;
    /** Module repo root thonnas-package.module.json — sole source of shipped universal dependencies/requires_strategies. */
    rootModuleManifest?: RootModuleManifest;
  }): Promise<{
    packageDir: string;
    patchCount: number;
    updatePatchCount: number;
    fromVersion?: string;
    copyCount: number;
    autoDetectedBinaryFiles: string[];
    skippedLargeFiles: SkippedPackageFile[];
    skippedBinaryFiles: SkippedPackageFile[];
  }> {
    const packageDir = await this.generatePackage({
      ...options,
      outputDir: options.outputDir ?? 'dist',
      isNewPackage: true,
    });

    // Count patches from the manifest
    const manifestPath = path.join(packageDir, 'patches', 'manifest.json');
    let patchCount = 0;
    let copyCount = 0;
    let autoDetectedBinaryFiles: string[] = [];
    let skippedLargeFiles: SkippedPackageFile[] = [];
    let skippedBinaryFiles: SkippedPackageFile[] = [];
    try {
      const manifest = await fs.readJson(manifestPath);
      patchCount = manifest.patches?.length || 0;
      copyCount = manifest.copy_files?.length || 0;
      autoDetectedBinaryFiles = manifest.auto_detected_binary_files ?? [];
      skippedLargeFiles = manifest.skipped_large_files ?? [];
      skippedBinaryFiles = manifest.skipped_binary_files ?? [];
      return {
        packageDir,
        patchCount,
        updatePatchCount: manifest.update_patches?.length || 0,
        fromVersion: manifest.from_version,
        copyCount,
        autoDetectedBinaryFiles,
        skippedLargeFiles,
        skippedBinaryFiles,
      };
    } catch {
      // If manifest doesn't exist, count is 0
    }

    return { packageDir, patchCount, updatePatchCount: 0, copyCount, autoDetectedBinaryFiles, skippedLargeFiles, skippedBinaryFiles };
  }

  /**
   * Generate patches for all files in the module directory
   */
  private async generateModuleFilePatches(
    component: ComponentModuleInfo | ModuleGeneratorInput,
    moduleName: string,
    patchesDir: string,
    filesDir: string,
    manifest: ModuleArtifactManifest,
    artifactSummary: ModuleArtifactSummary,
  ): Promise<void> {
    Logger.verbose(`Generating file patches for ${moduleName} in ${component.componentKey}`);

    // @intent Collect module files using component .gitignore / .thonnas-ignore (same as extract)
    const moduleFiles = await walkFilesForPatchGeneration(
      component.modulePath,
      component.componentPath,
    );

    Logger.info(`Found ${moduleFiles.length} files in module`);

    let patchCount = 0;
    const rules = await readPackageFileRules(component.modulePath);

    for (const filePath of moduleFiles) {
      try {
        // @intent Generate patch for this file
        const relativePath = path.relative(component.modulePath, filePath).replace(/\\/g, '/');
        const componentRelativeTargetPath = path.relative(component.componentPath, filePath);
        const targetPath = toProjectRootModulePatchPath(component.componentKey, componentRelativeTargetPath);

        const raw = await fs.readFile(filePath);
        const relForLog = path.relative(component.componentPath, filePath).replace(/\\/g, '/');
        const explicitCopy = rules.copyFiles.has(relativePath);
        const lockFile = rules.lockFiles.has(relativePath);
        const sizeLimitExempt = rules.sizeLimitExemptFiles.has(relativePath);

        if (isCommonLockFile(relativePath) && !lockFile && !explicitCopy && !sizeLimitExempt) {
          Logger.warn(`  Skipping lockfile not declared in thonnas.lock_files: ${relForLog}`);
          continue;
        }

        const classified = classifyPatchSourceBuffer(raw, {
          bypassSizeLimit: lockFile || sizeLimitExempt || explicitCopy,
        });

        if (explicitCopy || classified.kind === 'binary') {
          const autoDetectedBinary = classified.kind === 'binary' && !explicitCopy;
          if (autoDetectedBinary) {
            Logger.warn(`  Including auto-detected binary copy artifact: ${relForLog}`);
            artifactSummary.autoDetectedBinaryFiles.push(relForLog);
          }
          try {
            manifest.copy_files.push(await writeCopyArtifact({
              sourceFile: filePath,
              filesDir,
              artifactRelativePath: `initial/${targetPath}`,
              sourcePath: relativePath,
              targetPath,
              binary: classified.kind === 'binary',
              autoDetectedBinary,
              component: component.componentKey,
            }));
          } catch (error) {
            artifactSummary.skippedBinaryFiles.push(this.skippedFile(
              relForLog,
              raw.length,
              component.modulePath,
              `copy artifact failed: ${(error as Error).message}`,
            ));
            Logger.warn(`  Skipping binary file that could not be packaged: ${relForLog} (${(error as Error).message})`);
          }
          continue;
        }

        if (classified.kind === 'large') {
          const skipped = this.skippedFile(relForLog, classified.size, component.modulePath, 'size-limit', classified.limit);
          artifactSummary.skippedLargeFiles.push(skipped);
          warnSkippedLargeFile(skipped);
          continue;
        }

        const fileContent = classified.content;

        // @intent Create patch showing file addition
        const patchContent = this.createAddFilePatch(targetPath, fileContent);

        // @intent Write patch file
        const patchFileName = `${String(patchCount + 1).padStart(3, '0')}-${component.componentKey}-${relativePath.replace(/[/\\]/g, '-')}.patch`;
        const patchFilePath = path.join(patchesDir, patchFileName);

        await fs.writeFile(patchFilePath, patchContent);

        // @intent Add to manifest
        manifest.patches.push({
          file: `initial/${patchFileName}`,
          target_path: targetPath,
          operation: 'create',
          component: component.componentKey,
          lock_file: lockFile || undefined,
          special: lockFile ? 'lock-file' : undefined,
        });

        patchCount++;
        Logger.debug(`Created patch: ${patchFileName}`);

      } catch (error: any) {
        Logger.warn(`Failed to create patch for ${filePath}: ${error.message}`);
      }
    }

    Logger.verbose(`Generated ${patchCount} file patches for ${component.componentKey}`);
  }

  /**
   * Write pre-supplied module-owned patches (update set: diff for existing, add for new, delete for removed).
   */
  private async writeModuleOwnedPatches(
    component: ComponentModuleInfo | ModuleGeneratorInput,
    patches: ModuleOwnedPatchEntry[],
    patchesDir: string,
    manifest: ModuleArtifactManifest,
    setKind: PatchSetKind,
  ): Promise<void> {
    const targetArray = setKind === 'update'
      ? (manifest.update_patches ?? (manifest.update_patches = []))
      : manifest.patches;
    let patchCount = 0;
    for (const entry of patches) {
      const targetPath = toProjectRootModulePatchPath(component.componentKey, entry.targetPath);
      const patchContent = rewritePatchContentToTargetPath(targetPath, entry.patchContent);
      const baseName = targetPath.replace(/[/\\]/g, '-');
      const patchFileName = `${String(targetArray.length + 1).padStart(3, '0')}-${component.componentKey}-${baseName}.patch`;
      const patchFilePath = path.join(patchesDir, patchFileName);
      await fs.writeFile(patchFilePath, patchContent);
      const operation = entry.operation === 'add' ? 'create' : entry.operation === 'delete' ? 'delete' : 'modify';
      targetArray.push({
        file: `${setKind}/${patchFileName}`,
        target_path: targetPath,
        operation,
        component: component.componentKey,
      });
      patchCount++;
    }
    Logger.verbose(`Wrote ${patchCount} ${setKind} module-owned patches for ${component.componentKey}`);
  }

  // @intent Honor root module package artifact metadata relative to the module repo root.
  private async generateRootConfiguredArtifacts(
    projectRoot: string,
    patchesDir: string,
    filesDir: string,
    manifest: ModuleArtifactManifest,
    artifactSummary: ModuleArtifactSummary,
  ): Promise<void> {
    if (!(await fs.pathExists(path.join(projectRoot, 'thonnas-package.json')))) {
      return;
    }

    const rules = await readPackageFileRules(projectRoot);
    const configuredPaths = new Set([
      ...Array.from(rules.lockFiles),
      ...Array.from(rules.sizeLimitExemptFiles),
      ...Array.from(rules.copyFiles),
    ]);

    for (const relativePath of Array.from(configuredPaths).sort()) {
      const sourceFile = path.join(projectRoot, ...relativePath.split('/'));
      const raw = await fs.readFile(sourceFile);
      const explicitCopy = rules.copyFiles.has(relativePath);
      const lockFile = rules.lockFiles.has(relativePath);
      const sizeLimitExempt = rules.sizeLimitExemptFiles.has(relativePath);
      const targetPath = relativePath;
      const classified = classifyPatchSourceBuffer(raw, {
        bypassSizeLimit: explicitCopy || lockFile || sizeLimitExempt,
      });

      if (explicitCopy) {
        manifest.copy_files.push(await writeCopyArtifact({
          sourceFile,
          filesDir,
          artifactRelativePath: `initial/${targetPath}`,
          sourcePath: relativePath,
          targetPath,
          binary: classified.kind === 'binary',
          autoDetectedBinary: false,
        }));
        continue;
      }

      if (classified.kind === 'binary') {
        const skipped = this.skippedFile(relativePath, classified.size, projectRoot, 'configured text artifact is binary');
        artifactSummary.skippedBinaryFiles.push(skipped);
        Logger.warn(`  Skipping configured binary text artifact: ${relativePath}`);
        continue;
      }

      if (classified.kind === 'large') {
        const skipped = this.skippedFile(relativePath, classified.size, projectRoot, 'size-limit', classified.limit);
        artifactSummary.skippedLargeFiles.push(skipped);
        warnSkippedLargeFile(skipped);
        continue;
      }

      const patchFileName = `${String(manifest.patches.length + 1).padStart(3, '0')}-root-${targetPath.replace(/[/\\]/g, '-')}.patch`;
      const patchFilePath = path.join(patchesDir, patchFileName);
      await fs.writeFile(patchFilePath, this.createAddFilePatch(targetPath, classified.content));
      manifest.patches.push({
        file: `initial/${patchFileName}`,
        target_path: targetPath,
        operation: 'create',
        lock_file: lockFile || undefined,
        special: lockFile ? 'lock-file' : undefined,
      });
    }
  }

  // @intent Select all precomputed wiring patches for a component, preserving legacy map entries
  private getPreSuppliedWiringPatches(
    component: ComponentModuleInfo | ModuleGeneratorInput,
    wiringPatches?: Map<string, string | WiringPatchEntry>,
  ): WiringPatchEntry[] {
    if (!wiringPatches) {
      return [];
    }

    const patches: WiringPatchEntry[] = [];
    const legacyPatch = wiringPatches.get(component.componentKey);
    if (typeof legacyPatch === 'string' && component.wiringFilePath) {
      patches.push({
        targetPath: path.relative(component.componentPath, component.wiringFilePath),
        patchContent: legacyPatch,
      });
    } else if (legacyPatch && typeof legacyPatch === 'object') {
      patches.push(legacyPatch);
    }

    const prefix = `${component.componentKey}:`;
    for (const [key, value] of wiringPatches.entries()) {
      if (!key.startsWith(prefix)) continue;
      if (typeof value === 'string') {
        patches.push({
          targetPath: key.slice(prefix.length),
          patchContent: value,
        });
      } else {
        patches.push(value);
      }
    }

    return patches.sort((a, b) => a.targetPath.localeCompare(b.targetPath));
  }

  // @intent Write precomputed install-time wiring patches without invoking AI
  private async writeWiringPatches(
    component: ComponentModuleInfo | ModuleGeneratorInput,
    patches: WiringPatchEntry[],
    patchesDir: string,
    manifest: ModuleArtifactManifest,
    setKind: PatchSetKind,
  ): Promise<void> {
    const targetArray = setKind === 'update'
      ? (manifest.update_patches ?? (manifest.update_patches = []))
      : manifest.patches;
    for (const entry of patches) {
      const targetPath = toProjectRootModulePatchPath(component.componentKey, entry.targetPath);
      const patchContent = rewritePatchContentToTargetPath(targetPath, entry.patchContent);
      const operation = isCreatePatchContent(patchContent) ? 'create' : 'modify';
      const baseName = targetPath.replace(/[/\\]/g, '-');
      const wiringPatchFileName = `${String(targetArray.length + 1).padStart(3, '0')}-${component.componentKey}-${baseName}.patch`;
      const wiringPatchPath = path.join(patchesDir, wiringPatchFileName);
      await fs.writeFile(wiringPatchPath, patchContent);
      const manifestEntry: any = {
        file: `${setKind}/${wiringPatchFileName}`,
        target_path: targetPath,
        operation,
        component: component.componentKey,
      };
      if (operation === 'modify') {
        manifestEntry.special = 'module-wiring';
      }
      targetArray.push(manifestEntry);
      Logger.success(`Wiring patch created (pre-supplied, ${setKind}): ${wiringPatchFileName}`);
    }
  }

  /**
   * Generate wiring patch using AI or fallback
   */
  private async generateWiringPatch(
    component: ComponentModuleInfo | ModuleGeneratorInput,
    moduleName: string,
    patchesDir: string,
    manifest: any,
    aiProvider?: string,
    preSuppliedPatch?: string,
  ): Promise<void> {
    // @intent Skip wiring patch if component doesn't have a wiring file
    if (!component.wiringFilePath) {
      Logger.info(`Skipping wiring patch for ${component.componentKey} (no wiring file configured)`);
      Logger.debug(`Component ${component.componentKey} may use auto-discovery or not require explicit module wiring`);
      return;
    }

    // @intent Use pre-supplied wiring patch if provided (build command decoupling)
    if (preSuppliedPatch) {
      const wiringPatchFileName = `${String(manifest.patches.length + 1).padStart(3, '0')}-${component.componentKey}-wiring.patch`;
      const wiringPatchPath = path.join(patchesDir, wiringPatchFileName);
      const targetPath = toProjectRootModulePatchPath(
        component.componentKey,
        path.relative(component.componentPath, component.wiringFilePath!),
      );
      const patchContent = rewriteModulePatchContentToProjectRoot(component.componentKey, preSuppliedPatch);
      await fs.writeFile(wiringPatchPath, rewritePatchContentToTargetPath(targetPath, patchContent));

      manifest.patches.push({
        file: `initial/${wiringPatchFileName}`,
        target_path: targetPath,
        operation: 'modify',
        component: component.componentKey,
        special: 'module-wiring',
      });
      Logger.success(`Wiring patch created (pre-supplied): ${wiringPatchFileName}`);
      return;
    }

    Logger.verbose(`Generating wiring patch for ${moduleName} in ${component.componentKey}`);

    try {
      // @intent Detect language from file extension
      const ext = path.extname(component.wiringFilePath);
      const language = this.detectLanguage(ext);
      const framework = component.thonnasPackage.thonnas?.framework;

      let patchContent: string | null;

      if (this.aiExtractor) {
        // @intent Use AI extractor
        Logger.info('Using AI-assisted wiring patch extraction...');
        const result = await this.aiExtractor.extractModuleWiringPatch({
          moduleName,
          wiringFilePath: component.wiringFilePath,
          language,
          framework,
          componentPath: component.componentPath,
          aiProvider,
        });

        patchContent = result.patchContent;

        if (result.confidence < 0.7) {
          Logger.warn(`Low confidence (${(result.confidence * 100).toFixed(0)}%) for wiring patch in ${component.componentKey}`);
          if (result.notes) {
            result.notes.forEach(note => Logger.warn(`  - ${note}`));
          }
        }

      } else {
        // @intent Fallback: Skip wiring patch generation without AI
        Logger.warn('AI extractor not available, skipping wiring patch generation');
        Logger.warn('Manual module wiring may be required during installation');
        patchContent = null; // Mark as skipped
      }

      // @intent Write wiring patch file only if we have content
      if (patchContent) {
        const wiringPatchFileName = `${String(manifest.patches.length + 1).padStart(3, '0')}-${component.componentKey}-wiring.patch`;
        const wiringPatchPath = path.join(patchesDir, wiringPatchFileName);

        const targetPath = toProjectRootModulePatchPath(
          component.componentKey,
          path.relative(component.componentPath, component.wiringFilePath),
        );
        const projectRootPatchContent = rewriteModulePatchContentToProjectRoot(component.componentKey, patchContent);

        await fs.writeFile(wiringPatchPath, rewritePatchContentToTargetPath(targetPath, projectRootPatchContent));

        // @intent Add to manifest
        manifest.patches.push({
          file: `initial/${wiringPatchFileName}`,
          target_path: targetPath,
          operation: 'modify',
          component: component.componentKey,
          special: 'module-wiring',
        });

        Logger.success(`Wiring patch created: ${wiringPatchFileName}`);
      } else {
        Logger.warn(`Skipped wiring patch for ${component.componentKey} (no AI extractor)`);
      }

    } catch (error: any) {
      Logger.error(`Failed to generate wiring patch: ${error.message}`);
      Logger.warn('Module package will be incomplete without wiring patch');
      Logger.info('You may need to manually create the wiring patch');
    }
  }

  /**
   * Generate per-component intent file
   */
  private async generateComponentIntentFile(
    component: ComponentModuleInfo | ModuleGeneratorInput,
    moduleName: string,
    patchesDir: string
  ): Promise<void> {
    const intentFileName = `intent-${component.componentKey}.md`;
    const intentPath = path.join(patchesDir, intentFileName);

    // @intent Generate intent content (AI-assisted in future)
    const wiringSection = component.wiringFilePath
      ? `### 2. Module Wiring
The module is registered in the component's wiring file at \`${component.thonnasPackage.thonnas?.wiring_file}\`.

## Integration Points
- Module registration in wiring file
- Dependency injection setup
- Configuration integration

## Notes
- Review wiring patch to ensure correct integration`
      : `### 2. Module Wiring
This component does not have an explicit wiring file. The module may be auto-discovered or wiring is not required.

## Integration Points
- Module auto-discovery (if supported by component)
- Direct imports/requires where needed
- Configuration integration

## Notes
- Verify module is properly discovered by the component`;

    const intentContent = `# Module Installation Intent: ${moduleName} for ${component.componentKey}

## Component Context
- **Component**: ${component.componentKey}
- **Component Type**: ${component.thonnasPackage.thonnas?.component_type || 'unknown'}
- **Framework**: ${component.thonnasPackage.thonnas?.framework || 'N/A'}

## Module Overview
This module (${moduleName}) is being installed into the ${component.componentKey} component.

## Changes Applied

### 1. Module Files
All module files from \`${component.thonnasPackage.thonnas?.module_path}${moduleName}\` are added to the component.

${wiringSection}
- Check for any missing dependencies
- Verify module configuration matches component requirements
`;

    await fs.writeFile(intentPath, intentContent);
    Logger.debug(`Component intent file created: ${intentFileName}`);
  }

  /**
   * Generate overall module intent file
   */
  private async generateModuleIntentFile(
    moduleName: string,
    moduleVersion: string,
    components: (ComponentModuleInfo | ModuleGeneratorInput)[],
    patchesDir: string
  ): Promise<void> {
    const intentPath = path.join(patchesDir, 'intent.md');

    const componentList = components.map(c => `- ${c.componentKey} (${c.thonnasPackage.thonnas?.component_type || 'unknown'})`).join('\n');

    const intentContent = `# Module Package Intent: ${moduleName}

## Package Information
- **Module Name**: ${moduleName}
- **Version**: ${moduleVersion}
- **Package Type**: Module (cross-component)

## Installation Scope
This module installs into the following components:

${componentList}

## What This Module Provides
${moduleName} is a Thonnas module that provides functionality across multiple components.

## Installation Process
1. For each component, module files are copied to the component's module directory
2. Module wiring patches are applied to register the module in each component
3. Component-specific configuration is set up
4. Module dependencies are resolved

## Component-Specific Details
See individual intent files:
${components.map(c => `- intent-${c.componentKey}.md - Details for ${c.componentKey}`).join('\n')}

## Post-Installation
- Verify module is registered in all components
- Check component build succeeds
- Run component tests to ensure integration
- Review module-specific documentation

## Rollback
If installation fails, patches can be reverted using the Thonnas transaction system.

---
Generated by Thonnas CLI module create command
`;

    await fs.writeFile(intentPath, intentContent);
    Logger.success(`Module intent file created: intent.md`);
  }

  // @intent The module's own nested manifest for one host, read fresh from disk -- never
  // component.thonnasPackage (host component info) and never the module repo's root manifest.
  private async readNestedModulePackage(
    component: ComponentModuleInfo | ModuleGeneratorInput,
  ): Promise<Record<string, unknown> | undefined> {
    const nestedPackagePath = path.join(component.modulePath, 'thonnas-package.json');
    try {
      return await fs.readJson(nestedPackagePath);
    } catch {
      Logger.warn(
        `No nested thonnas-package.json at ${nestedPackagePath} for component ${component.componentKey} -- ` +
          'treating it as contributing no entry to component-manifests.json.',
      );
      return undefined;
    }
  }

  // @intent Install-time-only index of every host's nested thonnas-package.json, keyed by host
  // component key. Never part of manifest.json's patch set and never written into a target
  // project -- consumed solely by the installer once a host is actually selected, to decide
  // which per-host dependencies to pull into the install graph. Supersedes the old build-time
  // union of every host's dependencies into one flat shipped manifest (the bug this replaces:
  // installing a module into one host no longer drags in every other host's dependencies).
  private async writeComponentManifestsIndex(
    packageDir: string,
    components: (ComponentModuleInfo | ModuleGeneratorInput)[],
  ): Promise<void> {
    const index: Record<string, { dependencies: Record<string, string> }> = {};

    for (const component of components) {
      const nestedPackage = await this.readNestedModulePackage(component);
      if (!nestedPackage) continue;
      const nestedDependencies = (nestedPackage.dependencies ?? {}) as Record<string, unknown>;
      const dependencies: Record<string, string> = {};
      for (const [dependencyName, dependencyVersion] of Object.entries(nestedDependencies)) {
        dependencies[dependencyName] = String(dependencyVersion);
      }
      index[component.componentKey] = { dependencies };
    }

    const indexPath = path.join(packageDir, 'component-manifests.json');
    await fs.writeJson(indexPath, index, { spaces: 2 });
    Logger.success('component-manifests.json created');
  }

  /**
   * Create thonnas-package.json for module
   */
  private async createThonnasPackageJson(
    packageDir: string,
    moduleName: string,
    modulePackageName: string,
    moduleVersion: string,
    components: (ComponentModuleInfo | ModuleGeneratorInput)[],
    rootModuleManifest?: RootModuleManifest,
  ): Promise<void> {
    const dependencies = rootModuleManifest?.dependencies ?? {};

    // @intent Structure: dependencies and dependencies-one-of at root level, not under "thonnas".
    // dependencies/requires_strategies come only from the module repo root's
    // thonnas-package.module.json -- never from unioning per-host nested manifests (see
    // writeComponentManifestsIndex for where those live instead).
    const thonnasPackage: Record<string, unknown> = {
      name: modulePackageName,
      version: moduleVersion,
      description: `Thonnas module: ${moduleName}`,
      'dependencies-one-of': {},
      thonnas: {
        package_type: 'module',
        module_name: moduleName,
        installs_into_component_types: Array.from(new Set(components.map(c => c.thonnasPackage.thonnas?.component_type).filter(Boolean))),
        ...(rootModuleManifest?.requires_strategies
          ? { requires_strategies: rootModuleManifest.requires_strategies }
          : {}),
        lock_files: [],
        size_limit_exempt_files: [],
        copy_files: [],
      },
    };

    if (Object.keys(dependencies).length > 0) {
      thonnasPackage.dependencies = dependencies;
    }

    const thonnasPackagePath = path.join(packageDir, 'thonnas-package.json');
    await fs.writeJson(thonnasPackagePath, thonnasPackage, { spaces: 2 });
    Logger.success('thonnas-package.json created');
  }

  /**
   * Create package.json (npm-compatible)
   */
  private async createPackageJson(
    packageDir: string,
    moduleName: string,
    modulePackageName: string,
    moduleVersion: string,
    components: (ComponentModuleInfo | ModuleGeneratorInput)[],
    rootModuleManifest?: RootModuleManifest,
  ): Promise<void> {
    const dependencies = rootModuleManifest?.dependencies ?? {};

    const packageJson: Record<string, unknown> = {
      name: modulePackageName,
      version: moduleVersion,
      description: `Thonnas module: ${moduleName}`,
      keywords: ['thonnas', 'module', moduleName],
      author: 'Thonnas',
      license: 'MIT',
    };

    if (Object.keys(dependencies).length > 0) {
      packageJson.dependencies = dependencies;
    }

    const packageJsonPath = path.join(packageDir, 'package.json');
    await fs.writeJson(packageJsonPath, packageJson, { spaces: 2 });
    Logger.success('package.json created');
  }

  /**
   * Create README.md
   */
  private async createReadme(
    packageDir: string,
    moduleName: string,
    modulePackageName: string,
    moduleVersion: string,
    components: (ComponentModuleInfo | ModuleGeneratorInput)[]
  ): Promise<void> {
    const readme = `# ${moduleName}

Thonnas module package (version ${moduleVersion})

## Installation

\`\`\`bash
thonnas module install ${modulePackageName}
\`\`\`

## Compatible Components

This module can be installed into:
${components.map(c => `- ${c.componentKey} (${c.thonnasPackage.thonnas?.component_type})`).join('\n')}

## What's Included

- Module source code
- Module wiring patches for each component
- Installation intent files
- Component-specific integration

## Documentation

See \`patches/intent.md\` for detailed installation information.

---
Generated by Thonnas CLI
`;

    const readmePath = path.join(packageDir, 'README.md');
    await fs.writeFile(readmePath, readme);
    Logger.success('README.md created');
  }

  /**
   * Emit the module repo root's thonnas-journeys.json as a `create` patch targeting
   * `thonnas-journeys.json`, if present -- same shape generateRootConfiguredArtifacts already
   * uses for docs/package-overview.md etc. This has to be a patch, not a plain copied root file:
   * the marketplace's extractTarballMetadata only reads plain root files when a tarball has no
   * patches/manifest.json at all (lib packages); any module tarball always has one, so a plain
   * copy here would be silently invisible to journey ingestion (confirmed against a real local
   * publish before landing this as a patch instead).
   */
  private async emitJourneysPatch(
    projectRoot: string,
    initialPatchesDir: string,
    manifest: ModuleArtifactManifest,
  ): Promise<void> {
    const sourcePath = path.join(projectRoot, 'thonnas-journeys.json');
    if (!(await fs.pathExists(sourcePath))) return;
    const content = await fs.readFile(sourcePath, 'utf8');
    const targetPath = 'thonnas-journeys.json';
    const patchFileName = `${String(manifest.patches.length + 1).padStart(3, '0')}-root-thonnas-journeys-json.patch`;
    const patchFilePath = path.join(initialPatchesDir, patchFileName);
    await fs.writeFile(patchFilePath, this.createAddFilePatch(targetPath, content));
    manifest.patches.push({
      file: `initial/${patchFileName}`,
      target_path: targetPath,
      operation: 'create',
    });
    Logger.success('thonnas-journeys.json patch created');
  }

  /**
   * Carry a module's own packaged e2e spec(s) into the tarball as `create` patches, mirroring
   * `emitJourneysPatch` exactly (Phase 6, AC-14.4). Root-level files like these aren't covered
   * by the generic per-component wiring-patch loop above, which only walks files already
   * nested inside a component's own subfolder of the module -- e2e specs live at the module
   * repo's own root (`test/e2e/journeys/...`), sibling to `thonnas-journeys.json` itself, same
   * as the journeys declaration.
   */
  private async emitE2ESpecPatches(
    projectRoot: string,
    initialPatchesDir: string,
    manifest: ModuleArtifactManifest,
  ): Promise<void> {
    const sourcePath = path.join(projectRoot, 'thonnas-journeys.json');
    if (!(await fs.pathExists(sourcePath))) return;
    let journeys: Journey[];
    try {
      const raw = await fs.readJson(sourcePath);
      const result = parseJourneysFile(raw);
      if (!result.valid) return;
      journeys = result.journeys;
    } catch {
      return;
    }

    for (const journey of journeys) {
      const unit: JourneyUnit = {
        kind: journey.scope,
        key: path.basename(projectRoot),
        path: projectRoot,
        filterKey: path.basename(projectRoot),
      };
      const specPath = resolveE2ESpecPath(unit, journey.id);
      if (!(await fs.pathExists(specPath))) continue;
      const content = await fs.readFile(specPath, 'utf8');
      const targetPath = path.relative(projectRoot, specPath).replace(/\\/g, '/');
      const slug = targetPath.replace(/[\\/.]/g, '-');
      const patchFileName = `${String(manifest.patches.length + 1).padStart(3, '0')}-root-${slug}.patch`;
      const patchFilePath = path.join(initialPatchesDir, patchFileName);
      await fs.writeFile(patchFilePath, this.createAddFilePatch(targetPath, content));
      manifest.patches.push({
        file: `initial/${patchFileName}`,
        target_path: targetPath,
        operation: 'create',
      });
      Logger.success(`e2e spec patch created: ${targetPath}`);
    }
  }

  /**
   * Create tarball and checksums
   */
  async createTarball(
    packageDir: string,
    moduleName: string,
    moduleVersion: string,
    modulePackageName = requireScopedPackageName(undefined, `module "${moduleName}"`),
    monetization?: Record<string, unknown>
  ): Promise<{ tarballPath: string; metaPath: string }> {
    const tarballPath = `${packageDir}.tgz`;

    // @intent Create tarball
    Logger.info('Creating tarball...');
    await tar.create(
      {
        gzip: true,
        file: tarballPath,
        cwd: path.dirname(packageDir),
      },
      [path.basename(packageDir)]
    );

    // @intent Generate checksums
    const fileBuffer = await fs.readFile(tarballPath);
    const sha256 = crypto.createHash('sha256').update(fileBuffer).digest('hex');
    const sha512 = crypto.createHash('sha512').update(fileBuffer).digest('hex');

    // @intent Create meta.json
    const meta = {
      name: modulePackageName,
      version: moduleVersion,
      tarball: path.basename(tarballPath),
      checksums: {
        sha256,
        sha512,
      },
      createdAt: new Date().toISOString(),
      // @intent Optional, unvalidated monetization intent read from the module repo root's
      // thonnas-package.json (never packed -- packageDir here is the staged dist/ dir, not
      // the repo root, and the packed manifest is regenerated fresh from thonnas-package.module.json).
      ...(monetization !== undefined ? { monetization } : {}),
    };

    const metaPath = `${packageDir}.meta.json`;
    await fs.writeJson(metaPath, meta, { spaces: 2 });

    Logger.success(`Tarball created: ${tarballPath}`);
    Logger.success(`Metadata created: ${metaPath}`);
    Logger.info(`SHA-256: ${sha256}`);

    return { tarballPath, metaPath };
  }

  /**
   * Helper: Create patch for adding a new file
   */
  private createAddFilePatch(targetPath: string, content: string): string {
    const normalizedContent = normalizeTextToLf(content);
    assertUnixScriptUsesLf(targetPath, normalizedContent);
    const lines = normalizedContent.split('\n');
    const normalizedPath = targetPath.replace(/\\/g, '/');
    let patch = `diff --git a/${normalizedPath} b/${normalizedPath}\n`;
    patch += `new file mode 100644\n`;
    patch += `index 0000000..fffffff\n`;
    patch += `--- /dev/null\n`;
    patch += `+++ b/${normalizedPath}\n`;
    patch += `@@ -0,0 +1,${lines.length} @@\n`;

    for (const line of lines) {
      patch += `+${line}\n`;
    }

    return patch;
  }

  /**
   * Helper: Detect language from file extension
   */
  private detectLanguage(ext: string): string {
    const languageMap: Record<string, string> = {
      '.ts': 'typescript',
      '.js': 'javascript',
      '.go': 'go',
      '.py': 'python',
      '.rs': 'rust',
      '.java': 'java',
      '.cs': 'csharp',
      '.rb': 'ruby',
      '.php': 'php',
    };

    return languageMap[ext.toLowerCase()] || 'unknown';
  }

  // @intent Record skipped file diagnostics with package-root context for build output.
  private skippedFile(
    relativePath: string,
    size: number,
    packageRoot: string,
    reason: string,
    limit?: number,
  ): SkippedPackageFile {
    return {
      path: relativePath.replace(/\\/g, '/'),
      size,
      limit,
      package_root: packageRoot.replace(/\\/g, '/'),
      reason,
    };
  }
}


