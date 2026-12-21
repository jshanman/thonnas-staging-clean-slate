/**
 * Component Install Command
 * 
 * Installs Thonnas components from local mock registry with:
 * - Dependency resolution (including one-of dependencies)
 * - SHA-512 checksum verification
 * - Patch application
 * - Installation tracking
 * - Rollback on failure
 */

import * as path from 'path';
import inquirer from 'inquirer';
import { CommandBase } from '../../lib/command-base';
import { Logger } from '../../lib/logger';
import { OutputFormatter } from '../../lib/output-formatter';
import { GlobalOptions } from '../../lib/types';
import { PackageLoader } from '../../lib/package-loader';
import { InstallationTracker } from '../../lib/installation-tracker';
import { PatchApplier, PatchApplierAIOptions } from '../../lib/patch-applier';
import { FileOperations } from '../../lib/file-operations';
import { PatchFile } from '../../lib/types/patch';
import { PackageSourceConfigManager } from '../../lib/package-source-config';
import { VersionResolver } from '../../lib/version-resolver';
import { TransactionManager } from '../../lib/transaction-manager';
import { clearDiscoverCache } from '../../lib/discover-cache';
import { installLoadedLib } from '../../lib/lib-installer';
import {
  INLINE_INSTALL_MERGE_BUNDLE_REL_POSIX,
  isInlineAiProviderSpec,
  isInlineDeferredResult,
} from '../../lib/install-inline-merge';
import {
  filterOneOfOptionsBySupportedComponents,
  findPlannedOneOfOption,
} from '../../lib/one-of-dependencies';
import { applyCopyArtifacts } from '../../lib/package-artifacts';
import { resolvePatchFilePath, selectInstallPatchSet } from '../../lib/install-patch-set';
import { computeInstallPlanOrder } from '../../lib/install-plan-order';
import { resolveStrategyRequirements } from '../../lib/strategy-resolution-cli';
import {
  createInstallGraphState,
  mergeInstallGraphByName,
  resolveInstallDependencyGraph,
  type InstallDependencyNode,
  type InstallGraphResolveState,
} from '../../lib/install-dependency-graph';
import { persistThonnasPackageLockAfterInstall } from '../../lib/thonnas-package-lock';

export interface ComponentInstallOptions extends GlobalOptions {
  yes?: boolean; // Skip prompts, use defaults
  /** When true, skip preflight (used when nested under lib install which already holds the process lock). */
  skipPreflight?: boolean;
}

type DependencyNode = InstallDependencyNode;

export class ComponentInstallCommand extends CommandBase {
  private commandOptions: ComponentInstallOptions;
  private transactionId: string;
  private packageLoader: PackageLoader;
  private tracker: InstallationTracker;
  private fileOps: FileOperations;
  private versionResolver: VersionResolver;
  private projectRoot: string;
  /** Total patches deferred to inline AI prompts across all packages this run. */
  private inlineMergeTotal = 0;
  /** Absolute path of the inline TASKS.md once any inline merge is deferred. */
  private inlineMergeTasksPath?: string;
  /** Shared constraint session so one-of walks unify with the root graph. */
  private installGraphState: InstallGraphResolveState = createInstallGraphState();

  constructor(options: ComponentInstallOptions, private args: string[]) {
    super(options);
    this.commandOptions = options;
    this.transactionId = `component-install-${Date.now()}`;
    this.projectRoot = process.cwd();
    
    // @intent Apply package source configuration from command-line flag
    if (options.useLocalPackages) {
      const localPath = typeof options.useLocalPackages === 'string' 
        ? options.useLocalPackages 
        : undefined;
      
      PackageSourceConfigManager.getInstance().useLocalPackages(localPath);
      
      const displayPath = localPath || '.thonnas/packages/mocks/@thonnas';
      Logger.info(`📦 Using local packages from: ${displayPath}\n`);
    }
    
    this.packageLoader = new PackageLoader(this.projectRoot);
    this.tracker = new InstallationTracker(this.projectRoot);
    this.fileOps = new FileOperations();
    this.versionResolver = new VersionResolver(this.projectRoot);
  }

  // @intent Patch AI tier is host-only (P10b); `--ai-provider inline` defers to host-AI prompts
  private buildAiOptions(node: DependencyNode): PatchApplierAIOptions {
    return {
      packageName: node.name,
      inline: isInlineAiProviderSpec(this.commandOptions.aiProvider),
      debug: this.commandOptions.debug,
    };
  }

  getCommandName(): string {
    return 'component:install';
  }

  getTransactionId(): string {
    return this.transactionId;
  }

  async execute(): Promise<void> {
    try {
      // Parse package spec
      if (this.args.length === 0) {
        throw new Error('Package name required. Usage: thonnas component install <package>[@version]');
      }

      const packageSpec = this.args[0];
      const { name, version } = this.parsePackageSpec(packageSpec);

      Logger.info(`Installing ${name}@${version}...\n`);
      this.installGraphState = createInstallGraphState();

      if (!this.commandOptions.skipPreflight) {
        await this.runPreflightChecks({
          requiresCleanGit: true,
          allowInitOnlyDirty: true,
          requiresLock: true,
          checkNodeVersion: true,
        });
      }

      let resolvedGraph: DependencyNode[] = [];
      await this.runWithTransaction(async (transaction) => {
        Logger.info('📊 Resolving dependencies...\n');
        const graph = await this.resolveDependencies(name, version);
        resolvedGraph = graph;

        let toInstall = await this.filterAlreadyInstalled(graph);
        if (toInstall.length === 0) {
          Logger.info(`✓ ${name}@${version} and all dependencies are already installed`);
          return;
        }

        await this.resolveOneOfDependencies(toInstall);

        // @intent Reorder mixed plans so components finish before module patching begins
        toInstall = computeInstallPlanOrder(toInstall);
        this.displayInstallationPlan(toInstall);

        let installedCount = 0;
        const installedPackages: string[] = [];

        for (let i = 0; i < toInstall.length; i++) {
          const pkg = toInstall[i];
          Logger.info(`\n[${i + 1}/${toInstall.length}] Installing ${pkg.name}@${pkg.version}...`);

          await this.installPackage(pkg, transaction);
          installedCount++;
          installedPackages.push(`${pkg.name}@${pkg.version}`);

          Logger.info(`✓ ${pkg.name}@${pkg.version} installed successfully`);
        }

        Logger.info('');
        OutputFormatter.success(`🎉 Successfully installed ${installedCount} package(s)!`);
        Logger.info('');
        Logger.info('Installed packages:');
        installedPackages.forEach((pkg) => Logger.info(`  - ${pkg}`));
        Logger.info('');
        transaction.setCommitSummary(`component install ${installedPackages.join(', ')}`);
        this.reportInlineMergeNextSteps();
        await clearDiscoverCache(this.projectRoot);
      });
      // @intent Merge the resolved component subgraph into the authored lock after a successful run
      await persistThonnasPackageLockAfterInstall({
        projectRoot: this.projectRoot,
        mode: 'merge',
        graph: resolvedGraph,
        dryRun: this.options.dryRun,
      });
      // @intent Resolve ambiguous requires_strategies now that the install graph is settled (FEAT-011).
      // Best-effort: the install itself already succeeded, so a strategy-resolution failure is
      // surfaced as a warning, not an install failure -- it never rolls back a completed install.
      if (!this.options.dryRun) {
        try {
          await resolveStrategyRequirements(this.projectRoot, { yes: this.options.yes });
        } catch (strategyError) {
          const message = strategyError instanceof Error ? strategyError.message : String(strategyError);
          Logger.warn(`Strategy resolution did not complete after install: ${message}`);
        }
      }
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      Logger.error(`Failed to install component: ${errorMessage}`);
      throw error;
    } finally {
      await this.cleanup();
    }
  }

  // @intent Tell the active AI session where deferred inline merge tasks live
  private reportInlineMergeNextSteps(): void {
    if (this.inlineMergeTotal === 0) {
      return;
    }
    const tasksPath =
      this.inlineMergeTasksPath ??
      path.join(this.projectRoot, INLINE_INSTALL_MERGE_BUNDLE_REL_POSIX, 'TASKS.md');
    Logger.warn(
      `Inline AI: ${this.inlineMergeTotal} patch(es) could not auto-apply and were deferred.`,
    );
    Logger.warn(
      `NEXT STEPS (AI session): open ${INLINE_INSTALL_MERGE_BUNDLE_REL_POSIX}/TASKS.md and complete each merge in place.`,
    );
    Logger.warn(`Tasks file: ${tasksPath.replace(/\\/g, '/')}`);
    Logger.info('');
  }

  /**
   * Parse package spec into name and version
   */
  private parsePackageSpec(spec: string): { name: string; version: string } {
    const parts = spec.split('@');

    // Handle scoped packages: @thonnas/pkg@1.0.0
    if (spec.startsWith('@')) {
      if (parts.length === 3) {
        // @thonnas/pkg@1.0.0
        return {
          name: `@${parts[1]}`,
          version: parts[2],
        };
      } else if (parts.length === 2) {
        // @thonnas/pkg (no version specified)
        return {
          name: `@${parts[1]}`,
          version: 'latest',
        };
      }
    } else {
      // Non-scoped: pkg@1.0.0
      if (parts.length === 2) {
        return {
          name: parts[0],
          version: parts[1],
        };
      } else {
        return {
          name: parts[0],
          version: 'latest',
        };
      }
    }

    throw new Error(`Invalid package spec: ${spec}`);
  }

  // @intent Resolve install graphs via shared root-only dependency helper
  private async resolveDependencies(name: string, versionRange: string, depth: number = 0): Promise<DependencyNode[]> {
    return resolveInstallDependencyGraph(name, versionRange, {
      packageLoader: this.packageLoader,
      versionResolver: this.versionResolver,
      depth,
      state: this.installGraphState,
    });
  }

  /**
   * Filter out already installed packages
   */
  private async filterAlreadyInstalled(graph: DependencyNode[]): Promise<DependencyNode[]> {
    const toInstall: DependencyNode[] = [];

    for (const node of graph) {
      const isInstalled = await this.tracker.isInstalled(node.name, node.version);

      if (isInstalled) {
        Logger.verbose(`✓ ${node.name}@${node.version} already installed (skipping)`);
      } else {
        toInstall.push(node);
      }
    }

    return toInstall;
  }

  /**
   * Resolve one-of dependencies (prompt user or auto-detect)
   */
  private async resolveOneOfDependencies(nodes: DependencyNode[]): Promise<void> {
    for (const node of nodes) {
      if (!node.oneOfChoices || node.oneOfChoices.length === 0) {
        continue;
      }

      node.resolvedOneOf = {};
      const loaded = await this.packageLoader.loadPackage(node.name, node.version);

      for (const { group, options, versions } of node.oneOfChoices) {
        const scopedOptions = filterOneOfOptionsBySupportedComponents(loaded, options);
        if (scopedOptions.length === 0) {
          Logger.warn(`Package ${node.name}@${node.version} has empty dependencies-one-of group "${group}"; skipping.`);
          continue;
        }

        const installedOption = await this.tracker.findInstalledOption(scopedOptions);

        if (installedOption) {
          Logger.info(`  ${group}: Using ${installedOption} (already installed)`);
          node.resolvedOneOf[group] = installedOption;
          continue;
        }

        const plannedOption = findPlannedOneOfOption(scopedOptions, nodes);

        if (plannedOption) {
          const aliasNote = plannedOption.choice === plannedOption.requestedOption
            ? ''
            : ` (satisfies ${plannedOption.requestedOption})`;
          Logger.info(`  ${group}: Using ${plannedOption.choice}${aliasNote} (will be installed)`);
          node.resolvedOneOf[group] = plannedOption.choice;
          continue;
        }

        const versionRangeFor = (choice: string) => versions?.[choice] ?? 'latest';

        if (this.commandOptions.yes) {
          const choice = scopedOptions[0];
          Logger.info(`  ${group}: Auto-selected ${choice} (--yes mode)`);
          node.resolvedOneOf[group] = choice;

          const chosenGraph = await this.resolveDependencies(choice, versionRangeFor(choice), node.depth + 1);
          const filtered = await this.filterAlreadyInstalled(chosenGraph);
          this.insertOneOfDependenciesBeforeNode(nodes, node, filtered);
        } else {
          const answer = await inquirer.prompt([
            {
              type: 'list',
              name: 'choice',
              message: `Package ${node.name} requires one of (${group}):`,
              choices: scopedOptions,
            },
          ]);

          const choice = answer.choice as string;
          Logger.info(`  ${group}: Selected ${choice}`);
          node.resolvedOneOf[group] = choice;

          const chosenGraph = await this.resolveDependencies(choice, versionRangeFor(choice), node.depth + 1);
          const filtered = await this.filterAlreadyInstalled(chosenGraph);
          this.insertOneOfDependenciesBeforeNode(nodes, node, filtered);
        }
      }
    }
  }

  private insertOneOfDependenciesBeforeNode(
    nodes: DependencyNode[],
    requestingNode: DependencyNode,
    additions: DependencyNode[],
  ): void {
    mergeInstallGraphByName(nodes, additions, requestingNode);
  }

  /**
   * Display installation plan
   */
  private displayInstallationPlan(nodes: DependencyNode[]): void {
    Logger.info(`\n📦 Installation plan (${nodes.length} package(s)):\n`);

    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i];
      const indent = '  '.repeat(node.depth);
      Logger.info(`  ${i + 1}. ${indent}${node.name}@${node.version}`);

      if (node.oneOfChoices && node.resolvedOneOf) {
        for (const { group } of node.oneOfChoices) {
          const choice = node.resolvedOneOf[group];
          Logger.info(`     ${indent}└─ ${group}: ${choice}`);
        }
      }
    }

    Logger.info('');
  }

  /**
   * Install a single package
   */
  private async installPackage(
    node: DependencyNode,
    transaction: TransactionManager
  ): Promise<void> {
    // 1. Load package (includes checksum verification)
    const loaded = await this.packageLoader.loadPackage(node.name, node.version);

    if (loaded.thonnasPackage.thonnas?.package_type === 'lib') {
      await installLoadedLib(loaded, {
        projectRoot: this.projectRoot,
        updateRootDependency: node.depth === 0,
        replaceDevLink: this.options.replaceDevLink === true,
      });
      await this.tracker.recordInstallation({
        name: node.name,
        version: node.version,
        installedAt: new Date().toISOString(),
        dependencies: node.dependencies,
        'dependencies-one-of': node['dependencies-one-of'],
        resolvedOneOf: node.resolvedOneOf,
      });
      return;
    }

    const installed = await this.tracker.getInstalled(node.name);
    const selected = selectInstallPatchSet({
      packageName: node.name,
      packageVersion: node.version,
      manifest: loaded.manifest,
      installedVersion: installed?.version ?? null,
    });

    // 2. Apply patches
    const patchContents = new Map<string, string>();

    // @intent Convert manifest patches to PatchFile format for PatchApplier
    const patchFiles: PatchFile[] = selected.patches.map((patch) => ({
      patch_file: patch.file,
      target_path: patch.target_path,
      operation: patch.operation as 'create' | 'modify' | 'delete',
      lock_file: patch.lock_file,
      special: patch.special,
      description: patch.description,
      confidence: 0.9,
    }));

    // Read patch contents
    for (const patch of selected.patches) {
      const patchPath = resolvePatchFilePath(loaded.extractedPath, patch.file);
      const content = await this.fileOps.readFile(patchPath);
      patchContents.set(patch.file, content);
    }

    const intentPath = path.join(loaded.extractedPath, 'patches', 'intent.md');
    const intent = await this.fileOps.readFile(intentPath);

    const patchTargets = patchFiles.map((patch) => patch.target_path);

    const applier = new PatchApplier(
      this.projectRoot,
      this.commandOptions.verbose,
      this.buildAiOptions(node),
    );
    const patchResults =
      (await transaction.recordOperation(
      {
        step: `apply_patches:${node.name}`,
        type: 'patch',
        target: node.name,
        package: node.name,
        files: patchTargets,
      },
      async () => applier.applyPatches(patchFiles, patchContents, intent),
      )) || [];

    if (applier.inlineMergeDeferred > 0) {
      this.inlineMergeTotal += applier.inlineMergeDeferred;
      this.inlineMergeTasksPath = applier.inlineMergeTasksPath;
    }

    const failed = patchResults.filter((result) => result.status === 'failed');
    if (failed.length > 0) {
      const fileList = failed.map((result) => result.file_path).join(', ');
      throw new Error(
        `Failed to apply ${failed.length} patch(es) for ${node.name}: ${fileList}`
      );
    }

    // @intent Inline-deferred requires_ai is handed to the AI session, not a hard failure
    const requiresManualMerge = patchResults.filter(
      (result) =>
        (result.status === 'requires_ai' && !isInlineDeferredResult(result)) ||
        result.status === 'conflict',
    );
    if (requiresManualMerge.length > 0) {
      const files = requiresManualMerge.map((result) => result.file_path).join(', ');
      throw new Error(
        `Patch application for ${node.name} requires manual intervention (${files}). Transaction aborted.`
      );
    }

    const copyFiles = selected.copyFiles;
    if (copyFiles.length > 0) {
      const copyTargets = copyFiles.map((copyFile) => copyFile.target_path);
      const copyResults =
        (await transaction.recordOperation(
          {
            step: `copy_artifacts:${node.name}`,
            type: 'copy',
            target: node.name,
            package: node.name,
            files: copyTargets,
          },
          async () => applyCopyArtifacts({
            projectRoot: this.projectRoot,
            packageRoot: loaded.extractedPath,
            copyFiles,
          }),
        )) || [];
      const copyFailed = copyResults.filter((result) => !result.success);
      if (copyFailed.length > 0) {
        const fileList = copyFailed.map((result) => `${result.file_path}: ${result.error}`).join(', ');
        throw new Error(`Failed to copy ${copyFailed.length} artifact(s) for ${node.name}: ${fileList}`);
      }
      Logger.info(`  Copied files: ${copyResults.length}`);
    }

    const manifestPath = path.join(this.projectRoot, '.thonnas', 'installed-packages.json');
    await transaction.recordOperation(
      {
        step: `track_installation:${node.name}`,
        type: 'state',
        target: manifestPath,
        package: node.name,
        files: [path.relative(this.projectRoot, manifestPath)],
      },
      async () => {
        await this.tracker.recordInstallation({
          name: node.name,
          version: node.version,
          installedAt: new Date().toISOString(),
          dependencies: node.dependencies,
          'dependencies-one-of': node['dependencies-one-of'],
          resolvedOneOf: node.resolvedOneOf,
        });
      }
    );
  }
}


