/**
 * Package Generator
 * 
 * Generates Thonnas package structure with patches, manifests, and metadata.
 * Reuses logic from mock package generation in Phase 11.
 * 
 * Creates:
 * - Source directory with patches/
 * - Compressed tarball (.tgz)
 * - Metadata file with checksums (.meta.json)
 * - Manifest listing all patches
 * - Intent documentation for AI
 */

import * as fs from 'fs-extra';
import * as path from 'path';
import * as crypto from 'crypto';
import { execSync } from 'child_process';
import { Logger } from './logger';
import { ModuleRemover } from './module-remover';
import { walkFilesForPatchGeneration, decodePatchSourceForPatch, classifyPatchSourceBuffer } from './patch-source-files';
import { findThonnasProjectRoot } from './thonnas-project-root';
import { formatPathForShellCopyPaste } from './shell-display-path';
import { requireScopedPackageName, getPackageDistParts } from './package-naming';
import {
  CopyArtifactManifestEntry,
  SkippedPackageFile,
  isCommonLockFile,
  readPackageFileRules,
  warnSkippedLargeFile,
  writeCopyArtifact,
} from './package-artifacts';
import { assertUnixScriptUsesLf, normalizeTextToLf } from './text-eol';
import { buildFileUpdatePatch, resolvePrevComponentRoot } from './patch-diff';
import { readPackageMonetization } from './package-monetization-source';

export interface PackageGenerationOptions {
  componentPath: string;
  componentName: string;
  packageName?: string;
  version: string;
  outputDir: string;
  externalFiles?: string[];
  removeModules?: boolean; // Remove tm- modules from wiring files using AI (default: true)
  aiProvider?: string; // e.g. ai-llm-ollama:codellama:7b (default from preferences via caller)
  /** Thonnas project root for resolving installed ai-llm-* components */
  projectRoot?: string;
}

export interface GeneratedPackage {
  packageDir: string;
  tarballPath: string;
  metadataPath: string;
  manifestPath: string;
  patchCount: number;
  copyCount: number;
  autoDetectedBinaryFiles: string[];
  skippedLargeFiles: SkippedPackageFile[];
  skippedBinaryFiles: SkippedPackageFile[];
  compressedSize: number;
  uncompressedSize: number;
}

export interface PatchInfo {
  file: string;
  target_path: string;
  operation: 'create' | 'modify' | 'delete';
  description: string;
  lock_file?: boolean;
  special?: 'lock-file';
}

export interface DistArtifactOptions {
  componentPath: string;
  componentName: string;
  packageName?: string;
  version: string;
  outputDir?: string; // defaults to 'dist'
  externalFiles?: string[];
  cleanedFiles?: Map<string, string>; // Pre-cleaned file content from external ModuleRemover
  /** Path to previous component checkout; when set, also emit patches/update/. */
  prevVersionPath?: string;
  /** Previous published version recorded on the update set. */
  fromVersion?: string;
}

export interface DistArtifactResult {
  packageDir: string;
  manifestPath: string;
  patchCount: number;
  updatePatchCount: number;
  fromVersion?: string;
  copyCount: number;
  autoDetectedBinaryFiles: string[];
  skippedLargeFiles: SkippedPackageFile[];
  skippedBinaryFiles: SkippedPackageFile[];
}

interface ComponentArtifactResult {
  patches: PatchInfo[];
  copyFiles: CopyArtifactManifestEntry[];
  autoDetectedBinaryFiles: string[];
  skippedLargeFiles: SkippedPackageFile[];
  skippedBinaryFiles: SkippedPackageFile[];
}

export class PackageGenerator {
  /**
   * Generate complete package from component
   */
  async generatePackage(options: PackageGenerationOptions): Promise<GeneratedPackage> {
    Logger.info(`Generating package for ${options.componentName}@${options.version}`);

    const scopedPackageName = requireScopedPackageName(options.packageName, `component "${options.componentName}"`);
    const { scopeDir, packageDirName } = getPackageDistParts({ name: scopedPackageName, version: options.version });
    const packageDir = path.join(options.outputDir, scopeDir, packageDirName);
    const patchesDir = path.join(packageDir, 'patches', 'initial');
    const filesDir = path.join(packageDir, 'files');

    // @intent Recreate package directory so repeated builds cannot retain stale patches.
    await fs.remove(packageDir);
    await fs.ensureDir(packageDir);
    await fs.ensureDir(patchesDir);
    await fs.ensureDir(filesDir);

    // Step 1: Generate patches for all files in component
    Logger.info('Step 1: Generating patches...');
    const projectRoot = options.projectRoot ?? findThonnasProjectRoot(options.componentPath);
    const componentArtifacts = await this.generateComponentPatches(
      projectRoot,
      options.componentPath,
      options.componentName,
      patchesDir,
      filesDir,
      options.removeModules !== false, // Default: true
      options.aiProvider,
    );

    // Step 2: Generate patches for external files
    const externalPatches = await this.generateExternalPatches(
      options.externalFiles || [],
      options.componentName,
      patchesDir,
      componentArtifacts.patches.length
    );

    const allPatches = [...componentArtifacts.patches, ...externalPatches];
    const allCopyFiles = componentArtifacts.copyFiles;

    // Step 3: Create manifest.json
    Logger.info('Step 2: Creating manifest...');
    const manifestPath = await this.createManifest(
      packageDir,
      scopedPackageName,
      options.version,
      allPatches,
      allCopyFiles
    );

    // Step 4: Create intent.md
    Logger.info('Step 3: Creating intent documentation...');
    await this.createIntent(packageDir, options.componentName, scopedPackageName, options.version, allPatches.length);

    // Step 5: Create package.json (npm-compatible)
    Logger.info('Step 4: Creating package.json...');
    await this.createPackageJson(packageDir, options.componentName, scopedPackageName, options.version);

    // Step 6: Copy thonnas-package.json from component
    Logger.info('Step 5: Copying thonnas-package.json...');
    await this.copyThonnasPackageJson(options.componentPath, packageDir);

    // Step 7: Copy README.md
    Logger.info('Step 6: Copying README.md...');
    await this.copyReadme(options.componentPath, packageDir);

    // Step 8: Create tarball
    Logger.info('Step 7: Creating tarball...');
    const tarballPath = await this.createTarball(packageDir, options.outputDir);

    // Step 9: Create metadata with checksums
    Logger.info('Step 8: Creating metadata...');
    // @intent Read optional monetization intent from the publisher repo root (two levels up from
    // components/{name}), never from options.componentPath itself -- that nested
    // thonnas-package.json is what copyThonnasPackageJson ships verbatim above.
    const monetization = await readPackageMonetization(path.resolve(options.componentPath, '..', '..'));
    const metadataPath = await this.createMetadata(
      packageDir,
      tarballPath,
      options.componentName,
      scopedPackageName,
      options.version,
      allPatches.length,
      monetization,
    );

    const stats = await fs.stat(tarballPath);

    Logger.info(`✓ Package generated successfully`);
    Logger.info(`  Location: ${formatPathForShellCopyPaste(packageDir)}`);
    Logger.info(`  Tarball: ${formatPathForShellCopyPaste(tarballPath)} (${(stats.size / 1024).toFixed(1)} KB)`);
    Logger.info(`  Patches: ${allPatches.length}`);
    Logger.info(`  Copy artifacts: ${allCopyFiles.length}`);

    return {
      packageDir,
      tarballPath,
      metadataPath,
      manifestPath,
      patchCount: allPatches.length,
      copyCount: allCopyFiles.length,
      autoDetectedBinaryFiles: componentArtifacts.autoDetectedBinaryFiles,
      skippedLargeFiles: componentArtifacts.skippedLargeFiles,
      skippedBinaryFiles: componentArtifacts.skippedBinaryFiles,
      compressedSize: stats.size,
      uncompressedSize: await this.calculateDirectorySize(packageDir)
    };
  }

  // @intent Generate text-based dist artifacts without tarball or metadata for build command
  async generateDistArtifacts(options: DistArtifactOptions): Promise<DistArtifactResult> {
    const outputDir = options.outputDir || 'dist';
    Logger.info(`Generating dist artifacts for ${options.componentName}@${options.version}`);

    const scopedPackageName = requireScopedPackageName(options.packageName, `component "${options.componentName}"`);
    const { scopeDir, packageDirName } = getPackageDistParts({ name: scopedPackageName, version: options.version });
    const packageDir = path.join(outputDir, scopeDir, packageDirName);
    const patchesDir = path.join(packageDir, 'patches', 'initial');
    const filesDir = path.join(packageDir, 'files');

    // @intent Recreate dist package directory so repeated builds are deterministic.
    await fs.remove(packageDir);
    await fs.ensureDir(packageDir);
    await fs.ensureDir(patchesDir);
    await fs.ensureDir(filesDir);

    // Step 1: Generate patches (use pre-cleaned files if provided)
    Logger.info('Generating patches...');
    const componentArtifacts = await this.generateComponentPatchesWithCleanedFiles(
      options.componentPath,
      options.componentName,
      patchesDir,
      filesDir,
      options.cleanedFiles,
    );

    // Step 2: External patches
    const externalPatches = await this.generateExternalPatches(
      options.externalFiles || [],
      options.componentName,
      patchesDir,
      componentArtifacts.patches.length
    );

    const allPatches = [...componentArtifacts.patches, ...externalPatches];
    const allCopyFiles = componentArtifacts.copyFiles;

    let updatePatches: PatchInfo[] = [];
    let updateCopyFiles: CopyArtifactManifestEntry[] = [];
    if (options.prevVersionPath) {
      Logger.info('Generating update patches vs --prev-version...');
      const updateDir = path.join(packageDir, 'patches', 'update');
      await fs.ensureDir(updateDir);
      const updateArtifacts = await this.generateComponentUpdateArtifacts({
        componentPath: options.componentPath,
        componentName: options.componentName,
        prevVersionPath: options.prevVersionPath,
        updatePatchesDir: updateDir,
        filesDir,
        cleanedFiles: options.cleanedFiles,
        externalFiles: options.externalFiles || [],
      });
      updatePatches = updateArtifacts.patches;
      updateCopyFiles = updateArtifacts.copyFiles;
    }

    // Step 3: Manifest
    Logger.info('Creating manifest...');
    const manifestPath = await this.createManifest(
      packageDir,
      scopedPackageName,
      options.version,
      allPatches,
      allCopyFiles,
      options.prevVersionPath
        ? {
            fromVersion: options.fromVersion,
            updatePatches,
            updateCopyFiles,
          }
        : undefined,
    );

    // Step 4: Intent
    Logger.info('Creating intent documentation...');
    await this.createIntent(packageDir, options.componentName, scopedPackageName, options.version, allPatches.length);

    // Step 5: package.json
    Logger.info('Creating package.json...');
    await this.createPackageJson(packageDir, options.componentName, scopedPackageName, options.version);

    // Step 6: thonnas-package.json
    Logger.info('Copying thonnas-package.json...');
    await this.copyThonnasPackageJson(options.componentPath, packageDir);

    // Step 7: README
    Logger.info('Copying README.md...');
    await this.copyReadme(options.componentPath, packageDir);

    Logger.info(`✓ Dist artifacts generated at ${packageDir} (${allPatches.length} initial patches, ${updatePatches.length} update patches, ${allCopyFiles.length} copy artifacts)`);

    return {
      packageDir,
      manifestPath,
      patchCount: allPatches.length,
      updatePatchCount: updatePatches.length,
      fromVersion: options.fromVersion,
      copyCount: allCopyFiles.length,
      autoDetectedBinaryFiles: componentArtifacts.autoDetectedBinaryFiles,
      skippedLargeFiles: componentArtifacts.skippedLargeFiles,
      skippedBinaryFiles: componentArtifacts.skippedBinaryFiles,
    };
  }

  /**
   * Generate patches for all files in component directory
   */
  private async generateComponentPatches(
    projectRoot: string,
    componentPath: string,
    componentName: string,
    patchesDir: string,
    filesDir: string,
    removeModules: boolean,
    aiProvider: string | undefined,
  ): Promise<ComponentArtifactResult> {
    const artifacts = this.emptyComponentArtifactResult();
    let counter = 1;

    // @intent Remove tm- modules from component using AI if requested
    const cleanedWiringFile: Map<string, string> = new Map();
    
    if (removeModules && aiProvider?.trim()) {
      const remover = await ModuleRemover.create(projectRoot, {
        aiProvider: aiProvider.trim(),
      });
      const removalResults = await remover.removeModulesFromComponent(componentPath);
      
      if (removalResults.length > 0) {
        // Store cleaned content for wiring file
        for (const result of removalResults) {
          // Map original content to cleaned content
          cleanedWiringFile.set(result.originalContent, result.cleanedContent);
        }
        Logger.info(`  Removed ${removalResults[0].removedImports.length} module imports from wiring file using AI`);
      }
    }

    // @intent Find all files in component (excluding node_modules, dist, etc.)
    const rules = await readPackageFileRules(componentPath);
    const files = await this.findComponentFiles(componentPath);

    for (const file of files) {
      const relativePath = path.relative(componentPath, file).replace(/\\/g, '/');
      const targetPath = `components/${componentName}/${relativePath}`;

      const raw = await fs.readFile(file);
      const explicitCopy = rules.copyFiles.has(relativePath);
      const lockFile = rules.lockFiles.has(relativePath);
      const sizeLimitExempt = rules.sizeLimitExemptFiles.has(relativePath);

      if (isCommonLockFile(relativePath) && !lockFile && !explicitCopy && !sizeLimitExempt) {
        Logger.warn(`  Skipping lockfile not declared in thonnas.lock_files: ${relativePath}`);
        continue;
      }

      const classified = classifyPatchSourceBuffer(raw, {
        bypassSizeLimit: lockFile || sizeLimitExempt || explicitCopy,
      });

      if (explicitCopy || classified.kind === 'binary') {
        const autoDetectedBinary = classified.kind === 'binary' && !explicitCopy;
        if (autoDetectedBinary) {
          Logger.warn(`  Including auto-detected binary copy artifact: ${relativePath}`);
          artifacts.autoDetectedBinaryFiles.push(relativePath);
        }
        try {
          artifacts.copyFiles.push(await writeCopyArtifact({
            sourceFile: file,
            filesDir,
            artifactRelativePath: `initial/${targetPath}`,
            sourcePath: relativePath,
            targetPath,
            binary: classified.kind === 'binary',
            autoDetectedBinary,
          }));
        } catch (error) {
          const skipped = this.skippedFile(relativePath, raw.length, componentPath, `copy artifact failed: ${(error as Error).message}`);
          artifacts.skippedBinaryFiles.push(skipped);
          Logger.warn(`  Skipping binary file that could not be packaged: ${relativePath} (${(error as Error).message})`);
        }
        continue;
      }

      if (classified.kind === 'large') {
        const skipped = this.skippedFile(relativePath, classified.size, componentPath, 'size-limit', classified.limit);
        artifacts.skippedLargeFiles.push(skipped);
        warnSkippedLargeFile(skipped);
        continue;
      }

      let fileContent = classified.content;

      // @intent Generate patch for this file
      const patchFileName = `${String(counter).padStart(3, '0')}-${this.sanitizeFileName(relativePath)}.patch`;
      const patchPath = path.join(patchesDir, patchFileName);

      // @intent Use cleaned content if this file was processed by module remover
      for (const [original, cleaned] of cleanedWiringFile.entries()) {
        if (fileContent === original) {
          fileContent = cleaned;
          Logger.verbose(`  Using cleaned version (tm- modules removed) for: ${relativePath}`);
          break;
        }
      }

      const patch = this.createPatch(targetPath, fileContent);
      await fs.writeFile(patchPath, patch);

      artifacts.patches.push({
        file: patchFileName,
        target_path: targetPath,
        operation: 'create',
        description: `Create ${path.basename(file)}`,
        lock_file: lockFile || undefined,
        special: lockFile ? 'lock-file' : undefined,
      });

      counter++;
    }

    Logger.info(`  Generated ${artifacts.patches.length} component patches`);
    if (artifacts.copyFiles.length > 0) {
      Logger.info(`  Generated ${artifacts.copyFiles.length} copy artifacts`);
    }
    return artifacts;
  }

  // @intent Generate patches using pre-cleaned files from external ModuleRemover
  private async generateComponentPatchesWithCleanedFiles(
    componentPath: string,
    componentName: string,
    patchesDir: string,
    filesDir: string,
    cleanedFiles?: Map<string, string>,
  ): Promise<ComponentArtifactResult> {
    const artifacts = this.emptyComponentArtifactResult();
    let counter = 1;

    const rules = await readPackageFileRules(componentPath);
    const files = await this.findComponentFiles(componentPath);

    for (const file of files) {
      const relativePath = path.relative(componentPath, file).replace(/\\/g, '/');
      const targetPath = `components/${componentName}/${relativePath}`;

      const raw = await fs.readFile(file);
      const explicitCopy = rules.copyFiles.has(relativePath);
      const lockFile = rules.lockFiles.has(relativePath);
      const sizeLimitExempt = rules.sizeLimitExemptFiles.has(relativePath);

      if (isCommonLockFile(relativePath) && !lockFile && !explicitCopy && !sizeLimitExempt) {
        Logger.warn(`  Skipping lockfile not declared in thonnas.lock_files: ${relativePath}`);
        continue;
      }

      const classified = classifyPatchSourceBuffer(raw, {
        bypassSizeLimit: lockFile || sizeLimitExempt || explicitCopy,
      });

      if (explicitCopy || classified.kind === 'binary') {
        const autoDetectedBinary = classified.kind === 'binary' && !explicitCopy;
        if (autoDetectedBinary) {
          Logger.warn(`  Including auto-detected binary copy artifact: ${relativePath}`);
          artifacts.autoDetectedBinaryFiles.push(relativePath);
        }
        try {
          artifacts.copyFiles.push(await writeCopyArtifact({
            sourceFile: file,
            filesDir,
            artifactRelativePath: `initial/${targetPath}`,
            sourcePath: relativePath,
            targetPath,
            binary: classified.kind === 'binary',
            autoDetectedBinary,
          }));
        } catch (error) {
          const skipped = this.skippedFile(relativePath, raw.length, componentPath, `copy artifact failed: ${(error as Error).message}`);
          artifacts.skippedBinaryFiles.push(skipped);
          Logger.warn(`  Skipping binary file that could not be packaged: ${relativePath} (${(error as Error).message})`);
        }
        continue;
      }

      if (classified.kind === 'large') {
        const skipped = this.skippedFile(relativePath, classified.size, componentPath, 'size-limit', classified.limit);
        artifacts.skippedLargeFiles.push(skipped);
        warnSkippedLargeFile(skipped);
        continue;
      }

      let fileContent = classified.content;

      const patchFileName = `${String(counter).padStart(3, '0')}-${this.sanitizeFileName(relativePath)}.patch`;
      const patchPath = path.join(patchesDir, patchFileName);

      // @intent Use pre-cleaned content if provided by external ModuleRemover
      if (cleanedFiles) {
        for (const [original, cleaned] of cleanedFiles.entries()) {
          if (fileContent === original) {
            fileContent = cleaned;
            Logger.verbose(`  Using cleaned version for: ${relativePath}`);
            break;
          }
        }
      }

      const patch = this.createPatch(targetPath, fileContent);
      await fs.writeFile(patchPath, patch);

      artifacts.patches.push({
        file: patchFileName,
        target_path: targetPath,
        operation: 'create',
        description: `Create ${path.basename(file)}`,
        lock_file: lockFile || undefined,
        special: lockFile ? 'lock-file' : undefined,
      });

      counter++;
    }

    Logger.info(`  Generated ${artifacts.patches.length} component patches`);
    if (artifacts.copyFiles.length > 0) {
      Logger.info(`  Generated ${artifacts.copyFiles.length} copy artifacts`);
    }
    return artifacts;
  }

  // @intent Emit patches/update diffs vs a previous component checkout without dropping the initial set
  private async generateComponentUpdateArtifacts(args: {
    componentPath: string;
    componentName: string;
    prevVersionPath: string;
    updatePatchesDir: string;
    filesDir: string;
    cleanedFiles?: Map<string, string>;
    externalFiles: string[];
  }): Promise<{ patches: PatchInfo[]; copyFiles: CopyArtifactManifestEntry[] }> {
    const prevRoot = await resolvePrevComponentRoot(args.prevVersionPath, args.componentName);
    if (!(await fs.pathExists(prevRoot))) {
      throw new Error(`Previous version path does not exist: ${args.prevVersionPath}`);
    }
    const artifacts = this.emptyComponentArtifactResult();
    const rules = await readPackageFileRules(args.componentPath);
    const currentFiles = await this.findComponentFiles(args.componentPath);
    const currentRel = new Set<string>();
    let counter = 1;

    const writeUpdatePatch = async (targetPath: string, operation: PatchInfo['operation'], patchContent: string, relativePath: string) => {
      const patchFileName = `${String(counter).padStart(3, '0')}-${this.sanitizeFileName(relativePath)}.patch`;
      await fs.writeFile(path.join(args.updatePatchesDir, patchFileName), patchContent);
      artifacts.patches.push({
        file: `update/${patchFileName}`,
        target_path: targetPath,
        operation,
        description: `${operation} ${path.basename(relativePath)}`,
      });
      counter++;
    };

    for (const file of currentFiles) {
      const relativePath = path.relative(args.componentPath, file).replace(/\\/g, '/');
      currentRel.add(relativePath);
      const targetPath = `components/${args.componentName}/${relativePath}`;
      const prevFile = path.join(prevRoot, ...relativePath.split('/'));
      const raw = await fs.readFile(file);
      const explicitCopy = rules.copyFiles.has(relativePath);
      const lockFile = rules.lockFiles.has(relativePath);
      const sizeLimitExempt = rules.sizeLimitExemptFiles.has(relativePath);
      if (isCommonLockFile(relativePath) && !lockFile && !explicitCopy && !sizeLimitExempt) {
        continue;
      }
      const classified = classifyPatchSourceBuffer(raw, {
        bypassSizeLimit: lockFile || sizeLimitExempt || explicitCopy,
      });

      if (explicitCopy || classified.kind === 'binary') {
        const prevExists = await fs.pathExists(prevFile);
        if (prevExists) {
          const prevRaw = await fs.readFile(prevFile);
          if (Buffer.compare(raw, prevRaw) === 0) continue;
        }
        try {
          artifacts.copyFiles.push(await writeCopyArtifact({
            sourceFile: file,
            filesDir: args.filesDir,
            artifactRelativePath: `update/${targetPath}`,
            sourcePath: relativePath,
            targetPath,
            binary: classified.kind === 'binary',
            autoDetectedBinary: classified.kind === 'binary' && !explicitCopy,
          }));
        } catch {
          // skip unreadable binaries
        }
        continue;
      }

      if (classified.kind === 'large') {
        continue;
      }

      let fileContent = classified.content;
      if (args.cleanedFiles) {
        for (const [original, cleaned] of args.cleanedFiles.entries()) {
          if (fileContent === original) {
            fileContent = cleaned;
            break;
          }
        }
      }

      const previousContent = (await fs.pathExists(prevFile))
        ? (await fs.readFile(prevFile, 'utf8'))
        : null;
      const update = await buildFileUpdatePatch({
        targetPath,
        currentContent: fileContent,
        previousContent,
      });
      if (!update) continue;
      const operation = update.operation === 'add' ? 'create' : update.operation === 'delete' ? 'delete' : 'modify';
      await writeUpdatePatch(targetPath, operation, update.patchContent, relativePath);
    }

    const prevFiles = await this.findComponentFiles(prevRoot);
    for (const file of prevFiles) {
      const relativePath = path.relative(prevRoot, file).replace(/\\/g, '/');
      if (currentRel.has(relativePath)) continue;
      const targetPath = `components/${args.componentName}/${relativePath}`;
      try {
        const previousContent = await fs.readFile(file, 'utf8');
        const update = await buildFileUpdatePatch({
          targetPath,
          currentContent: null,
          previousContent,
        });
        if (!update) continue;
        await writeUpdatePatch(targetPath, 'delete', update.patchContent, relativePath);
      } catch {
        // prev binary-only deletes are represented by omitting the copy artifact
      }
    }

    for (const file of args.externalFiles) {
      const prevFile = path.join(prevRoot, file);
      const currentExists = await fs.pathExists(file);
      if (!currentExists) continue;
      const raw = await fs.readFile(file);
      const decoded = decodePatchSourceForPatch(raw, file);
      if (decoded === null) continue;
      const filteredCurrent = this.filterComponentLines(decoded, args.componentName);
      if (filteredCurrent.trim().length === 0) continue;
      const previousContent = (await fs.pathExists(prevFile))
        ? this.filterComponentLines(await fs.readFile(prevFile, 'utf8'), args.componentName)
        : null;
      const update = await buildFileUpdatePatch({
        targetPath: file,
        currentContent: filteredCurrent,
        previousContent,
      });
      if (!update) continue;
      const operation = update.operation === 'add' ? 'create' : update.operation === 'delete' ? 'delete' : 'modify';
      await writeUpdatePatch(file, operation, update.patchContent, file);
    }

    Logger.info(`  Generated ${artifacts.patches.length} update patches`);
    return { patches: artifacts.patches, copyFiles: artifacts.copyFiles };
  }

  /**
   * Generate patches for external files (e.g., docker-compose.yml)
   */
  private async generateExternalPatches(
    externalFiles: string[],
    componentName: string,
    patchesDir: string,
    startCounter: number
  ): Promise<PatchInfo[]> {
    if (externalFiles.length === 0) {
      return [];
    }

    const patches: PatchInfo[] = [];
    let counter = startCounter + 1;

    for (const file of externalFiles) {
      const relativePath = file; // Already relative from root
      const targetPath = relativePath;

      // @intent Only include lines with @component-include annotation
      const raw = await fs.readFile(file);
      const decoded = decodePatchSourceForPatch(raw, relativePath);
      if (decoded === null) continue;
      const content = decoded;
      const filteredContent = this.filterComponentLines(content, componentName);

      if (filteredContent.trim().length === 0) {
        Logger.warn(`  No component-specific content found in: ${file}`);
        continue;
      }

      const patchFileName = `${String(counter).padStart(3, '0')}-external-${this.sanitizeFileName(relativePath)}.patch`;
      const patchPath = path.join(patchesDir, patchFileName);

      const patch = this.createPatch(targetPath, filteredContent);
      await fs.writeFile(patchPath, patch);

      patches.push({
        file: patchFileName,
        target_path: targetPath,
        operation: 'modify',
        description: `Update ${path.basename(file)} for ${componentName}`
      });

      counter++;
    }

    if (patches.length > 0) {
      Logger.info(`  Generated ${patches.length} external patches`);
    }

    return patches;
  }

  /**
   * Filter file content to only include component-specific lines
   */
  private filterComponentLines(content: string, componentName: string): string {
    // @intent Extract lines with @component-include-{component-name} annotation
    const lines = content.split('\n');
    const annotation = `@component-include-${componentName.replace(/[^a-zA-Z0-9-]/g, '-')}`;
    
    const filtered = lines.filter(line => line.includes(annotation));
    return filtered.join('\n');
  }

  /**
   * Create git diff-style patch
   */
  private createPatch(targetPath: string, content: string): string {
    const normalizedContent = normalizeTextToLf(content);
    assertUnixScriptUsesLf(targetPath, normalizedContent);
    const lines = normalizedContent.split('\n');
    const lineCount = lines.length;
    const normalizedPath = targetPath.replace(/\\/g, '/');

    const patch = `diff --git a/${normalizedPath} b/${normalizedPath}
new file mode 100644
index 0000000..fffffff
--- /dev/null
+++ b/${normalizedPath}
@@ -0,0 +1,${lineCount} @@
${lines.map(line => '+' + line).join('\n')}
`;

    return patch;
  }

  /**
   * Find all files in component directory
   */
  private async findComponentFiles(componentPath: string): Promise<string[]> {
    return walkFilesForPatchGeneration(componentPath, componentPath);
  }

  // @intent Initialize artifact tracking so build output can report skipped and copied files.
  private emptyComponentArtifactResult(): ComponentArtifactResult {
    return {
      patches: [],
      copyFiles: [],
      autoDetectedBinaryFiles: [],
      skippedLargeFiles: [],
      skippedBinaryFiles: [],
    };
  }

  // @intent Record skipped file diagnostics with package-root context for JSON and warnings.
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

  /**
   * Sanitize filename for patch file naming
   * @intent Replace path separators and dots with dashes for cross-platform compatibility
   */
  private sanitizeFileName(filePath: string): string {
    // Replace forward slashes, backslashes, and dots with dashes
    return filePath.replace(/[\/\\\.]/g, '-');
  }

  /**
   * Create manifest.json
   */
  private async createManifest(
    packageDir: string,
    packageName: string,
    version: string,
    patches: PatchInfo[],
    copyFiles: CopyArtifactManifestEntry[] = [],
    update?: {
      fromVersion?: string;
      updatePatches?: PatchInfo[];
      updateCopyFiles?: CopyArtifactManifestEntry[];
    },
  ): Promise<string> {
    const manifest: Record<string, unknown> = {
      version: '1.0',
      package: packageName,
      package_version: version,
      patches,
      copy_files: copyFiles,
    };
    if (update) {
      if (update.fromVersion) {
        manifest.from_version = update.fromVersion;
      }
      manifest.update_patches = update.updatePatches ?? [];
      if (update.updateCopyFiles && update.updateCopyFiles.length > 0) {
        manifest.update_copy_files = update.updateCopyFiles;
      }
    }

    const manifestPath = path.join(packageDir, 'patches', 'manifest.json');
    await fs.writeJSON(manifestPath, manifest, { spaces: 2 });
    
    return manifestPath;
  }

  /**
   * Create intent.md
   */
  private async createIntent(
    packageDir: string,
    componentName: string,
    packageName: string,
    version: string,
    patchCount: number
  ): Promise<void> {
    const intent = `# Installation Intent: ${packageName} v${version}

## Purpose
Install the ${componentName} component.

## What This Installation Does
1. Creates \`components/${componentName}/\` directory with complete component structure
2. Applies ${patchCount} patches to create all component files
3. Sets up component configuration and dependencies

## Component Type
${this.guessComponentType(componentName)}

## Testing After Installation
\`\`\`bash
# Navigate to component
cd components/${componentName}

# Install dependencies (if applicable)
npm install  # or yarn, pnpm

# Run tests
npm test

# Build component
npm run build
\`\`\`

## Verification
After installation, verify:
- [ ] All files created in \`components/${componentName}/\`
- [ ] \`thonnas-package.json\` exists with correct metadata
- [ ] Dependencies installed successfully
- [ ] Component builds without errors
- [ ] Tests pass

## Next Steps
1. Review component README for usage instructions
2. Configure component-specific settings
3. Integrate with other components as needed

---
*Generated by Thonnas CLI v1.0.0*
`;

    const intentPath = path.join(packageDir, 'patches', 'intent.md');
    await fs.writeFile(intentPath, intent);
  }

  /**
   * Guess component type from name
   */
  private guessComponentType(componentName: string): string {
    if (componentName.startsWith('api-')) return 'API Component';
    if (componentName.startsWith('web-')) return 'Web Frontend Component';
    if (componentName.startsWith('mobile-')) return 'Mobile Component';
    if (componentName.startsWith('dbt-')) return 'Database Component';
    if (componentName.startsWith('cache-')) return 'Cache Component';
    if (componentName.startsWith('queue-')) return 'Queue Component';
    if (componentName.startsWith('worker-')) return 'Worker Component';
    return 'Component';
  }

  /**
   * Create package.json (npm-compatible)
   */
  private async createPackageJson(
    packageDir: string,
    componentName: string,
    packageName: string,
    version: string
  ): Promise<void> {
    const packageJson = {
      name: packageName,
      version,
      description: `Thonnas ${componentName} component`,
      main: 'thonnas-package.json',
      files: ['thonnas-package.json', 'README.md', 'patches/', 'files/'],
      thonnas: {
        type: 'component',
        manifest: './patches/manifest.json',
        intent: './patches/intent.md'
      },
      keywords: ['thonnas', 'component', componentName],
      license: 'MIT'
    };

    const packageJsonPath = path.join(packageDir, 'package.json');
    await fs.writeJSON(packageJsonPath, packageJson, { spaces: 2 });
  }

  /**
   * Copy thonnas-package.json from component
   */
  private async copyThonnasPackageJson(componentPath: string, packageDir: string): Promise<void> {
    const sourcePath = path.join(componentPath, 'thonnas-package.json');
    const destPath = path.join(packageDir, 'thonnas-package.json');
    await fs.copy(sourcePath, destPath);
  }

  /**
   * Copy README.md from component
   */
  private async copyReadme(componentPath: string, packageDir: string): Promise<void> {
    const sourcePath = path.join(componentPath, 'README.md');
    const destPath = path.join(packageDir, 'README.md');
    
    if (await fs.pathExists(sourcePath)) {
      await fs.copy(sourcePath, destPath);
    } else {
      Logger.warn('  README.md not found in component, skipping');
    }
  }

  /**
   * Create compressed tarball
   * @intent Cross-platform tarball creation with proper error handling
   */
  public async createTarball(packageDir: string, outputDir: string): Promise<string> {
    const packageName = path.basename(packageDir);
    const tarballName = `${packageName}.tgz`;

    try {
      // @intent Ensure output directory exists
      await fs.ensureDir(outputDir);

      // @intent Create tarball using tar command
      // Run tar from the parent directory, output to the specified outputDir
      // Use relative path for package dir to avoid path issues
      const normalizedPackageName = packageName.replace(/\\/g, '/');
      execSync(`tar -czf "${tarballName}" "${normalizedPackageName}/"`, {
        cwd: path.dirname(packageDir),
        stdio: 'pipe'
      });

      // @intent Move tarball to output directory if different from package parent dir
      const tempTarballPath = path.join(path.dirname(packageDir), tarballName);
      const finalTarballPath = path.join(outputDir, tarballName);
      
      if (tempTarballPath !== finalTarballPath) {
        await fs.move(tempTarballPath, finalTarballPath, { overwrite: true });
      }

      // @intent Verify tarball was created
      if (!await fs.pathExists(finalTarballPath)) {
        throw new Error(`Tarball was not created at ${finalTarballPath}`);
      }

      return finalTarballPath;
    } catch (error: any) {
      throw new Error(`Failed to create tarball: ${error.message}`);
    }
  }

  /**
   * Create metadata file with checksums
   * @intent Cross-platform checksum generation using Node.js crypto instead of shell commands
   */
  public async createMetadata(
    packageDir: string,
    tarballPath: string,
    componentName: string,
    version: string,
    patchCount: number
  ): Promise<string>;
  public async createMetadata(
    packageDir: string,
    tarballPath: string,
    componentName: string,
    packageName: string,
    version: string,
    patchCount: number,
    monetization?: Record<string, unknown>
  ): Promise<string>;
  public async createMetadata(
    packageDir: string,
    tarballPath: string,
    componentName: string,
    packageNameOrVersion: string,
    versionOrPatchCount: string | number,
    patchCount?: number,
    monetization?: Record<string, unknown>
  ): Promise<string> {
    const hasExplicitPackageName = typeof patchCount === 'number';
    const normalizedPackageName = hasExplicitPackageName
      ? packageNameOrVersion
      : requireScopedPackageName(undefined, `component "${componentName}"`);
    const normalizedVersion = hasExplicitPackageName
      ? String(versionOrPatchCount)
      : packageNameOrVersion;
    const normalizedPatchCount = hasExplicitPackageName
      ? patchCount
      : Number(versionOrPatchCount);

    // @intent Calculate checksums using Node.js crypto for cross-platform compatibility
    const fileBuffer = await fs.readFile(tarballPath);
    const sha256 = crypto.createHash('sha256').update(fileBuffer).digest('hex');
    const sha512 = crypto.createHash('sha512').update(fileBuffer).digest('hex');

    const stats = await fs.stat(tarballPath);
    const dirSize = await this.calculateDirectorySize(packageDir);

    // Create base64 integrity (npm-compatible)
    const integrityBuffer = Buffer.from(sha512, 'hex');
    const integrity = `sha512-${integrityBuffer.toString('base64')}`;

    const metadata = {
      name: normalizedPackageName,
      version: normalizedVersion,
      description: `Thonnas ${componentName} component`,
      dist: {
        tarball: path.basename(tarballPath),
        shasum: sha256,
        integrity,
        unpackedSize: dirSize,
        fileCount: await this.countFiles(packageDir),
        patchCount: normalizedPatchCount
      },
      checksums: {
        sha256,
        sha512
      },
      published: new Date().toISOString(),
      thonnas: {
        manifest: './patches/manifest.json',
        intent: './patches/intent.md',
        patches: {
          initial: './patches/initial/',
          update: './patches/update/',
          incremental: {}
        }
      },
      // @intent Optional, unvalidated monetization intent (see package-monetization-source.ts) --
      // present only when the publisher repo root's thonnas-package.json declares one; never
      // packed into the tarball (copyThonnasPackageJson only ever copies the nested manifest).
      ...(monetization !== undefined ? { monetization } : {})
    };

    const metadataPath = `${tarballPath.replace('.tgz', '')}.meta.json`;
    await fs.writeJSON(metadataPath, metadata, { spaces: 2 });

    return metadataPath;
  }

  /**
   * Calculate total size of directory
   */
  private async calculateDirectorySize(dirPath: string): Promise<number> {
    let totalSize = 0;
    const files = await this.findComponentFiles(dirPath);
    
    for (const file of files) {
      const stats = await fs.stat(file);
      totalSize += stats.size;
    }

    return totalSize;
  }

  /**
   * Count files in directory
   */
  private async countFiles(dirPath: string): Promise<number> {
    const files = await this.findComponentFiles(dirPath);
    return files.length;
  }
}


