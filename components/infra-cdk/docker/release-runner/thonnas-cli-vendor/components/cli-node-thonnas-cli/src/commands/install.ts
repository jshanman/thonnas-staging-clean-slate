/**
 * Install command - Install all dependencies from root thonnas-package.json
 * 
 * This command:
 * 1. Reads dependencies from root thonnas-package.json
 * 2. Builds complete dependency graph for ALL packages
 * 3. Resolves one-of dependencies
 * 4. Installs packages in topological order (critical for file modifications)
 * 
 * Installation order matters because some packages modify files created by dependencies:
 * Example: docker-compose orchestration must install before api-nest so api-nest 
 *          can modify the docker-compose.yml file
 */

import * as fs from 'fs-extra';
import * as path from 'path';
import inquirer from 'inquirer';
import { CommandBase } from '../lib/command-base';
import { Logger } from '../lib/logger';
import { OutputFormatter } from '../lib/output-formatter';
import { GlobalOptions } from '../lib/types';
import { LoadedPackage, PackageDownloadGate, PackageLoader } from '../lib/package-loader';
import { isSubscriptionInterval, normalizeRegistryUrl, PaidInstallDryRunStop, PaidInstallError, PaidInstallGate, RegistryRefusalError, type SubscriptionInterval } from '../lib/project-link';
import { ThonnasError } from '../lib/errors';
import { FeatureUnavailableError, monetizationGatesFor, type MonetizationGates } from '../lib/monetization-gates';
import { getLoadedPackageType } from '../lib/package-dependency-policy';
import { InstallationTracker, monetizationDigest, type MonetizationRecord } from '../lib/installation-tracker';
import { autoChargeTimings, isInteractiveTerminal } from '../lib/project-link/gate-timings';
import { replayDeploymentOutbox } from '../lib/project-link/deployment-replay';
import { PatchApplier, PatchApplierAIOptions } from '../lib/patch-applier';
import { FileOperations } from '../lib/file-operations';
import { PatchApplicationResult, PatchFile } from '../lib/types/patch';
import { findThonnasProjectRoot } from '../lib/thonnas-project-root';
import { PackageSourceConfigManager } from '../lib/package-source-config';
import { VersionResolver } from '../lib/version-resolver';
import { setDidEmitJson } from '../lib/cli-output-options';
import { clearDiscoverCache } from '../lib/discover-cache';
import { installLoadedLib } from '../lib/lib-installer';
import { serializePatchResultsForJson } from '../lib/patch-result-json';
import {
  filterOneOfOptionsBySupportedComponents,
  findPlannedOneOfOption,
} from '../lib/one-of-dependencies';
import { applyCopyArtifacts, CopyArtifactManifestEntry } from '../lib/package-artifacts';
import { resolvePatchFilePath, selectInstallPatchSet } from '../lib/install-patch-set';
import { parseScopedPackageName } from '../lib/package-naming';
import {
  resolveInstallPlanComponentKeys as sharedResolveInstallPlanComponentKeys,
  filterModuleArtifactsForAvailableComponents as sharedFilterModuleArtifactsForAvailableComponents,
  isModulePackage as sharedIsModulePackage,
  resolveModulePatchComponentKey as sharedResolveModulePatchComponentKey,
} from '../lib/module-component-availability';
import { computeInstallPlanOrder } from '../lib/install-plan-order';
import {
  createInstallGraphState,
  mergeInstallGraphByName,
  normalizeInstallPackageType,
  readRootPackageDependencyFields,
  resolveInstallDependencyGraph,
  resolveInstallDependencyGraphs,
  resolveNestedModuleHostDependencies,
  type InstallDependencyNode,
  type InstallGraphResolveState,
  type PaidGraphHooks,
} from '../lib/install-dependency-graph';
import { listModuleHostComponentKeys, readSelectedHostNestedManifest } from '../lib/module-nested-manifest';

/** Resolution runs again when a paid package's real manifest differs from its metadata; this bounds it. */
const MAX_PAID_REPLAN_ROUNDS = 3;
import { persistThonnasPackageLockAfterInstall } from '../lib/thonnas-package-lock';
import {
  INLINE_INSTALL_MERGE_BUNDLE_REL_POSIX,
  isInlineAiProviderSpec,
  isInlineDeferredResult,
} from '../lib/install-inline-merge';
import {
  isCreatePatchContent,
  normalizeModulePatchOperation,
  rewriteModulePatchContentToProjectRoot,
  rewritePatchContentToTargetPath,
  toProjectRootModulePatchPath,
} from '../lib/module-patch-paths';
export interface InstallOptions extends GlobalOptions {
  /** Package specs supplied as `thonnas install <package...>`; empty means read thonnas-package.json dependencies. */
  packageArgs?: string[];
  /** JSON file with pre-seeded secrets for AI provider bootstrap on install */
  inputFile?: string;
  /** Billing interval for subscription packages (`--interval month|year`, default month). */
  interval?: SubscriptionInterval;
}

// @intent --interval is month or year; anything else is a usage error (exit 2) that names the valid values
export function parseInstallInterval(value: unknown): SubscriptionInterval | undefined {
  if (value === undefined) return undefined;
  if (isSubscriptionInterval(value)) return value;
  throw new ThonnasError(`--interval must be month or year (got ${JSON.stringify(value)}).`, 2);
}

type DependencyNode = InstallDependencyNode;

// @intent Program-level options swallow same-named subcommand options, so read them via optsWithGlobals()
export function readInstallGlobalFlags(command: {
  optsWithGlobals<T extends object>(): T;
}): Pick<GlobalOptions, 'force' | 'yes' | 'dryRun' | 'json'> {
  const merged = command.optsWithGlobals<{ force?: boolean; yes?: boolean; dryRun?: boolean; json?: boolean }>();
  return { force: merged.force, yes: merged.yes, dryRun: merged.dryRun, json: merged.json };
}

// @intent Same names and ranges, regardless of key order
function sameDependencyMap(a: Record<string, string>, b: Record<string, string>): boolean {
  const ak = Object.keys(a);
  return ak.length === Object.keys(b).length && ak.every((k) => b[k] === a[k]);
}

export class InstallCommand extends CommandBase {
  private commandOptions: InstallOptions;
  private transactionId: string;
  private packageLoader: PackageLoader;
  private tracker: InstallationTracker;
  private fileOps: FileOperations;
  private versionResolver: VersionResolver;
  private projectRoot: string;
  /** Component keys available for module patch application during this install run. */
  private installPlanComponentKeys: Set<string> = new Set();
  /** Total patches deferred to inline AI prompts across all packages this run. */
  private inlineMergeTotal = 0;
  /** Absolute path of the inline TASKS.md once any inline merge is deferred. */
  private inlineMergeTasksPath?: string;
  /** Patch application results collected for --json output. */
  private installPatchResults: PatchApplicationResult[] = [];
  /** Shared constraint session so multi-root and one-of walks unify versions. */
  private installGraphState: InstallGraphResolveState = createInstallGraphState();
  /** Whole-set paid gate; undefined for local package sources. */
  private paidGate?: PaidInstallGate;
  /** FEAT-005: the monetization gates the marketplace decided for this user; undefined for local package sources. */
  private gates?: MonetizationGates;
  /** Paid packages whose dependencies came from version metadata (tarball not downloaded yet). */
  private paidFromMetadata: Set<string> = new Set();

  constructor(options: InstallOptions) {
    super(options);
    this.commandOptions = options;
    this.transactionId = `install-${Date.now()}`;
    // @intent Install the project that owns this cwd, not a nested component directory
    this.projectRoot = options.projectRoot ?? findThonnasProjectRoot(process.cwd());
    
    // @intent Apply package source configuration from command-line flag
    if (options.useLocalPackages) {
      const localPath = typeof options.useLocalPackages === 'string' 
        ? options.useLocalPackages 
        : undefined;
      
      PackageSourceConfigManager.getInstance().useLocalPackages(localPath);
      
      const displayPath = localPath || '.thonnas/packages/mocks/@thonnas';
      Logger.info(`📦 Using local packages from: ${displayPath}\n`);
    }
    
    const downloadGuard = this.buildPaidInstallGate(options);
    this.packageLoader = new PackageLoader(this.projectRoot, undefined, downloadGuard);
    this.tracker = new InstallationTracker(this.projectRoot);
    this.fileOps = new FileOperations();
    this.versionResolver = new VersionResolver(this.projectRoot);
  }

  // @intent Check every remote package for payment before it is downloaded (T-2.38); local sources have none
  private buildPaidInstallGate(options: InstallOptions): PackageDownloadGate | undefined {
    const source = PackageSourceConfigManager.getInstance();
    if (!source?.isRemote()) return undefined;
    // @intent Hold the gates for an early refusal (FEAT-005 US-9)
    this.gates = monetizationGatesFor({ registryUrl: source.getRegistryUrl() });
    const gate = (this.paidGate = new PaidInstallGate({
      registryUrl: source.getRegistryUrl(),
      gates: this.gates,
      // holdings first: a package this project already has is answered by the server, never refused here
      isHeld: async (name) => (await this.tracker.getInstalled(name)) !== null,
      root: this.projectRoot,
      dryRun: options.dryRun === true,
      json: options.json === true,
      ...(options.interval ? { interval: options.interval } : {}),
      yes: options.yes === true,
      interactive: isInteractiveTerminal(options),
      ...autoChargeTimings(),
      out: options.json
        ? { info: () => undefined, warn: () => undefined }
        : { info: (m) => Logger.info(m), warn: (m) => Logger.warn(m) },
    }));
    return (name, version) => gate.check(name, version);
  }

  // @intent Paid packages resolve from version metadata (no tarball) until their tarball is in the cache
  private buildPaidGraphHooks(): PaidGraphHooks | undefined {
    const gate = this.paidGate;
    if (!gate) return undefined;
    return {
      resolveWithoutTarball: async (name, version) => {
        const pkg = await gate.classify(name, version);
        if (pkg.kind !== 'paid' && pkg.kind !== 'subscription') return null;
        if (await this.packageLoader.hasCachedPackage(name, version)) return null;
        const result = await gate.paidDependenciesWithoutTarball(name, version);
        if (result) this.paidFromMetadata.add(`${name}@${version}`);
        return result;
      },
    };
  }

  // @intent After payment the real manifest is read; true when it differs from the metadata block (AC-61.5)
  private async paidManifestsDiffer(toInstall: DependencyNode[]): Promise<boolean> {
    let differs = false;
    for (const node of toInstall) {
      if (!this.paidFromMetadata.has(`${node.name}@${node.version}`)) continue;
      const loaded = await this.packageLoader.loadPackage(node.name, node.version);
      const { rawDeps, rawOneOfDeps } = readRootPackageDependencyFields(loaded.thonnasPackage);
      const sameDeps = sameDependencyMap(rawDeps, node.dependencies ?? {});
      const sameType = normalizeInstallPackageType(getLoadedPackageType(loaded)) === node.packageType;
      let extra = Object.keys(rawOneOfDeps).length > 0;
      if (!extra && node.packageType === 'module') {
        for (const hostKey of await listModuleHostComponentKeys(loaded)) {
          if (!this.installPlanComponentKeys.has(hostKey)) continue;
          const nested = await readSelectedHostNestedManifest(loaded, hostKey);
          if (nested && Object.keys(nested.dependencies).length > 0) extra = true;
        }
      }
      if (!sameDeps || !sameType || extra) {
        Logger.info(`${node.name}@${node.version}: its manifest differs from the marketplace metadata; resolving the install again.`);
        differs = true;
      }
    }
    return differs;
  }

  // @intent Patch AI tier is host-only (P10b); applier resolves the provider itself.
  // `--ai-provider inline` defers AI merges to host-AI prompt artifacts instead.
  private buildAiOptions(node: DependencyNode, loaded?: LoadedPackage): PatchApplierAIOptions {
    return {
      packageName: node.name,
      inline: isInlineAiProviderSpec(this.commandOptions.aiProvider),
      patchMergeVerifyMaxRetries: this.commandOptions.patchMergeVerifyMaxRetries,
      patchMergeVerifyTimeoutSecs: this.commandOptions.patchMergeVerifyTimeoutSecs,
      skipAiValidation: this.commandOptions.skipAiValidation,
      debug: this.commandOptions.debug,
      moduleManifestPath:
        loaded && this.isModulePackage(loaded)
          ? path.join(loaded.extractedPath, 'thonnas-package.json')
          : undefined,
    };
  }

  getCommandName(): string {
    return 'install';
  }

  getTransactionId(): string {
    return this.transactionId;
  }

  // @intent Parse CLI package specs into the same root dependency map used by thonnas-package.json.
  private parsePackageArgs(packageArgs: string[]): Record<string, string> {
    const dependencies: Record<string, string> = {};

    for (const packageArg of packageArgs) {
      const spec = packageArg.trim();
      if (!spec) continue;

      const atIndex = spec.lastIndexOf('@');
      if (atIndex > 0) {
        const potentialVersion = spec.substring(atIndex + 1);
        if (potentialVersion) {
          const packageName = spec.substring(0, atIndex);
          if (!packageName) {
            throw new Error(`Invalid package spec "${packageArg}"`);
          }
          dependencies[packageName] = potentialVersion;
          continue;
        }
      }

      dependencies[spec] = 'latest';
    }

    return dependencies;
  }

  async execute(): Promise<void> {
    try {
      // @intent Allow install in any mode — used for both workspace authoring and project consuming
      // Run pre-flight checks (allow init-only dirty so install works right after init — option a)
      await this.runPreflightChecks({
        requiresCleanGit: true,
        allowInitOnlyDirty: true,
        requiresLock: true,
        checkNodeVersion: true,
      });

      if (!this.options.quiet) Logger.info('📦 Installing Thonnas dependencies...\n');
      this.installGraphState = createInstallGraphState();
      // @intent Load the monetization gates (FEAT-005 AC-9.3)
      await this.gates?.ensureFresh();

      // Check if project is initialized
      const packagePath = path.join(this.projectRoot, 'thonnas-package.json');
      if (!(await fs.pathExists(packagePath))) {
        throw new Error(
          'No thonnas-package.json found. Run `thonnas init` to initialize a project first.'
        );
      }

      // Read root thonnas-package.json
      const projectPackage = await fs.readJson(packagePath);
      
      const packageArgs = this.commandOptions.packageArgs ?? [];
      const rootDependencies = packageArgs.length > 0
        ? this.parsePackageArgs(packageArgs)
        : projectPackage.dependencies as Record<string, string>;

      if (packageArgs.length === 0) {
        // Validate structure
          if (
            !projectPackage.dependencies ||
            typeof projectPackage.dependencies !== 'object' ||
            Array.isArray(projectPackage.dependencies)
          ) {
          throw new Error(
            'Invalid thonnas-package.json: missing or invalid dependencies field. ' +
            'Expected an object with package names and versions (e.g., { "@thonnas/pkg": "^1.0.0" })'
          );
        }
      }

      if (Object.keys(rootDependencies).length === 0) {
        if (this.options.json) {
          setDidEmitJson();
          console.log(JSON.stringify({ ok: true, installed: [], count: 0 }));
        } else if (!this.options.quiet) {
          Logger.info('✓ No dependencies to install.');
          Logger.info('Add dependencies by editing thonnas-package.json or running `thonnas init --add <package>`');
        }
        // @intent Empty authoring install still writes a replace lock for the resolved/empty set
        await this.persistAuthoredPackageLock([], packageArgs.length === 0 ? 'replace' : 'merge');
        return;
      }

      for (const [depName, depVersion] of Object.entries(rootDependencies)) {
        if (typeof depVersion !== 'string') {
          throw new Error(
            `Invalid version specified for ${depName}. Expected a string (e.g., "^1.0.0"), received ${typeof depVersion}.`
          );
        }
      }

      if (!this.options.quiet) {
        const dependencyCount = Object.keys(rootDependencies).length;
        const dependencyLabel = packageArgs.length > 0
          ? `requested package${dependencyCount === 1 ? '' : 's'}`
          : `root dependenc${dependencyCount === 1 ? 'y' : 'ies'}`;
        Logger.info(`Found ${dependencyCount} ${dependencyLabel}:\n`);
        for (const [name, version] of Object.entries(rootDependencies)) {
          Logger.info(`  - ${name}@${version}`);
        }
        Logger.info('');
      }

      // 1-3. Resolve the whole graph, then clear every paid package with ONE plan before any paid tarball
      let allNodes: DependencyNode[] = [];
      let toInstall: DependencyNode[] = [];
      for (let round = 0; ; round++) {
        this.installGraphState = createInstallGraphState();
        this.paidFromMetadata = new Set();
        if (!this.options.quiet) Logger.info('🔍 Resolving dependency graph...\n');
        allNodes = await resolveInstallDependencyGraphs(
          Object.entries(rootDependencies).map(([name, versionRange]) => ({ name, versionRange })),
          {
            packageLoader: this.packageLoader,
            versionResolver: this.versionResolver,
            state: this.installGraphState,
            paidGraph: this.buildPaidGraphHooks(),
          },
        );

        if (!this.options.quiet) Logger.info(`✓ Resolved ${allNodes.length} total packages (including transitive dependencies)\n`);

        // 2. Filter out already installed packages
        toInstall = await this.filterAlreadyInstalled(allNodes);

        if (toInstall.length === 0) {
          await this.runPostInstallAiSync();
          if (this.options.json) {
            setDidEmitJson();
            console.log(JSON.stringify({ ok: true, installed: [], count: 0 }));
          } else if (!this.options.quiet) {
            Logger.info('✓ All dependencies are already installed');
          }
          // @intent Already-installed success still records the resolved graph in the authored lock
          await this.persistAuthoredPackageLock(allNodes, packageArgs.length === 0 ? 'replace' : 'merge');
          return;
        }

        if (!this.options.quiet) Logger.info(`📥 Need to install ${toInstall.length} packages\n`);

        // 3. Resolve one-of dependencies
        await this.resolveOneOfDependencies(toInstall);

        // @intent Include one-of additions when resolving component keys for module patch filtering
        mergeInstallGraphByName(allNodes, toInstall);

        // @intent Resolve component keys present on disk or in this install plan for module patch filtering
        this.installPlanComponentKeys = await this.resolveInstallPlanComponentKeys(allNodes);

        // @intent Pull in each selected module's per-host nested dependencies (e.g. tm-user-count
        // requiring worker-manager-temporal only when api-go is the host) -- these live in
        // component-manifests.json, invisible to the root-fields-only graph built in step 1 above.
        // Must run after one-of resolution + installPlanComponentKeys so a first-time one-of-picked
        // host already counts as "available".
        await resolveNestedModuleHostDependencies(toInstall, this.installPlanComponentKeys, {
          packageLoader: this.packageLoader,
          versionResolver: this.versionResolver,
          state: this.installGraphState,
          filterAlreadyInstalled: (nodes) => this.filterAlreadyInstalled(nodes),
          paidGraph: this.buildPaidGraphHooks(),
        });
        mergeInstallGraphByName(allNodes, toInstall);

        // @intent Whole-set gate: classify everything, one plan call for the unlicensed paid packages (AC-61.1)
        if (!this.paidGate) break;
        await this.paidGate.planInstall(toInstall.map((node) => ({ name: node.name, version: node.version })));
        // @intent Paid and cleared: read each real manifest; if it differs from the metadata, resolve and plan again
        if (!(await this.paidManifestsDiffer(toInstall))) break;
        if (round + 1 >= MAX_PAID_REPLAN_ROUNDS) {
          throw new PaidInstallError(
            'failed',
            'The dependencies of the paid packages keep changing between the marketplace metadata and their manifests; stopping. Try again later.',
          );
        }
      }

      // @intent Reorder mixed plans so components finish before module patching begins
      toInstall = computeInstallPlanOrder(toInstall);

      // 4. Display installation plan
      this.displayInstallationPlan(toInstall);

      // 5. Install packages in topological order
      let installedCount = 0;
      const installedPackages: string[] = [];

      try {
        for (let i = 0; i < toInstall.length; i++) {
          const pkg = toInstall[i];
          if (!this.options.quiet) Logger.info(`\n[${i + 1}/${toInstall.length}] Installing ${pkg.name}@${pkg.version}...`);

          try {
            await this.installPackage(pkg);
          } catch (error) {
            const errorMessage = error instanceof Error ? error.message : String(error);
            // @intent A registry refusal keeps its own message and exit code (3 pending, 1 other)
            if (error instanceof RegistryRefusalError) throw error;
            throw new Error(`Failed to install ${pkg.name}@${pkg.version}: ${errorMessage}`);
          }
          installedCount++;
          installedPackages.push(`${pkg.name}@${pkg.version}`);

          if (!this.options.quiet) Logger.info(`✓ ${pkg.name}@${pkg.version} installed successfully`);
        }

        // @intent Structured JSON output for non-interactive consumers (L-64 single block)
        if (this.options.json) {
          setDidEmitJson();
          const patchResultsJson = serializePatchResultsForJson(this.installPatchResults);
          console.log(
            JSON.stringify({
              ok: true,
              installed: installedPackages,
              count: installedCount,
              ...(this.paidGate?.autoCharge ? { autoCharge: this.paidGate.autoCharge } : {}),
              ...(this.paidGate && this.paidGate.evaluations.length > 0 ? { evaluation: this.paidGate.evaluations } : {}),
              ...(patchResultsJson.length > 0 ? { patch_results: patchResultsJson } : {}),
              ...(this.inlineMergeTotal > 0
                ? {
                    inline_merge_deferred: this.inlineMergeTotal,
                    inline_merge_status: 'deferred_requires_ai',
                    inline_merge_tasks_path: (
                      this.inlineMergeTasksPath ??
                      path.join(this.projectRoot, INLINE_INSTALL_MERGE_BUNDLE_REL_POSIX, 'TASKS.md')
                    ).replace(/\\/g, '/'),
                  }
                : {}),
            }),
          );
        } else if (!this.options.quiet) {
          Logger.info('');
          OutputFormatter.success(`🎉 Successfully installed ${installedCount} package(s)!`);
          Logger.info('');
          Logger.info('Installed packages:');
          installedPackages.forEach((pkg) => Logger.info(`  - ${pkg}`));
          Logger.info('');
        }

        this.reportInlineMergeNextSteps();

        // @intent Persist the authored lock only after packages install successfully
        await this.persistAuthoredPackageLock(allNodes, packageArgs.length === 0 ? 'replace' : 'merge');

        await clearDiscoverCache(this.projectRoot);
        await this.runPostInstallAiSync();
      } catch (error) {
        // Rollback on failure
        Logger.error(`\n❌ Installation failed: ${error instanceof Error ? error.message : String(error)}`);
        Logger.info('\n🔄 Rolling back...');

        // Remove any packages that were installed in this transaction
        for (const pkgName of installedPackages) {
          const name = pkgName.split('@')[0];
          await this.tracker.removeInstallation(name);
        }

        Logger.info('✓ Rollback complete');
        throw error;
      }

    } catch (error) {
      // @intent A dry run that reaches a paid package reports the would-be order and succeeds
      if (error instanceof PaidInstallDryRunStop) {
        if (this.options.json) {
          setDidEmitJson();
          console.log(
            JSON.stringify({
              ok: true,
              dryRun: true,
              wouldOrder: error.packageIds,
              lines: error.lines.map((l) => ({
                packageId: l.packageId,
                monetizationType: l.monetizationType,
                lineStatus: l.kind === 'paid' || l.kind === 'subscription' ? 'pay' : 'free',
              })),
              installed: [],
              count: 0,
            }),
          );
        }
        return;
      }
      // The stored gates were stale: re-read them once, keep them, then show the refusal (AC-9.10); refreshOnce never throws
      // @intent Re-read the gates after a server refusal
      if (error instanceof FeatureUnavailableError && error.fromServer) await this.gates?.refreshOnce();
      // @intent Output structured JSON error for non-interactive consumers (L-64 single block)
      if (this.options.json) {
        setDidEmitJson();
        const errorMessage = error instanceof Error ? error.message : String(error);
        const exitCode = (error as any).exitCode ?? 1;
        const extra =
          error instanceof PaidInstallError
            ? (error.jsonPayload ?? {})
            : error instanceof RegistryRefusalError
              ? { reason: error.refusal.code, checkoutUrl: error.checkoutUrl }
              : error instanceof FeatureUnavailableError
                ? error.jsonPayload
                : {};
        console.error(JSON.stringify({ ok: false, error: errorMessage, code: exitCode, ...extra }));
      }
      throw error;
    } finally {
      // @intent FEAT-010 phase 2 (AC-4.3): deployments that could not be sent earlier go out now; silent, bounded, never throws
      await replayDeploymentOutbox(this.projectRoot, { silent: !!(this.options.json || this.options.quiet) });
      await this.cleanup();
    }
  }

  // @intent Write the committed package lock after a successful authoring install
  private async persistAuthoredPackageLock(
    graph: DependencyNode[],
    mode: 'replace' | 'merge',
  ): Promise<void> {
    await persistThonnasPackageLockAfterInstall({
      projectRoot: this.projectRoot,
      mode,
      graph,
      dryRun: this.options.dryRun,
    });
  }

  private async runPostInstallAiSync(): Promise<void> {
    try {
      const { runAiRulesync } = await import('../lib/ai-sync/rulesync-runner');
      await runAiRulesync({
        projectRoot: this.projectRoot,
        profile: 'project',
        quiet: true,
      });
      if (!this.options.quiet) Logger.info('✓ Synced AI workflow files');
    } catch (error: any) {
      Logger.warn(`AI workflow sync skipped after install: ${error.message}`);
      Logger.warn('Run `thonnas ai sync` after install/setup to retry.');
    }
  }

  // @intent Resolve install graphs via shared root-only dependency helper
  private async resolveDependencies(name: string, versionRange: string, depth: number = 0): Promise<DependencyNode[]> {
    return resolveInstallDependencyGraph(name, versionRange, {
      packageLoader: this.packageLoader,
      versionResolver: this.versionResolver,
      depth,
      state: this.installGraphState,
      paidGraph: this.buildPaidGraphHooks(),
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

  // @intent Insert one-of dependency packages before the requesting package in the install plan
  private insertOneOfDependenciesBeforeNode(
    nodes: DependencyNode[],
    requestingNode: DependencyNode,
    additions: DependencyNode[],
  ): void {
    mergeInstallGraphByName(nodes, additions, requestingNode);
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

        // Check if any option is already installed
        const installedOption = await this.tracker.findInstalledOption(scopedOptions);

        if (installedOption) {
          Logger.info(`  ${group}: Using ${installedOption} (already installed)`);
          node.resolvedOneOf[group] = installedOption;
          continue;
        }

        // Check if one of the options is in the current installation plan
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

        // Prompt user to choose
        // @intent Check both subcommand and global --yes flag per L-51
        if (this.commandOptions.yes || this.options.yes) {
          // Auto-select first scoped option
          const choice = scopedOptions[0];
          Logger.info(`  ${group}: Auto-selected ${choice} (--yes mode)`);
          node.resolvedOneOf[group] = choice;

          const chosenGraph = await this.resolveDependencies(choice, versionRangeFor(choice), node.depth + 1);
          const filtered = await this.filterAlreadyInstalled(chosenGraph);
          this.insertOneOfDependenciesBeforeNode(nodes, node, filtered);
        } else {
          // Prompt user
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
  private async installPackage(node: DependencyNode): Promise<void> {
    // 1. Load package (includes checksum verification)
    const loaded = await this.packageLoader.loadPackage(node.name, node.version);

    if (loaded.thonnasPackage.thonnas?.package_type === 'lib') {
      await installLoadedLib(loaded, {
        projectRoot: this.projectRoot,
        updateRootDependency: false,
        replaceDevLink: this.options.replaceDevLink === true,
      });
      await this.tracker.recordInstallation({
        name: node.name,
        version: node.version,
        installedAt: new Date().toISOString(),
        dependencies: node.dependencies,
        'dependencies-one-of': node['dependencies-one-of'],
        resolvedOneOf: node.resolvedOneOf,
        ...this.monetizationRecord(node),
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
    const modulePatches = this.isModulePackage(loaded)
      ? this.filterModuleArtifactsForAvailableComponents(loaded, selected.patches, selected.copyFiles)
      : { patches: selected.patches, copyFiles: selected.copyFiles };

    const patchFiles: PatchFile[] = modulePatches.patches.map((patch) => {
      const componentKey = this.resolveModulePatchComponentKey(loaded, patch);
      return {
        patch_file: patch.file,
        target_path: componentKey
          ? toProjectRootModulePatchPath(componentKey, patch.target_path)
          : patch.target_path,
        operation: componentKey
          ? normalizeModulePatchOperation(patch.operation)
          : patch.operation as 'create' | 'modify' | 'delete',
        lock_file: patch.lock_file,
        special: patch.special,
        description: patch.description,
        confidence: 0.9,
      };
    });

    // Read patch contents
    for (const patch of modulePatches.patches) {
      const patchPath = resolvePatchFilePath(loaded.extractedPath, patch.file);
      let content = await this.fileOps.readFile(patchPath);
      const componentKey = this.resolveModulePatchComponentKey(loaded, patch);
      if (componentKey) {
        const targetPath = toProjectRootModulePatchPath(componentKey, patch.target_path);
        content = rewritePatchContentToTargetPath(
          targetPath,
          rewriteModulePatchContentToProjectRoot(componentKey, content),
        );
        if (isCreatePatchContent(content)) {
          const patchFile = patchFiles.find((candidate) => candidate.patch_file === patch.file);
          if (patchFile) {
            patchFile.operation = 'create';
          }
        }
      }
      patchContents.set(patch.file, content);
    }

    // Read intent
    const intentPath = path.join(loaded.extractedPath, 'patches', 'intent.md');
    const intent = await this.fileOps.readFile(intentPath);

    // @intent Pass verbose flag to PatchApplier to control log verbosity
    const applier = new PatchApplier(
      this.projectRoot,
      this.commandOptions.verbose,
      this.buildAiOptions(node, loaded),
    );
    const results = await applier.applyPatches(patchFiles, patchContents, intent);
    this.installPatchResults.push(...results);
    if (applier.inlineMergeDeferred > 0) {
      this.inlineMergeTotal += applier.inlineMergeDeferred;
      this.inlineMergeTasksPath = applier.inlineMergeTasksPath;
    }
    this.assertPatchApplicationSucceeded(results);

    const copyFiles = modulePatches.copyFiles;
    if (copyFiles.length > 0) {
      const copyResults = await applyCopyArtifacts({
        projectRoot: this.projectRoot,
        packageRoot: loaded.extractedPath,
        copyFiles,
      });
      const failedCopies = copyResults.filter((result) => !result.success);
      if (failedCopies.length > 0) {
        const failedPaths = failedCopies.map((result) => `${result.file_path}: ${result.error}`).join('\n  - ');
        throw new Error(`Failed to copy ${failedCopies.length} artifact(s):\n  - ${failedPaths}`);
      }
      Logger.info(`  Copied files: ${copyResults.length}`);
    }

    // 3. Track installation
    await this.tracker.recordInstallation({
      name: node.name,
      version: node.version,
      installedAt: new Date().toISOString(),
      dependencies: node.dependencies,
      'dependencies-one-of': node['dependencies-one-of'],
      resolvedOneOf: node.resolvedOneOf,
      ...this.monetizationRecord(node),
    });

  }

  // @intent Phase 4b: remember that the marketplace declared this package paid-on-deploy, so a production deploy knows to ask it
  private monetizationRecord(node: DependencyNode): { monetization?: MonetizationRecord } {
    const declared = this.paidGate?.monetizationOf(node.name, node.version);
    if (!declared) return {};
    const registry = normalizeRegistryUrl(PackageSourceConfigManager.getInstance().getRegistryUrl());
    return { monetization: { type: declared.type, registry, digest: monetizationDigest(registry, node.name, node.version, declared.type) } };
  }

  // @intent Resolve component keys from disk and from packages in the install plan.
  // Delegates to the shared definition in lib/module-component-availability.ts, reused by
  // module/install.ts's nested-host-dependency gating so both commands agree on "available."
  private async resolveInstallPlanComponentKeys(allNodes: DependencyNode[]): Promise<Set<string>> {
    return sharedResolveInstallPlanComponentKeys(allNodes, this.projectRoot);
  }

  // @intent Apply module patches only for installed or planned components.
  private filterModuleArtifactsForAvailableComponents(
    loaded: LoadedPackage,
    sourcePatches: LoadedPackage['manifest']['patches'],
    sourceCopyFiles: CopyArtifactManifestEntry[],
  ): {
    patches: any[];
    copyFiles: CopyArtifactManifestEntry[];
  } {
    return sharedFilterModuleArtifactsForAvailableComponents(
      loaded,
      sourcePatches,
      sourceCopyFiles,
      this.installPlanComponentKeys,
    );
  }

  private isModulePackage(loaded: LoadedPackage): boolean {
    return sharedIsModulePackage(loaded);
  }

  // @intent Resolve component metadata for legacy component-relative module manifests.
  private resolveModulePatchComponentKey(loaded: LoadedPackage, patch: any): string | undefined {
    return sharedResolveModulePatchComponentKey(loaded, patch);
  }

  // @intent Fail installs before recording state when patch work remains unresolved.
  // @intent Tell the active AI session where deferred inline merge tasks live
  private reportInlineMergeNextSteps(): void {
    if (this.inlineMergeTotal === 0 || this.options.json) {
      return;
    }
    const tasksPath =
      this.inlineMergeTasksPath ??
      path.join(this.projectRoot, INLINE_INSTALL_MERGE_BUNDLE_REL_POSIX, 'TASKS.md');
    Logger.warn(
      `\nInline AI: ${this.inlineMergeTotal} patch(es) could not auto-apply and were deferred.`,
    );
    Logger.warn(
      `NEXT STEPS (AI session): open ${INLINE_INSTALL_MERGE_BUNDLE_REL_POSIX}/TASKS.md and complete each merge in place.`,
    );
    Logger.warn(`Tasks file: ${tasksPath.replace(/\\/g, '/')}`);
  }

  private assertPatchApplicationSucceeded(results: PatchApplicationResult[]): void {
    // @intent Inline-deferred `requires_ai` patches are handed to the AI session, not failures
    const failed = results.filter(
      (result) => !result.success && !isInlineDeferredResult(result),
    );
    if (failed.length === 0) {
      return;
    }

    const failedPaths = failed.map((result) => `${result.file_path}: ${result.status}`).join('\n  - ');
    throw new Error(
      `Failed to apply ${failed.length} patch(es):\n  - ${failedPaths}\n\n` +
      'Installation was not recorded. Resolve the patch issues and retry.',
    );
  }
}


