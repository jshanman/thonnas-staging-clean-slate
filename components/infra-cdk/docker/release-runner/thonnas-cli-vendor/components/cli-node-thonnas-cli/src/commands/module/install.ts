/**
 * Module Install Command
 * 
 * Installs Thonnas modules into existing components with:
 * - Component compatibility checking
 * - Dependency resolution (including one-of dependencies)
 * - SHA-512 checksum verification
 * - Module file installation into component directories
 * - Wiring patch application to integrate module
 * - Installation tracking
 * - Rollback on failure
 */

import * as path from 'path';
import * as fs from 'fs-extra';
import inquirer from 'inquirer';
import { CommandBase } from '../../lib/command-base';
import { Logger } from '../../lib/logger';
import { OutputFormatter } from '../../lib/output-formatter';
import { GlobalOptions } from '../../lib/types';
import { PackageLoader } from '../../lib/package-loader';
import { InstallationTracker } from '../../lib/installation-tracker';
import { PatchApplier } from '../../lib/patch-applier';
import { FileOperations } from '../../lib/file-operations';
import { PatchFile, PatchApplicationResult } from '../../lib/types/patch';
import { PackageSourceConfigManager } from '../../lib/package-source-config';
import { VersionResolver } from '../../lib/version-resolver';
import { isDirectoryOrSymlinkToDir } from '../../lib/discovery';
import { ComponentListCommand } from '../component/list';
import { HostPatchMerger } from '../../lib/ai-provider-host/host-merge';
import { parseCliAiProviderSpec } from '../../lib/ai-provider-host/cli-provider-spec';
import { clearDiscoverCache } from '../../lib/discover-cache';
import { setDidEmitJson } from '../../lib/cli-output-options';
import { TransactionManager } from '../../lib/transaction-manager';
import { installLoadedLib } from '../../lib/lib-installer';
import {
  filterOneOfOptionsBySupportedComponents,
  findPlannedOneOfOption,
} from '../../lib/one-of-dependencies';
import { CopyArtifactManifestEntry, applyCopyArtifacts } from '../../lib/package-artifacts';
import {
  isCreatePatchContent,
  normalizeModulePatchOperation,
  rewriteModulePatchContentToProjectRoot,
  rewritePatchContentToTargetPath,
  toProjectRootModulePatchPath,
} from '../../lib/module-patch-paths';
import { resolveEffectiveWiringPaths } from '../../lib/resolve-effective-wiring-paths';
import { isInlineAiProviderSpec } from '../../lib/install-inline-merge';
import {
  INLINE_MODULE_INSTALL_BUNDLE_REL_POSIX,
  writeModuleInstallInlineMergeArtifact,
} from '../../lib/module-install-inline';
import {
  serializePatchResultsForJson,
  legacyPatchMergeVerifyFromResults,
} from '../../lib/patch-result-json';
import { computeInstallPlanOrder } from '../../lib/install-plan-order';
import {
  createInstallGraphState,
  mergeInstallGraphByName,
  resolveInstallDependencyGraph,
  resolveInstallDependencyGraphs,
  type InstallDependencyNode,
  type InstallGraphResolveState,
} from '../../lib/install-dependency-graph';
import { persistThonnasPackageLockAfterInstall } from '../../lib/thonnas-package-lock';
import { resolveStrategyRequirements } from '../../lib/strategy-resolution-cli';
import { resolvePatchFilePath, selectInstallPatchSet } from '../../lib/install-patch-set';
import {
  resolveInstallPlanComponentKeys,
  resolveModulePatchComponentKey,
} from '../../lib/module-component-availability';
import {
  listModuleHostComponentKeys,
  readSelectedHostNestedManifest,
} from '../../lib/module-nested-manifest';

export interface ModuleInstallOptions extends GlobalOptions {
  yes?: boolean; // Skip prompts, use defaults
  aiProvider?: string; // AI provider for patch merging (cursor, ollama, claude, etc.)
  useAiMerge?: boolean; // Enable AI-assisted patch merging for failed patches
  skipAiValidation?: boolean; // Skip Tier 4 AI validation (faster/cheaper, but less reliable)
  /** When true, skip preflight (nested under lib install which already holds the process lock). */
  skipPreflight?: boolean;
}

type DependencyNode = InstallDependencyNode;

interface InstalledComponent {
  name: string;
  path: string;
  thonnasPackage: any;
  modulePath?: string;
  wiringFile?: string;
  wiringPaths?: string[];
  filesRequiringManualIntervention?: Array<{
    path: string;
    reason: 'requires_ai' | 'conflict' | 'ai_merge_failed';
    error?: string;
  }>;
}

export class ModuleInstallCommand extends CommandBase {
  private commandOptions: ModuleInstallOptions;
  private transactionId: string;
  private packageLoader: PackageLoader;
  private tracker: InstallationTracker;
  private fileOps: FileOperations;
  private versionResolver: VersionResolver;
  private projectRoot: string;
  /** Total wiring patches deferred to inline AI prompts across this run. */
  private inlineMergeTotal = 0;
  /** Absolute path of the inline TASKS.md once any merge is deferred. */
  private inlineMergeTasksPath?: string;
  /** Shared constraint session so one-of walks unify with the root graph. */
  private installGraphState: InstallGraphResolveState = createInstallGraphState();
  /** Patch apply rows for --json patch_results (ai-merge only). */
  private moduleInstallPatchResults: PatchApplicationResult[] = [];

  constructor(options: ModuleInstallOptions, private args: string[]) {
    super(options);
    this.commandOptions = options;
    this.transactionId = `module-install-${Date.now()}`;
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

  getCommandName(): string {
    return 'module:install';
  }

  getTransactionId(): string {
    return this.transactionId;
  }

  async execute(): Promise<void> {
    try {
      // Parse package spec
      if (this.args.length === 0) {
        throw new Error('Package name required. Usage: thonnas module install <package>[@version]');
      }

      const packageSpec = this.args[0];
      const { name, version } = this.parsePackageSpec(packageSpec);

      Logger.info(`Installing module ${name}@${version}...\n`);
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
      Logger.info('🔍 Discovering installed components...\n');
      let components = await this.discoverInstalledComponents();
      
      if (components.length === 0) {
          throw new Error(
            'No components installed. Install components first with: thonnas component install <component>'
          );
      }

      Logger.info(`Found ${components.length} installed component(s):\n`);
      components.forEach((comp) => Logger.info(`  - ${comp.name} (${comp.path})`));
      Logger.info('');

      Logger.info('📊 Resolving dependencies...\n');
      const graph = await this.resolveDependencies(name, version);
      resolvedGraph = graph;

      let toInstall = await this.filterAlreadyInstalled(graph, components);
      if (toInstall.length === 0) {
        Logger.info(`✓ ${name}@${version} and all dependencies are already installed`);
        return;
      }

      await this.resolveOneOfDependencies(toInstall);
      await this.resolveNestedHostDependencies(toInstall);
      // @intent Reorder mixed plans so component dependencies land before module patches
      toInstall = computeInstallPlanOrder(toInstall);
      this.displayInstallationPlan(toInstall);

      let installedCount = 0;
      const installedPackages: string[] = [];
      const allFilesRequiringIntervention: Array<{
        package: string;
        component: string;
        files: Array<{ path: string; reason: string; error?: string }>;
      }> = [];

        for (let i = 0; i < toInstall.length; i++) {
          const pkg = toInstall[i];
          Logger.info(`\n[${i + 1}/${toInstall.length}] Installing ${pkg.name}@${pkg.version}...`);

          const filesNeedingIntervention = pkg.packageType === 'component'
            ? await this.installComponentDependency(pkg, transaction)
            : await this.installModule(pkg, components, transaction);
          installedCount++;
          installedPackages.push(`${pkg.name}@${pkg.version}`);

          if (pkg.packageType === 'component') {
            // @intent Refresh component discovery so later module patches see new targets
            components = await this.discoverInstalledComponents();
          }
          
          if (filesNeedingIntervention.length > 0) {
            allFilesRequiringIntervention.push(...filesNeedingIntervention);
          }

          Logger.info(`✓ ${pkg.name}@${pkg.version} installed successfully`);
        }

        if (allFilesRequiringIntervention.length > 0) {
          Logger.info('');
          Logger.warn('⚠️  Installation completed with warnings:');
          Logger.info('');
          Logger.warn('The following files require manual intervention:');
          Logger.info('');
          
          allFilesRequiringIntervention.forEach(({ package: pkg, component, files }) => {
            Logger.warn(`  ${pkg} in ${component}:`);
            files.forEach(({ path: filePath, reason, error }) => {
              Logger.warn(`    - ${filePath}`);
              Logger.warn(`      Reason: ${reason}`);
              if (error) {
                Logger.warn(`      Details: ${error}`);
              }
            });
            Logger.info('');
          });
          
          Logger.warn('Please manually update the files listed above or use AI-assisted merging (Phase 6).');
          Logger.info('');
        }

        Logger.info('');
        if (allFilesRequiringIntervention.length === 0) {
          Logger.success(`🎉 Successfully installed ${installedCount} module(s)!`);
        } else {
          Logger.warn(
            `⚠️  Installed ${installedCount} module(s) with warnings - ${allFilesRequiringIntervention.length} file(s) require manual intervention`
          );
        }
        if (this.options.json) {
          setDidEmitJson();
          const patchResultsJson = serializePatchResultsForJson(this.moduleInstallPatchResults);
          const legacyVerify = legacyPatchMergeVerifyFromResults(patchResultsJson);
          console.log(
            JSON.stringify({
              ok: allFilesRequiringIntervention.length === 0,
              installed: installedPackages,
              count: installedCount,
              ...(patchResultsJson.length > 0 ? { patch_results: patchResultsJson } : {}),
              ...(legacyVerify.length > 0 ? { patch_merge_verify: legacyVerify } : {}),
              ...(this.inlineMergeTotal > 0
                ? {
                    inline_merge_deferred: this.inlineMergeTotal,
                    inline_merge_tasks_path: (
                      this.inlineMergeTasksPath ??
                      path.join(this.projectRoot, INLINE_MODULE_INSTALL_BUNDLE_REL_POSIX, 'TASKS.md')
                    ).replace(/\\/g, '/'),
                  }
                : {}),
              ...(allFilesRequiringIntervention.length > 0
                ? { files_requiring_intervention: allFilesRequiringIntervention }
                : {}),
            }),
          );
        } else {
        Logger.info('');
        Logger.info('Installed modules:');
        installedPackages.forEach((pkg) => Logger.info(`  - ${pkg}`));
        Logger.info('');
        }
        transaction.setCommitSummary(`module install ${installedPackages.join(', ')}`);
        this.reportInlineMergeNextSteps();
        await clearDiscoverCache(this.projectRoot);
      });
      // @intent Merge the resolved module subgraph into the authored lock after a successful run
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
      Logger.error(`Failed to install module: ${errorMessage}`);
      throw error;
    } finally {
      await this.cleanup();
    }
  }

  /**
   * Discover installed components in the project
   */
  private async discoverInstalledComponents(): Promise<InstalledComponent[]> {
    const components: InstalledComponent[] = [];
    
    // @intent Search for thonnas-package.json files in component directories
    // We need to find actual file paths, not just package names
    const componentsDir = path.join(this.projectRoot, 'components');
    
    if (!await fs.pathExists(componentsDir)) {
      return components;
    }
    
    const entries = await fs.readdir(componentsDir, { withFileTypes: true });

    for (const entry of entries) {
      const componentPath = path.join(componentsDir, entry.name);
      if (!(await isDirectoryOrSymlinkToDir(componentPath))) continue;
      const thonnasPackagePath = path.join(componentPath, 'thonnas-package.json');
      
      if (await fs.pathExists(thonnasPackagePath)) {
        try {
          const thonnasPackage = await fs.readJson(thonnasPackagePath);
          const thonnasSection = thonnasPackage.thonnas || thonnasPackage;
          
          // Only include component packages (not modules)
          if (thonnasSection.package_type === 'component') {
            const wiringResolution = await resolveEffectiveWiringPaths(componentPath, thonnasSection);
            components.push({
              name: entry.name, // Use directory name (e.g., "api-nest")
              path: componentPath,
              thonnasPackage,
              modulePath: thonnasSection.module_path,
              wiringFile: thonnasSection.wiring_file,
              wiringPaths: wiringResolution.wiringPaths,
            });
          }
        } catch (error) {
          Logger.debug(`Failed to parse ${thonnasPackagePath}: ${(error as Error).message}`);
        }
      }
    }
    
    return components;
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
   * Filter out already installed packages.
   *
   * @intent A module's project-wide "installed" record (`tracker.isInstalled`) only means it was
   * applied to whichever components were compatible AT THE TIME it was installed. If a component
   * compatible with this module is added to the project later (e.g. tm-mqtt installed when only
   * api-go existed, web-angular added afterward), that component never retroactively receives the
   * module -- re-running `module install` is a complete no-op for it, even though it's missing
   * from a component it's supposed to cover. Re-check per-component coverage (component's own
   * thonnas-package.json `installed_modules` list) before skipping a module as fully installed.
   */
  private async filterAlreadyInstalled(
    graph: DependencyNode[],
    components?: InstalledComponent[],
  ): Promise<DependencyNode[]> {
    const filtered: DependencyNode[] = [];
    let resolvedComponents: InstalledComponent[] | undefined = components;

    for (const node of graph) {
      const installed = await this.tracker.isInstalled(node.name, node.version);
      if (!installed) {
        filtered.push(node);
        continue;
      }
      resolvedComponents ??= await this.discoverInstalledComponents();
      const fullyApplied = await this.isModuleFullyAppliedToCompatibleComponents(node, resolvedComponents);
      if (fullyApplied) {
        Logger.verbose(`Skipping ${node.name}@${node.version} (already installed)`);
      } else {
        Logger.verbose(
          `${node.name}@${node.version} is installed but missing from a newly-compatible component; re-running`,
        );
        filtered.push(node);
      }
    }

    return filtered;
  }

  // @intent Modules only: is this module already applied to every component it's currently
  // compatible with? Components/libs keep the simple name+version check (installModule's own
  // "lib" branch and installComponentDependency don't have a notion of partial component
  // coverage, so there's nothing further to re-check for them).
  private async isModuleFullyAppliedToCompatibleComponents(
    node: DependencyNode,
    components: InstalledComponent[],
  ): Promise<boolean> {
    const loaded = await this.packageLoader.loadPackage(node.name, node.version);
    if (loaded.thonnasPackage.thonnas?.package_type !== 'module') {
      return true;
    }
    const compatibleComponents = await this.findCompatibleComponents(loaded, components);
    return compatibleComponents.every((component) => this.isModuleAppliedToComponent(component, node.name));
  }

  private isModuleAppliedToComponent(component: InstalledComponent, moduleName: string): boolean {
    try {
      const packageJson = fs.readJsonSync(path.join(component.path, 'thonnas-package.json'));
      const thonnasSection = packageJson.thonnas ?? packageJson;
      return Array.isArray(thonnasSection.installed_modules) && thonnasSection.installed_modules.includes(moduleName);
    } catch {
      return false;
    }
  }

  /**
   * Resolve one-of dependencies interactively
   */
  private async resolveOneOfDependencies(nodes: DependencyNode[]): Promise<void> {
    for (const node of nodes) {
      if (!node.oneOfChoices || node.oneOfChoices.length === 0) {
        continue;
      }

      Logger.info(`\n${node.name}@${node.version} has one-of dependencies:\n`);
      node.resolvedOneOf = {};
      const loaded = await this.packageLoader.loadPackage(node.name, node.version);

      for (const { group, options, versions } of node.oneOfChoices) {
        const scopedOptions = filterOneOfOptionsBySupportedComponents(loaded, options);
        if (scopedOptions.length === 0) {
          Logger.warn(`Package ${node.name}@${node.version} has empty dependencies-one-of group "${group}"; skipping.`);
          continue;
        }

        Logger.info(`  ${group}:`);
        scopedOptions.forEach((opt) => Logger.info(`    - ${opt}`));

        const installedOption = await this.tracker.findInstalledOption(scopedOptions);
        if (installedOption) {
          Logger.info(`  ${group}: Using ${installedOption} (already installed)`);
          node.resolvedOneOf[group] = installedOption;
          continue;
        }

        const plannedOption = findPlannedOneOfOption(scopedOptions, nodes);
        if (plannedOption) {
          Logger.info(`  ${group}: Using ${plannedOption.choice} (will be installed)`);
          node.resolvedOneOf[group] = plannedOption.choice;
          continue;
        }

        const versionRangeFor = (choice: string) => versions?.[choice] ?? 'latest';
        let choice: string;
        if (this.commandOptions.yes) {
          choice = scopedOptions[0];
          Logger.info(`  Auto-selected: ${choice}`);
          node.resolvedOneOf[group] = choice;
        } else {
          const answer = await inquirer.prompt([
            {
              type: 'list',
              name: 'choice',
              message: `Select ${group}:`,
              choices: scopedOptions,
            },
          ]);

          choice = answer.choice as string;
          Logger.info(`  ${group}: Selected ${choice}`);
          node.resolvedOneOf[group] = choice;
        }

        const chosenGraph = await this.resolveDependencies(choice, versionRangeFor(choice), node.depth + 1);
        const filtered = await this.filterAlreadyInstalled(chosenGraph);
        this.insertOneOfDependenciesBeforeNode(nodes, node, filtered);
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

  // @intent Pull a selected host's nested thonnas-package.json deps into the same install graph.
  // Runs after resolveOneOfDependencies so a first-time one-of-picked host is already in `nodes`
  // (and therefore counted as "available") before this looks for its nested manifest entry.
  private async resolveNestedHostDependencies(nodes: DependencyNode[]): Promise<void> {
    const availableHostKeys = await resolveInstallPlanComponentKeys(nodes, this.projectRoot);

    for (const node of nodes) {
      if (node.packageType !== 'module') {
        continue;
      }

      const loaded = await this.packageLoader.loadPackage(node.name, node.version);
      if (loaded.thonnasPackage.thonnas?.package_type === 'lib') {
        continue;
      }

      const hostKeys = await listModuleHostComponentKeys(loaded);
      const selectedHosts = hostKeys.filter((key) => availableHostKeys.has(key));

      for (const hostKey of selectedHosts) {
        const nested = await readSelectedHostNestedManifest(loaded, hostKey);
        if (!nested || Object.keys(nested.dependencies).length === 0) {
          continue;
        }

        Logger.verbose(
          `${node.name}@${node.version}: pulling ${Object.keys(nested.dependencies).length} ` +
            `dependenc(y/ies) declared by its ${hostKey} nested manifest`,
        );

        const roots = Object.entries(nested.dependencies).map(([depName, versionRange]) => ({
          name: depName,
          versionRange,
        }));
        const subgraph = await resolveInstallDependencyGraphs(roots, {
          packageLoader: this.packageLoader,
          versionResolver: this.versionResolver,
          depth: node.depth + 1,
          state: this.installGraphState,
        });
        const filtered = await this.filterAlreadyInstalled(subgraph);
        mergeInstallGraphByName(nodes, filtered, node);
      }
    }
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

  // @intent Install component dependencies during module flows before module patching
  private async installComponentDependency(
    node: DependencyNode,
    transaction: TransactionManager,
  ): Promise<Array<{ package: string; component: string; files: Array<{ path: string; reason: string; error?: string }> }>> {
    const loaded = await this.packageLoader.loadPackage(node.name, node.version);
    const installed = await this.tracker.getInstalled(node.name);
    const selected = selectInstallPatchSet({
      packageName: node.name,
      packageVersion: node.version,
      manifest: loaded.manifest,
      installedVersion: installed?.version ?? null,
    });
    const patchContents = new Map<string, string>();

    const patchFiles: PatchFile[] = selected.patches.map((patch: any) => ({
      patch_file: patch.file,
      target_path: patch.target_path,
      operation: patch.operation as 'create' | 'modify' | 'delete',
      lock_file: patch.lock_file,
      special: patch.special,
      description: patch.description,
      confidence: 0.9,
    }));

    for (const patch of selected.patches) {
      const patchPath = resolvePatchFilePath(loaded.extractedPath, patch.file);
      const content = await this.fileOps.readFile(patchPath);
      patchContents.set(patch.file, content);
    }

    const intentPath = path.join(loaded.extractedPath, 'patches', 'intent.md');
    const intent = await this.fileOps.readFile(intentPath);
    const patchTargets = patchFiles.map((patch) => patch.target_path);

    const patchResults =
      (await transaction.recordOperation(
        {
          step: `apply_component_patches:${node.name}`,
          type: 'patch',
          target: node.name,
          package: node.name,
          files: patchTargets,
        },
        async () => {
          const applier = new PatchApplier(this.projectRoot, this.commandOptions.verbose, {
            disableHostMerge: true,
            packageName: node.name,
            debug: this.commandOptions.debug,
          });
          return applier.applyPatches(patchFiles, patchContents, intent);
        },
      )) || [];

    const unresolved = patchResults.filter(
      (result) =>
        result.status === 'failed'
        || result.status === 'requires_ai'
        || result.status === 'conflict'
        || result.status === 'ai_merge_failed',
    );
    if (unresolved.length > 0) {
      const files = unresolved.map((result) => result.file_path).join(', ');
      throw new Error(`Failed to install component dependency ${node.name}: ${files}`);
    }

    const copyFiles = selected.copyFiles;
    if (copyFiles.length > 0) {
      const copyTargets = copyFiles.map((copyFile: CopyArtifactManifestEntry) => copyFile.target_path);
      const copyResults =
        (await transaction.recordOperation(
          {
            step: `copy_component_artifacts:${node.name}`,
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
      const failedCopies = copyResults.filter((result) => !result.success);
      if (failedCopies.length > 0) {
        const fileList = failedCopies.map((result) => `${result.file_path}: ${result.error}`).join(', ');
        throw new Error(`Failed to copy ${failedCopies.length} artifact(s) for ${node.name}: ${fileList}`);
      }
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
      },
    );

    return [];
  }

  /**
   * Install a single module
   */
  private async installModule(
    node: DependencyNode,
    components: InstalledComponent[],
    transaction: TransactionManager
  ): Promise<Array<{ package: string; component: string; files: Array<{ path: string; reason: string; error?: string }> }>> {
    // 1. Load module package (includes checksum verification)
    const loaded = await this.packageLoader.loadPackage(node.name, node.version);

    if (loaded.thonnasPackage.thonnas?.package_type === 'lib') {
      await installLoadedLib(loaded, {
        projectRoot: this.projectRoot,
        updateRootDependency: node.depth === 0,
      });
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
          });
        }
      );
      return [];
    }

    // @intent Check which components this module is compatible with
    const compatibleComponents = await this.findCompatibleComponents(loaded, components);

    if (compatibleComponents.length === 0) {
      throw new Error(`Module ${node.name} is not compatible with any installed components`);
    }

    Logger.info(`  Compatible with ${compatibleComponents.length} component(s): ${compatibleComponents.map((c) => c.name).join(', ')}`);

    // @intent Re-running install (e.g. a newly-compatible component was added since this module
    // was last installed) must not re-patch components that already have it -- "create" patches
    // would just conflict against files that already exist there.
    const targetComponents = compatibleComponents.filter(
      (component) => !this.isModuleAppliedToComponent(component, node.name),
    );
    if (targetComponents.length === 0) {
      Logger.info(`  Already applied to all ${compatibleComponents.length} compatible component(s)`);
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
          });
        },
      );
      return [];
    }
    if (targetComponents.length < compatibleComponents.length) {
      Logger.info(
        `  Applying to ${targetComponents.length} newly-compatible component(s): ` +
          `${targetComponents.map((c) => c.name).join(', ')}`,
      );
    }

    const installed = await this.tracker.getInstalled(node.name);
    const selected = selectInstallPatchSet({
      packageName: node.name,
      packageVersion: node.version,
      manifest: loaded.manifest,
      installedVersion: installed?.version ?? null,
    });

    // @intent There's no per-component version tracking (installed_modules is just a name list),
    // only the project-wide tracker's. When some but not all compatible components already have
    // this module, selectInstallPatchSet's initial-vs-update choice was made against the SAME
    // tracked version as before -- e.g. "update, 0 patches" when the version hasn't changed at
    // all -- which is correct for the components that already have it, but wrong for the ones
    // that don't: from a newly-compatible component's own perspective, it has never received ANY
    // version of this module, so it always needs the full initial set, not whatever the project-
    // wide version comparison decided.
    const isPartialTopUp = targetComponents.length < compatibleComponents.length;
    const targetPatches = isPartialTopUp ? loaded.manifest.patches ?? [] : selected.patches;
    const targetCopyFiles = isPartialTopUp ? loaded.manifest.copy_files ?? [] : selected.copyFiles;

    // 2. Group patches by component
    const patchesByComponent = this.groupPatchesByComponent(targetPatches, targetComponents, loaded);
    const copiesByComponent = this.groupCopyFilesByComponent(targetCopyFiles, targetComponents);

    // @intent Track files requiring manual intervention across all components
    const filesRequiringIntervention: Array<{
      package: string;
      component: string;
      files: Array<{ path: string; reason: string; error?: string }>;
    }> = [];

    // 3. Install module into each newly-compatible component
    for (const component of targetComponents) {
      Logger.info(`  Installing into ${component.name}...`);

      const componentPatches = patchesByComponent.get(component.name) || [];
      const componentCopies = copiesByComponent.get(component.name) || [];
      
      if (componentPatches.length === 0 && componentCopies.length === 0) {
        Logger.warn(`  No artifacts found for ${component.name}, skipping`);
        continue;
      }

      // @intent Apply module patches to this component
      await this.installModuleIntoComponent(loaded, componentPatches, componentCopies, component, transaction);
      
      // @intent Collect files requiring intervention from this component
      if (component.filesRequiringManualIntervention && component.filesRequiringManualIntervention.length > 0) {
        filesRequiringIntervention.push({
          package: node.name,
          component: component.name,
          files: component.filesRequiringManualIntervention,
        });
      }
      
      // @intent Update component's thonnas-package.json to list installed module
      await this.updateComponentPackageJson(component, node.name, node.version, transaction);
    }

    // 4. Track installation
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
    });
      }
    );
    
    return filesRequiringIntervention;
  }

  /**
   * Find components that are compatible with this module
   */
  private async findCompatibleComponents(
    loaded: { thonnasPackage: any; manifest: any },
    components: InstalledComponent[]
  ): Promise<InstalledComponent[]> {
    const compatible: InstalledComponent[] = [];

    // @intent Check if module has patches for each component
    // Module packages have patches named like: initial/001-api-nest-file.patch, initial/002-api-go-file.patch
    const patches = [
      ...loaded.manifest.patches,
      ...(loaded.manifest.update_patches ?? []),
    ];
    const copyFiles = [
      ...(loaded.manifest.copy_files ?? []),
      ...(loaded.manifest.update_copy_files ?? []),
    ];

    for (const component of components) {
      // @intent Prefer the manifest's own patch.component field (set by the generator) over
      // filename-pattern matching, which can mis-group prefix-colliding component names (e.g.
      // "api" vs "api-nest"). Fall back to the regex only for patches without it (pre-existing
      // published modules built before patch.component was always stamped).
      const hasPatches = patches.some((patch: any) => {
        const componentKey = resolveModulePatchComponentKey(loaded as any, patch);
        if (componentKey) {
          return componentKey === component.name;
        }
        const filename = path.basename(patch.file);
        const pattern = new RegExp(`^\\d+-${component.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}-`);
        return pattern.test(filename);
      });
      const hasCopyFiles = copyFiles.some((copyFile: CopyArtifactManifestEntry) =>
        this.copyFileTargetsComponent(copyFile, component.name)
      );

      if (hasPatches || hasCopyFiles) {
        compatible.push(component);
      }
    }

    return compatible;
  }

  /**
   * Group patches by target component
   */
  private groupPatchesByComponent(
    patches: any[],
    components: InstalledComponent[],
    loaded: { thonnasPackage: any; manifest: any },
  ): Map<string, any[]> {
    const grouped = new Map<string, any[]>();
    const componentNames = new Set(components.map((component) => component.name));

    for (const patch of patches) {
      // @intent Prefer patch.component (stamped by the generator); fall back to filename
      // pattern matching only when absent, same precedence as findCompatibleComponents.
      const directKey = resolveModulePatchComponentKey(loaded as any, patch);
      if (directKey && componentNames.has(directKey)) {
        if (!grouped.has(directKey)) {
          grouped.set(directKey, []);
        }
        grouped.get(directKey)!.push(patch);
        continue;
      }

      const filename = path.basename(patch.file);
      for (const component of components) {
        const pattern = new RegExp(`^\\d+-${component.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}-`);
        if (pattern.test(filename)) {
          if (!grouped.has(component.name)) {
            grouped.set(component.name, []);
          }
          grouped.get(component.name)!.push(patch);
          break;
        }
      }
    }

    return grouped;
  }

  // @intent Group raw copy artifacts by component using manifest component/target metadata.
  private groupCopyFilesByComponent(
    copyFiles: CopyArtifactManifestEntry[],
    components: InstalledComponent[],
  ): Map<string, CopyArtifactManifestEntry[]> {
    const grouped = new Map<string, CopyArtifactManifestEntry[]>();
    for (const copyFile of copyFiles) {
      for (const component of components) {
        if (!this.copyFileTargetsComponent(copyFile, component.name)) continue;
        if (!grouped.has(component.name)) {
          grouped.set(component.name, []);
        }
        grouped.get(component.name)!.push(copyFile);
        break;
      }
    }
    return grouped;
  }

  // @intent Match module copy artifacts to project-root component targets.
  private copyFileTargetsComponent(copyFile: CopyArtifactManifestEntry, componentName: string): boolean {
    if (copyFile.component === componentName) {
      return true;
    }
    const normalized = copyFile.target_path.replace(/\\/g, '/');
    return normalized.startsWith(`components/${componentName}/`);
  }

  /**
   * Install module files and wiring patches into a specific component
   */
  private async installModuleIntoComponent(
    loaded: { extractedPath: string; manifest: any; thonnasPackage: any },
    patches: any[],
    copyFiles: CopyArtifactManifestEntry[],
    component: InstalledComponent,
    transaction: TransactionManager
  ): Promise<void> {
    const patchContents = new Map<string, string>();

    // @intent Ensure all directories referenced by patches exist before applying them
    // For create operations, git apply needs the parent directory to exist
    // This includes nested subdirectories (e.g., controllers/, services/, dto/)
    const uniqueDirs = new Set<string>();
    
    for (const patch of patches) {
      if (patch.operation === 'create') {
        // Normalize path separators
        const normalizedPath = toProjectRootModulePatchPath(component.name, patch.target_path);
        // Extract directory path (everything except the filename)
        const dirPath = path.dirname(normalizedPath);
        
        // Build full directory path from project root
        const fullDirPath = path.join(this.projectRoot, dirPath);
        uniqueDirs.add(fullDirPath);
      }
    }
    
    // Create all unique directories
    for (const dir of uniqueDirs) {
      if (!await fs.pathExists(dir)) {
        Logger.verbose(`  Creating directory: ${dir}`);
        await fs.ensureDir(dir);
      }
    }

    // @intent Convert manifest patches to PatchFile format for PatchApplier
    // Module patches have target_path relative to component root, so we need to join with component path
    const patchFiles: PatchFile[] = patches.map((patch) => {
      // Normalize target_path to the shared marketplace contract.
      const fullTargetPath = toProjectRootModulePatchPath(component.name, patch.target_path);
      
      return {
        patch_file: patch.file,
        target_path: fullTargetPath,
        operation: normalizeModulePatchOperation(patch.operation),
        lock_file: patch.lock_file,
        special: patch.special,
        description: patch.description,
        confidence: 0.9, // Default confidence for initial patches
      };
    });

    // Read patch contents
    // @intent patch.file includes the subdirectory (e.g., "initial/001-....patch" or "update/001-....patch")
    for (const patch of patches) {
      const patchPath = resolvePatchFilePath(loaded.extractedPath, patch.file);
      let content = await this.fileOps.readFile(patchPath);
      
      // @intent Rewrite legacy component-relative headers without double-prefixing.
      const targetPath = toProjectRootModulePatchPath(component.name, patch.target_path);
      content = rewritePatchContentToTargetPath(
        targetPath,
        rewriteModulePatchContentToProjectRoot(component.name, content),
      );
      if (isCreatePatchContent(content)) {
        const patchFile = patchFiles.find((candidate) => candidate.patch_file === patch.file);
        if (patchFile) {
          patchFile.operation = 'create';
        }
      }
      
      patchContents.set(patch.file, content);
    }

    // Read intent
    const intentPath = path.join(loaded.extractedPath, 'patches', 'intent.md');
    const intent = await this.fileOps.readFile(intentPath);

    const patchTargets = patchFiles.map((patch) => patch.target_path);

    // @intent Apply patches using PatchApplier and check results
    const results =
      (await transaction.recordOperation(
        {
          step: `apply_patches:${component.name}`,
          type: 'patch',
          target: component.name,
          package: loaded.thonnasPackage?.name || loaded.manifest?.package,
          files: patchTargets,
        },
        async () => {
    const applier = new PatchApplier(this.projectRoot, this.commandOptions.verbose, {
      disableHostMerge: true,
      packageName: loaded.thonnasPackage?.name || loaded.manifest?.package,
      moduleManifestPath: path.join(loaded.extractedPath, 'thonnas-package.json'),
      patchMergeVerifyMaxRetries: this.commandOptions.patchMergeVerifyMaxRetries,
      patchMergeVerifyTimeoutSecs: this.commandOptions.patchMergeVerifyTimeoutSecs,
      debug: this.commandOptions.debug,
    });
          const applyResults = await applier.applyPatches(patchFiles, patchContents, intent);
          applyResults
            .filter(
              (row) =>
                row.patchMergeVerifyAttempts !== undefined &&
                (row.method === 'additive-context' || row.method === 'ai-merge'),
            )
            .forEach((row) => this.moduleInstallPatchResults.push(row));
          return applyResults;
        }
      )) || [];

    // @intent Check for patches that require AI assistance or failed
    let requiresAi = results.filter(r => r.status === 'requires_ai');
    const failed = results.filter(r => r.status === 'failed');
    let conflicts = results.filter(r => r.status === 'conflict');
    const aiMergeFailed = results.filter(r => r.status === 'ai_merge_failed');

    // @intent Throw error if any patches failed with format/path errors
    if (failed.length > 0 || aiMergeFailed.length > 0) {
      const failedPaths = [...failed, ...aiMergeFailed].map(r => r.file_path).join('\n  - ');
      throw new Error(
        `Failed to apply ${failed.length + aiMergeFailed.length} patch(es):\n  - ${failedPaths}\n\n` +
        `This indicates a bug in patch generation or unresolved AI merge work. Please regenerate the package or retry after resolving the patch.`
      );
    }

    // @intent Inline mode: defer un-appliable wiring to host-AI prompts (P10d)
    const inline = isInlineAiProviderSpec(this.commandOptions.aiProvider);
    if (inline && (requiresAi.length > 0 || conflicts.length > 0)) {
      const moduleName = loaded.thonnasPackage.name || loaded.manifest.package;
      await this.emitInlineModuleMerges(
        component,
        moduleName,
        [...requiresAi, ...conflicts],
        patchContents,
      );
      // @intent Inline-deferred patches are handed to the AI session, not unresolved
      requiresAi = [];
      conflicts = [];
    } else if (this.commandOptions.useAiMerge && (requiresAi.length > 0 || conflicts.length > 0)) {
      // Extract module name and version from loaded package
      const moduleName = loaded.thonnasPackage.name || loaded.manifest.package;
      const moduleVersion = loaded.thonnasPackage.version || loaded.manifest.version;
      
      const aiResults = await this.attemptAiMerge(
        component,
        moduleName,
        moduleVersion,
        requiresAi,
        conflicts,
        patchContents,
        path.join(loaded.extractedPath, 'thonnas-package.json'),
      );
      
      aiResults.patchResults.forEach((entry) => {
        this.moduleInstallPatchResults.push(entry);
      });
      
      // Update results: remove successfully merged files from requiresAi/conflicts
      requiresAi = requiresAi.filter(r => !aiResults.successfullyMerged.has(r.file_path));
      conflicts = conflicts.filter(r => !aiResults.successfullyMerged.has(r.file_path));
      
      // Add any AI merge failures to the intervention list
      aiResults.failed.forEach(f => {
        if (!component.filesRequiringManualIntervention) {
          component.filesRequiringManualIntervention = [];
        }
        component.filesRequiringManualIntervention.push({
          path: f.filePath,
          reason: 'ai_merge_failed',
          error: f.error,
        });
      });
    }

    // @intent Store files requiring AI assistance for post-install reporting
    if (requiresAi.length > 0 || conflicts.length > 0) {
      if (!component.filesRequiringManualIntervention) {
        component.filesRequiringManualIntervention = [];
      }

      requiresAi.forEach(r => {
        component.filesRequiringManualIntervention!.push({
          path: r.file_path,
          reason: 'requires_ai',
          error: r.error,
        });
      });

      conflicts.forEach(r => {
        component.filesRequiringManualIntervention!.push({
          path: r.file_path,
          reason: 'conflict',
          error: 'File contains conflict markers that need to be resolved',
        });
      });
    }

    const unresolved = [
      ...requiresAi.map((result) => `${result.file_path}: requires_ai`),
      ...conflicts.map((result) => `${result.file_path}: conflict`),
      ...(component.filesRequiringManualIntervention ?? [])
        .filter((file) => file.reason === 'ai_merge_failed')
        .map((file) => `${file.path}: ai_merge_failed`),
    ];
    if (unresolved.length > 0) {
      throw new Error(
        `Module installation has ${unresolved.length} unresolved patch issue(s):\n  - ${unresolved.join('\n  - ')}\n\n` +
        'Installation was not recorded. Resolve the patch issues and retry.',
      );
    }

    if (copyFiles.length > 0) {
      const copyTargets = copyFiles.map((copyFile) => copyFile.target_path);
      const copyResults =
        (await transaction.recordOperation(
          {
            step: `copy_artifacts:${component.name}`,
            type: 'copy',
            target: component.name,
            package: loaded.thonnasPackage?.name || loaded.manifest?.package,
            files: copyTargets,
          },
          async () => applyCopyArtifacts({
            projectRoot: this.projectRoot,
            packageRoot: loaded.extractedPath,
            copyFiles,
          }),
        )) || [];
      const failedCopies = copyResults.filter((result) => !result.success);
      if (failedCopies.length > 0) {
        const failedPaths = failedCopies.map((result) => `${result.file_path}: ${result.error}`).join('\n  - ');
        throw new Error(`Failed to copy ${failedCopies.length} artifact(s):\n  - ${failedPaths}`);
      }
      Logger.info(`  Copied files: ${copyResults.length}`);
    }
  }

  // @intent Tell the active AI session where deferred inline merge tasks live (P10d)
  private reportInlineMergeNextSteps(): void {
    if (this.inlineMergeTotal === 0) {
      return;
    }
    const tasksPath =
      this.inlineMergeTasksPath ??
      path.join(this.projectRoot, INLINE_MODULE_INSTALL_BUNDLE_REL_POSIX, 'TASKS.md');
    Logger.warn(
      `Inline AI: ${this.inlineMergeTotal} module wiring patch(es) could not auto-apply and were deferred.`,
    );
    Logger.warn(
      `NEXT STEPS (AI session): open ${INLINE_MODULE_INSTALL_BUNDLE_REL_POSIX}/TASKS.md and merge each file in place.`,
    );
    Logger.warn(`Tasks file: ${tasksPath.replace(/\\/g, '/')}`);
    Logger.info('');
  }

  // @intent Map a wiring file extension to a fenced-code language hint
  private deriveWiringLanguage(targetPath: string): string {
    const ext = path.extname(targetPath).replace(/^\./, '').toLowerCase();
    const map: Record<string, string> = {
      ts: 'typescript', tsx: 'tsx', js: 'javascript', jsx: 'jsx', go: 'go',
      py: 'python', rb: 'ruby', java: 'java', cs: 'csharp', rs: 'rust',
      dart: 'dart', kt: 'kotlin', json: 'json', yml: 'yaml', yaml: 'yaml',
    };
    return map[ext] ?? '';
  }

  // @intent Bare module key (tm-user) from a scoped package name for anchors
  private bareModuleKey(moduleName: string): string {
    return moduleName.includes('/') ? moduleName.split('/').pop()! : moduleName;
  }

  // @intent Anchor-first merge guidance (with no-anchor fallback) for the live runtime (P10d)
  private buildAnchorMergeIntent(moduleKey: string): string {
    return (
      `Merge ${moduleKey} wiring anchor-first: if an "@intent [${moduleKey}]" anchor exists ` +
      `(in the file or the patch), use it and do not duplicate. Anchors are OPTIONAL — if ` +
      `none exists, place the wiring by structure/symbols (the ${moduleKey} import + its ` +
      `registration entry), not line numbers. Either way, add an "@intent [${moduleKey}]" ` +
      `anchor above each inserted line. Preserve all other modules' wiring (anchored or not); ` +
      `order is irrelevant.`
    );
  }

  /**
   * @intent Defer un-appliable module wiring to host-AI prompts (inline mode, P10d)
   */
  private async emitInlineModuleMerges(
    component: InstalledComponent,
    moduleName: string,
    deferred: PatchApplicationResult[],
    patchContents: Map<string, string>,
  ): Promise<void> {
    const moduleKey = this.bareModuleKey(moduleName);
    for (const result of deferred) {
      const patchContent = patchContents.get(result.patch_file) ?? '';
      const fullPath = path.join(this.projectRoot, result.file_path);
      let currentFileContent = '';
      try {
        currentFileContent = await fs.readFile(fullPath, 'utf8');
      } catch {
        currentFileContent = '';
      }
      this.inlineMergeTotal += 1;
      const { tasksPath } = await writeModuleInstallInlineMergeArtifact({
        projectRoot: this.projectRoot,
        targetPath: result.file_path,
        currentFileContent,
        patchContent,
        reason: result.status === 'conflict' ? 'conflict' : 'requires_ai',
        moduleName: moduleKey,
        componentName: component.name,
        packageName: moduleName,
        language: this.deriveWiringLanguage(result.file_path),
        promptIndex: this.inlineMergeTotal,
      });
      this.inlineMergeTasksPath = tasksPath;
      Logger.warn(
        `  ⚠ ${result.file_path}: deferred to inline AI (see ${INLINE_MODULE_INSTALL_BUNDLE_REL_POSIX}/TASKS.md)`,
      );
    }
  }

  /**
   * Attempt AI-assisted merge for patches that failed git apply
   */
  private async attemptAiMerge(
    component: InstalledComponent,
    moduleName: string,
    moduleVersion: string,
    requiresAi: PatchApplicationResult[],
    conflicts: PatchApplicationResult[],
    patchContents: Map<string, string>,
    moduleManifestPath: string,
  ): Promise<{
    successfullyMerged: Set<string>;
    failed: Array<{ filePath: string; error: string }>;
    patchResults: PatchApplicationResult[];
  }> {
    const allFailedPatches = [...requiresAi, ...conflicts];
    
    if (allFailedPatches.length === 0) {
      return { successfullyMerged: new Set(), failed: [], patchResults: [] };
    }

    // @intent Honor --ai-provider ollama-<model> instead of only the ai-ready sentinel
    const cliProvider = parseCliAiProviderSpec(this.commandOptions.aiProvider);
    const merger = await HostPatchMerger.create(this.projectRoot, {
      providerOverride: cliProvider.providerOverride,
      model: cliProvider.model,
      debug: this.commandOptions.debug,
    });
    if (!merger) {
      Logger.warn(
        'No AI provider is configured (run `thonnas init --ai-provider-lib <key>`). Skipping AI merge.',
      );
      return { successfullyMerged: new Set(), failed: [], patchResults: [] };
    }

    Logger.info(
      `\n🤖 Attempting AI-assisted merge for ${allFailedPatches.length} file(s) using ${merger.provider}...`,
    );

    // Check if AI is available
    const isAvailable = await merger.isAvailable();
    if (!isAvailable) {
      Logger.warn(`AI provider "${merger.provider}" is not available. Skipping AI merge.`);
      return { successfullyMerged: new Set(), failed: [], patchResults: [] };
    }

    const successfullyMerged = new Set<string>();
    const failed: Array<{ filePath: string; error: string }> = [];
    const patchResults: PatchApplicationResult[] = [];

    // Attempt to merge each failed patch
    for (const result of allFailedPatches) {
      const patchContent = patchContents.get(result.patch_file);
      
      if (!patchContent) {
        Logger.warn(`  ⚠️  Could not find patch content for ${result.file_path}`);
        failed.push({
          filePath: result.file_path,
          error: 'Patch content not found',
        });
        continue;
      }

      Logger.info(`  Merging: ${result.file_path}...`);

      const mergeResult = await merger.mergePatch({
        filePath: result.file_path,
        patchContent,
        moduleName: moduleName,
        componentName: component.name,
        moduleManifestPath,
        patchMergeVerifyMaxRetries: this.commandOptions.patchMergeVerifyMaxRetries,
        patchMergeVerifyTimeoutSecs: this.commandOptions.patchMergeVerifyTimeoutSecs,
        skipAiValidation: this.commandOptions.skipAiValidation,
        // @intent Steer the live runtime to merge by @intent anchor lookup (P10d)
        intent: this.buildAnchorMergeIntent(this.bareModuleKey(moduleName)),
      });

      if (mergeResult.success && mergeResult.mergedContent) {
        patchResults.push({
          success: true,
          file_path: result.file_path,
          patch_file: result.patch_file,
          operation: result.operation,
          applied: true,
          status: 'success',
          method: 'ai-merge',
          aiProvider: mergeResult.aiProvider ?? merger.provider,
          aiConfidence: mergeResult.confidence,
          aiValidated: mergeResult.validated,
          validationIssues: mergeResult.validationIssues,
          patchMergeVerifyAttempts: mergeResult.verifyAttempts,
          patchMergeVerifySource: mergeResult.patchMergeVerifySource,
          patchMergeVerifyTimedOut: mergeResult.patchMergeVerifyTimedOut,
        });
        // Write merged content to file
        const fullPath = path.join(this.projectRoot, result.file_path);
        await this.fileOps.writeFile(fullPath, mergeResult.mergedContent);
        
        // Build confidence report
        let confidenceReport = `${Math.round(mergeResult.confidence * 100)}%`;
        if (mergeResult.validated && mergeResult.tier3Confidence && mergeResult.tier4Confidence) {
          confidenceReport = `Tier 3: ${Math.round(mergeResult.tier3Confidence * 100)}%, Tier 4: ${Math.round(mergeResult.tier4Confidence * 100)}%`;
        }
        
        const validationBadge = mergeResult.validated ? '✓✓' : '✓';
        Logger.success(`  ${validationBadge} AI merge successful (${confidenceReport})`);
        
        if (mergeResult.validationIssues && mergeResult.validationIssues.length > 0) {
          Logger.debug(`  Validation notes: ${mergeResult.validationIssues.join(', ')}`);
        }
        
        successfullyMerged.add(result.file_path);
      } else {
        Logger.error(`  ✗ AI merge failed: ${mergeResult.error}`);
        failed.push({
          filePath: result.file_path,
          error: mergeResult.error || 'Unknown AI merge error',
        });
      }
    }

    if (successfullyMerged.size > 0) {
      Logger.success(`\n✓ AI successfully merged ${successfullyMerged.size} file(s)`);
    }

    if (failed.length > 0) {
      Logger.warn(`⚠️  ${failed.length} file(s) still require manual intervention`);
    }

    return { successfullyMerged, failed, patchResults };
  }

  /**
   * Update component's thonnas-package.json to list the installed module
   */
  private async updateComponentPackageJson(
    component: InstalledComponent,
    moduleName: string,
    moduleVersion: string,
    transaction: TransactionManager
  ): Promise<void> {
    const packagePath = path.join(component.path, 'thonnas-package.json');
    const packageJson = await fs.readJson(packagePath);
    
    // @intent Add module to installed_modules list in thonnas section
    const thonnasSection = packageJson.thonnas || packageJson;
    
    if (!thonnasSection.installed_modules) {
      thonnasSection.installed_modules = [];
    }
    
    // Check if module is already listed
    if (thonnasSection.installed_modules.includes(moduleName)) {
      return;
    }

      thonnasSection.installed_modules.push(moduleName);
      
    const relativePath = path.relative(this.projectRoot, packagePath);

    await transaction.recordOperation(
      {
        step: `update_component_manifest:${component.name}`,
        type: 'state',
        target: packagePath,
        package: moduleName,
        files: [relativePath],
      },
      async () => {
      if (packageJson.thonnas) {
        packageJson.thonnas.installed_modules = thonnasSection.installed_modules;
      } else {
        packageJson.installed_modules = thonnasSection.installed_modules;
      }
      
      await fs.writeJson(packagePath, packageJson, { spaces: 2 });
      Logger.verbose(`  Updated ${component.name}/thonnas-package.json`);
    }
    );
  }
}


