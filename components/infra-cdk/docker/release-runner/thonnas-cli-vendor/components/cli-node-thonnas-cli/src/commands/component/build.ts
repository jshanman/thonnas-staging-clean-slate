/**
 * Component Build Command — generate text-based dist artifacts in workspace mode.
 */

import { CommandBase } from '../../lib/command-base';
import { ConfigManager } from '../../lib/config-manager';
import { Logger } from '../../lib/logger';
import { OutputFormatter } from '../../lib/output-formatter';
import { GlobalOptions } from '../../lib/types';
import { PackageValidator } from '../../lib/package-validator';
import { ExternalReferenceFinder } from '../../lib/external-reference-finder';
import { ModuleRemover, getComponentModuleRemovalPlan } from '../../lib/module-remover';
import { PackageGenerator } from '../../lib/package-generator';
import { HostAiProvider } from '../../lib/ai-provider-host/host-ai-provider';
import { readThonnasPackageVersion, resolvePrevComponentRoot } from '../../lib/patch-diff';
import {
  INLINE_COMPONENT_BUILD_BUNDLE_REL_POSIX,
  isInlineAiProviderSpec,
  writeInlineComponentBuildModuleRemovalArtifact,
} from '../module/inline-extract-wiring';
import * as fs from 'fs-extra';
import * as path from 'path';

export interface ComponentBuildOptions {
  noModuleRemoval?: boolean;
  aiProvider?: string;
  externalFiles?: string[];
  skipValidation?: boolean;
  /** Path to previous component checkout for the update patch set. */
  prevVersion?: string;
}

// @intent Orchestrate component build pipeline: validate, scan, optionally AI-remove modules, generate dist artifacts
export class ComponentBuildCommand extends CommandBase {
  private readonly componentPath: string;
  private readonly buildOptions: ComponentBuildOptions;

  constructor(options: GlobalOptions, componentPath: string, buildOptions: ComponentBuildOptions = {}) {
    super(options);
    this.componentPath = path.resolve(process.cwd(), componentPath);
    this.buildOptions = buildOptions;
  }

  getCommandName(): string {
    return 'component build';
  }

  getTransactionId(): string {
    return `component-build-${path.basename(this.componentPath)}-${Date.now()}`;
  }

  async execute(): Promise<void> {
    await this.runPreflightChecks({
      requiresCleanGit: false,
      requiresLock: false,
      checkNodeVersion: false,
      requiresGitRepo: false,
    });

    // Step 1: Validate component path exists
    if (!(await fs.pathExists(this.componentPath))) {
      const msg = `Component path does not exist: ${this.componentPath}`;
      OutputFormatter.error(msg);
      process.exitCode = 1;
      return;
    }

    const componentName = path.basename(this.componentPath);

    if (!this.options.quiet) {
      Logger.info(`Building component: ${componentName}`);
      Logger.info(`  Path: ${this.componentPath}`);
    }

    try {
      // Step 1: Validate component (skippable with --skip-validation)
      if (!this.buildOptions.skipValidation) {
        if (!this.options.quiet) Logger.info('Step 1: Validating component...');
        const validator = new PackageValidator();
        const validation = await validator.validate(this.componentPath);
        if (validation.errors.length > 0) {
          const msg = `Component validation failed: ${validation.errors.map(e => e.message).join(', ')}`;
          OutputFormatter.error(msg);
          process.exitCode = 1;
          return;
        }
      } else {
        if (!this.options.quiet) Logger.info('Step 1: Skipping validation (--skip-validation)');
      }

      // Step 2: Scan external references
      if (!this.options.quiet) Logger.info('Step 2: Scanning external references...');
      const finder = new ExternalReferenceFinder();
      const projectRoot = await ConfigManager.getProjectRoot();
      const scanResult = await finder.findReferences(this.componentPath, componentName, projectRoot);
      let externalFiles = scanResult.found.map(r => r.file);
      if (this.buildOptions.externalFiles && this.buildOptions.externalFiles.length > 0) {
        externalFiles = [...new Set([...externalFiles, ...this.buildOptions.externalFiles])];
      }

      // Step 3: Optional AI module removal (or `--ai-provider inline` prompts)
      let cleanedFiles: Map<string, string> | undefined;
      let inlineModuleRemovalDeferred = false;
      if (!this.buildOptions.noModuleRemoval) {
        const providerString = this.buildOptions.aiProvider || this.options.aiProvider || '';

        if (isInlineAiProviderSpec(providerString)) {
          if (!this.options.quiet) Logger.info('Step 3: AI module removal (inline — deferred prompts)...');
          const plan = await getComponentModuleRemovalPlan(this.componentPath);
          if (!plan) {
            if (!this.options.quiet) {
              Logger.info('  No tm- modules / wiring metadata — nothing to defer for inline removal');
            }
          } else {
            const fileContent = await fs.readFile(plan.wiringFilePath, 'utf8');
            const ext = path.extname(plan.wiringFilePath).toLowerCase();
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
              '.dart': 'dart',
            };
            const language = languageMap[ext] || 'text';
            await writeInlineComponentBuildModuleRemovalArtifact({
              componentPath: this.componentPath,
              componentKey: componentName,
              plan,
              fileContent,
              language,
            });
            inlineModuleRemovalDeferred = true;
            if (!this.options.quiet) {
              Logger.warn(
                `Inline AI: module removal deferred — complete prompts under ${INLINE_COMPONENT_BUILD_BUNDLE_REL_POSIX}/ then re-run build or use a live provider.`,
              );
              Logger.error('');
              Logger.error(`NEXT STEPS (inline module removal): open ${INLINE_COMPONENT_BUILD_BUNDLE_REL_POSIX}/TASKS.md`);
            }
          }
        } else {
          if (!this.options.quiet) Logger.info('Step 3: AI module removal...');
          // @intent Resolve the project's host AI provider (P10b); skip removal when none
          const providerInstance = await HostAiProvider.create(projectRoot, 'module_removal');

          if (providerInstance) {
            if (!this.options.quiet) Logger.info(`  Using AI provider: ${providerInstance.name}`);
            const remover = await ModuleRemover.create(projectRoot);
            const results = await remover.removeModulesFromComponent(this.componentPath);
            if (results.length > 0) {
              cleanedFiles = new Map();
              for (const result of results) {
                cleanedFiles.set(result.originalContent, result.cleanedContent);
              }
              if (!this.options.quiet) Logger.info(`  Removed module references from ${results.length} file(s)`);
            }
          } else {
            Logger.warn(
              'No AI provider configured — skipping module removal (run `thonnas init --ai-provider-lib <key>`)',
            );
            Logger.warn('Proceed without module removal. Use --no-module-removal to suppress this warning.');
          }
        }
      } else {
        if (!this.options.quiet) Logger.info('Step 3: Module removal skipped (--no-module-removal)');
      }

      // Step 4: Generate dist artifacts
      if (!this.options.quiet) Logger.info('Step 4: Generating dist artifacts...');
      const thonnasPackagePath = path.join(this.componentPath, 'thonnas-package.json');
      const thonnasPkg = await fs.readJson(thonnasPackagePath);
      const packageName = thonnasPkg.name;
      const version = thonnasPkg.version || '0.0.1';

      const generator = new PackageGenerator();
      const prevVersionPath = this.buildOptions.prevVersion
        ? path.resolve(this.buildOptions.prevVersion)
        : undefined;
      let fromVersion: string | undefined;
      if (prevVersionPath) {
        const prevRoot = await resolvePrevComponentRoot(prevVersionPath, componentName);
        fromVersion = await readThonnasPackageVersion(prevRoot)
          ?? await readThonnasPackageVersion(prevVersionPath);
      }
      const result = await generator.generateDistArtifacts({
        componentPath: this.componentPath,
        componentName,
        packageName,
        version,
        outputDir: path.join(this.componentPath, 'dist'),
        externalFiles,
        cleanedFiles,
        prevVersionPath,
        fromVersion,
      });
      const autoDetectedBinaryFiles = result.autoDetectedBinaryFiles ?? [];
      const skippedLargeFiles = result.skippedLargeFiles ?? [];
      const skippedBinaryFiles = result.skippedBinaryFiles ?? [];

      // Success output
      if (this.options.json) {
        OutputFormatter.success('Component build complete', {
          component: componentName,
          version,
          packageDir: result.packageDir,
          manifestPath: result.manifestPath,
          patchCount: result.patchCount,
          updatePatchCount: result.updatePatchCount ?? 0,
          fromVersion,
          copyCount: result.copyCount ?? 0,
          auto_detected_binary_files: autoDetectedBinaryFiles,
          skipped_large_files: skippedLargeFiles,
          skipped_binary_files: skippedBinaryFiles,
          externalFiles: externalFiles.length,
          moduleRemoval: !this.buildOptions.noModuleRemoval,
          ...(inlineModuleRemovalDeferred
            ? {
                inline_module_removal_deferred: true,
                inline_tasks_path: path
                  .join(this.componentPath, INLINE_COMPONENT_BUILD_BUNDLE_REL_POSIX, 'TASKS.md')
                  .replace(/\\/g, '/'),
              }
            : {}),
        });
      } else if (!this.options.quiet) {
        OutputFormatter.success(`Component "${componentName}" built successfully`);
        Logger.info(`  Output: ${result.packageDir}`);
        Logger.info(`  Patches: ${result.patchCount} initial`);
        if (prevVersionPath) {
          Logger.info(`  Update patches: ${result.updatePatchCount ?? 0}` + (fromVersion ? ` (from ${fromVersion})` : ''));
        }
        Logger.info(`  Copy artifacts: ${result.copyCount ?? 0}`);
        Logger.info(`  External files: ${externalFiles.length}`);
        if (skippedLargeFiles.length > 0) {
          Logger.warn(`  Skipped large files: ${skippedLargeFiles.length}`);
        }
        if (autoDetectedBinaryFiles.length > 0) {
          Logger.warn(`  Auto-detected binary copy artifacts: ${autoDetectedBinaryFiles.length}`);
        }
        Logger.info('');
        Logger.info('Next steps:');
        Logger.info('  1. thonnas component pack <path>');
        Logger.info('  2. thonnas publish');
      }

      process.exitCode = 0;
    } catch (error: any) {
      OutputFormatter.error(`Component build failed: ${error.message}`);
      process.exitCode = 1;
    }
  }
}

