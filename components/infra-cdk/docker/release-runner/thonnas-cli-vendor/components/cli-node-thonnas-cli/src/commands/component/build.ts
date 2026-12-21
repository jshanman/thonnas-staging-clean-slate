/**
 * Component Build Command — generate text-based dist artifacts in workspace mode.
 */

import { enforceBuildScope } from '../../lib/scope-check';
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
import { BaselineUnresolvedError } from '../../lib/errors';
import { acquire, resolveBaseline, type BaselineHandle, type BaselinePlan, type BaselineRequest } from '../../lib/prev-baseline';
// Pure helpers are imported from their own file (not the barrel) so tests can mock the barrel alone
import {
  describeBaseline,
  findBaselineFlagConflict,
  releaseBaseline,
  unscopedPackageName,
} from '../../lib/prev-baseline/command-baseline';
import * as fs from 'fs-extra';
import * as path from 'path';

export interface ComponentBuildOptions {
  noModuleRemoval?: boolean;
  aiProvider?: string;
  externalFiles?: string[];
  skipValidation?: boolean;
  /** Path to previous component checkout for the update patch set. Skips tag auto-detection. */
  prevVersion?: string;
  /** Previous release as a version or any git ref (`--prev-ref`); read from git, no checkout needed. */
  prevRef?: string;
  /** Build the create-all set only; do not auto-detect a previous release (`--no-update-set`). */
  noUpdateSet?: boolean;
}

// @intent Orchestrate component build pipeline: validate, scan, optionally AI-remove modules, generate dist artifacts
// @usecase ComponentBuild@1.0.0
export class ComponentBuildCommand extends CommandBase {
  private readonly componentPath: string;
  private readonly buildOptions: ComponentBuildOptions;
  /** Previous-release baseline for this run; released in `finally`. */
  private baseline?: BaselineHandle;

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

    // @intent Reject contradictory baseline flags before any git or filesystem work (AC-6.3)
    const flagConflict = findBaselineFlagConflict(this.buildOptions);
    if (flagConflict) {
      OutputFormatter.error(flagConflict);
      process.exitCode = 1;
      return;
    }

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

    // @intent Track success so the baseline is removed only after a good build
    let succeeded = false;
    this.baseline = undefined;
    let baselinePlan: BaselinePlan = { source: 'none' };
    let baselineRequest: BaselineRequest | undefined;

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

      // @intent Fail fast on an unresolvable previous release, before the expensive scan and AI steps (AC-6.1)
      // An unreadable thonnas-package.json keeps its existing error at Step 4 rather than becoming exit 3.
      const earlyPkg = await fs.readJson(path.join(this.componentPath, 'thonnas-package.json')).catch(() => undefined);
      if (earlyPkg && typeof earlyPkg === 'object') {
        // @intent Check the package scope before any expensive work; no default scope (AC-4.1, 4.2, 4.6)
        if (!(await enforceBuildScope(earlyPkg.name, this.componentPath, this.options.quiet))) return;
        const earlyName = earlyPkg.name as string;
        baselineRequest = {
          kind: 'component',
          buildRoot: this.componentPath,
          packageName: earlyName,
          unscopedName: unscopedPackageName(earlyName),
          currentVersion: earlyPkg.version || '0.0.1',
          prevVersionPath: this.buildOptions.prevVersion,
          prevRef: this.buildOptions.prevRef,
          noUpdateSet: this.buildOptions.noUpdateSet,
          quiet: this.options.quiet,
        };
        baselinePlan = await resolveBaseline(baselineRequest);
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
      // @intent Create the baseline snapshot only now, after every early-return step above
      if (baselineRequest) {
        this.baseline = await acquire(baselinePlan, baselineRequest);
      }
      const prevVersionPath = this.baseline?.path;
      let fromVersion: string | undefined;
      if (prevVersionPath) {
        const prevRoot = await resolvePrevComponentRoot(prevVersionPath, componentName);
        fromVersion = this.baseline?.version
          ?? await readThonnasPackageVersion(prevRoot)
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
          baseline: describeBaseline(this.baseline, fromVersion),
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
      succeeded = true;
    } catch (error: any) {
      if (error instanceof BaselineUnresolvedError) {
        // @intent Keep exit code 3 (not the generic 1) so callers can tell "no baseline" from other failures
        OutputFormatter.error(error.message);
        process.exitCode = error.exitCode;
      } else {
        OutputFormatter.error(`Component build failed: ${error.message}`);
        process.exitCode = 1;
      }
    } finally {
      const handle = this.baseline;
      this.baseline = undefined;
      await releaseBaseline(handle, succeeded);
    }
  }
}

