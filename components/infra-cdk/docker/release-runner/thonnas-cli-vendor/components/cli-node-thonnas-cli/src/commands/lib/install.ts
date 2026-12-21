import * as fs from 'fs-extra';
import * as path from 'path';
import { CommandBase } from '../../lib/command-base';
import { InstallationTracker } from '../../lib/installation-tracker';
import { installLoadedLib } from '../../lib/lib-installer';
import { Logger } from '../../lib/logger';
import { PackageLoader, type PackageDownloadGate } from '../../lib/package-loader';
import { PaidInstallGate } from '../../lib/project-link/paid-install-gate';
import { ThonnasError } from '../../lib/errors';
import { assertGlobalRootIsolatedInTests, getGlobalRoot } from '../../lib/thonnas-paths';
import { PackageSourceConfigManager } from '../../lib/package-source-config';
import { OutputFormatter } from '../../lib/output-formatter';
import { GlobalOptions } from '../../lib/types';
import { VersionResolver } from '../../lib/version-resolver';
import { clearDiscoverCache } from '../../lib/discover-cache';
import { setDidEmitJson } from '../../lib/cli-output-options';
import { computeInstallPlanOrder } from '../../lib/install-plan-order';
import {
  createInstallGraphState,
  dedupeInstallGraphByName,
  resolveInstallDependencyGraphs,
  type InstallDependencyNode,
  type InstallGraphResolveState,
} from '../../lib/install-dependency-graph';
import { persistThonnasPackageLockAfterInstall } from '../../lib/thonnas-package-lock';
import { getLoadedPackageType } from '../../lib/package-dependency-policy';
import { ComponentInstallCommand } from '../component/install';
import { ModuleInstallCommand } from '../module/install';

export interface LibInstallOptions extends GlobalOptions {
  yes?: boolean;
  replaceDevLink?: boolean;
  /** Install under the global root (`~/.thonnas/libs`), not the project (FEAT-017). */
  global?: boolean;
}

type DependencyNode = InstallDependencyNode;

export class LibInstallCommand extends CommandBase {
  private transactionId: string;
  private projectRoot: string;
  private isGlobal: boolean;
  private packageLoader: PackageLoader;
  private tracker: InstallationTracker;
  private versionResolver: VersionResolver;
  private installGraphState: InstallGraphResolveState = createInstallGraphState();

  constructor(options: LibInstallOptions, private args: string[]) {
    super(options);
    this.transactionId = `lib-install-${Date.now()}`;
    this.isGlobal = options.global === true;
    // @intent Global mode ignores options.projectRoot (getGlobalOpts() sets it to the cwd project)
    this.projectRoot = this.isGlobal ? getGlobalRoot() : options.projectRoot ?? process.cwd();

    if (options.useLocalPackages) {
      const localPath = typeof options.useLocalPackages === 'string'
        ? options.useLocalPackages
        : undefined;
      PackageSourceConfigManager.getInstance().useLocalPackages(localPath);
      const displayPath = localPath || '.thonnas/packages/mocks/@thonnas';
      Logger.info(`📦 Using local packages from: ${displayPath}\n`);
    }

    this.packageLoader = new PackageLoader(
      this.projectRoot,
      undefined,
      this.isGlobal ? this.buildGlobalDownloadGuard() : undefined,
    );
    this.tracker = new InstallationTracker(this.projectRoot);
    this.versionResolver = new VersionResolver(this.projectRoot);
  }

  getCommandName(): string {
    return this.isGlobal ? 'lib:install -g' : 'lib:install';
  }

  // @usecase GlobalLibInstall@1.0.0
  // @intent Global installs have no linked project, so paid packages are refused before download
  private buildGlobalDownloadGuard(): PackageDownloadGate | undefined {
    const source = PackageSourceConfigManager.getInstance();
    if (!source?.isRemote?.()) return undefined;
    const gate = new PaidInstallGate({
      registryUrl: source.getRegistryUrl(),
      interactive: false,
      out: { info: () => undefined, warn: (message) => Logger.warn(message) },
    });
    return async (name, version) => {
      const pkg = await gate.classify(name, version);
      if (pkg.kind !== 'free' && pkg.kind !== 'unknown') {
        throw new ThonnasError(
          `${name}@${version} is a paid package (${pkg.monetizationType}). Paid packages need a linked project: ` +
            'install it inside your project with `thonnas install`, not with -g.',
          1,
        );
      }
    };
  }

  getTransactionId(): string {
    return this.transactionId;
  }

  // @intent Parse scoped package specs while preserving an optional explicit version
  private parsePackageSpec(spec: string): { name: string; version: string } {
    const lastAtIndex = spec.lastIndexOf('@');
    if (lastAtIndex > 0) {
      return {
        name: spec.substring(0, lastAtIndex),
        version: spec.substring(lastAtIndex + 1),
      };
    }
    return { name: spec, version: 'latest' };
  }

  private async filterAlreadyInstalled(nodes: DependencyNode[]): Promise<DependencyNode[]> {
    const toInstall: DependencyNode[] = [];
    for (const node of nodes) {
      if (await this.tracker.isInstalled(node.name, node.version)) {
        Logger.verbose(`✓ ${node.name}@${node.version} already installed (skipping)`);
      } else {
        toInstall.push(node);
      }
    }
    return toInstall;
  }

  async execute(): Promise<void> {
    try {
      if (this.isGlobal) {
        assertGlobalRootIsolatedInTests();
        // @intent Global installs need no git repo or clean tree; lock under the global root
        await this.runPreflightChecks({
          requiresGitRepo: false,
          requiresCleanGit: false,
          requiresLock: true,
          checkNodeVersion: true,
          lockRoot: this.projectRoot,
          lockWaitMs: 30_000,
        });
      } else {
        await this.runPreflightChecks({
          // @intent Libs write only under .thonnas/libs; a dirty tree (e.g. git hooks) is safe
          requiresCleanGit: false,
          requiresLock: true,
          checkNodeVersion: true,
        });
      }

      this.installGraphState = createInstallGraphState();
      const roots = await this.resolveLibInstallRoots();
      if (roots.libs.length === 0) {
        if (!this.isGlobal) await persistThonnasPackageLockAfterInstall({
          projectRoot: this.projectRoot,
          mode: 'merge',
          graph: [],
          dryRun: this.options.dryRun,
        });
        if (this.options.json) {
          setDidEmitJson();
          console.log(
            JSON.stringify({
              ok: true,
              libs: [],
              components: [],
              modules: [],
              skipped: roots.skipped ?? [],
              count: 0,
            }),
          );
        } else if (!this.options.quiet) {
          OutputFormatter.success('No libs to install');
        }
        return;
      }

      const uniqueGraph = await resolveInstallDependencyGraphs(
        roots.libs.map((root) => ({ name: root.name, versionRange: root.version })),
        {
          packageLoader: this.packageLoader,
          versionResolver: this.versionResolver,
          state: this.installGraphState,
        },
      );
      let toInstall = await this.filterAlreadyInstalled(dedupeInstallGraphByName(uniqueGraph));
      toInstall = computeInstallPlanOrder(toInstall);

      if (this.isGlobal) {
        await this.assertGraphIsLibsOnly(toInstall);
        await this.markRequestedRootsDirect(uniqueGraph);
        if (this.options.dryRun) {
          this.reportGlobalDryRun(toInstall);
          return;
        }
      }

      const installedLibs: Array<{ name: string; version: string; key: string; path: string }> = [];
      const installedComponents: string[] = [];
      const installedModules: string[] = [];
      const skipped: string[] = [...(roots.skipped ?? [])];

      for (const node of toInstall) {
        const loaded = await this.packageLoader.loadPackage(node.name, node.version);
        const packageType = getLoadedPackageType(loaded);
        if (packageType === 'lib') {
          const result = await installLoadedLib(loaded, {
            projectRoot: this.projectRoot,
            updateRootDependency: node.depth === 0 && !this.isGlobal,
            replaceDevLink: this.options.replaceDevLink === true,
            ...(this.isGlobal ? { global: true } : {}),
          });
          if (result.skipped) {
            skipped.push(result.key);
          } else {
            installedLibs.push(result);
          }
          await this.tracker.recordInstallation({
            name: node.name,
            version: node.version,
            installedAt: new Date().toISOString(),
            dependencies: node.dependencies,
            // @intent Record whether the lib was requested or pulled in, so lib remove can prune orphans
            ...(this.isGlobal ? { direct: node.depth === 0 } : {}),
          });
          continue;
        }

        if (packageType === 'module') {
          const nested = new ModuleInstallCommand(
            { ...this.options, yes: true, skipPreflight: true },
            [`${node.name}@${node.version}`],
          );
          await nested.execute();
          installedModules.push(`${node.name}@${node.version}`);
          continue;
        }

        const nested = new ComponentInstallCommand(
          { ...this.options, yes: true, skipPreflight: true },
          [`${node.name}@${node.version}`],
        );
        await nested.execute();
        installedComponents.push(`${node.name}@${node.version}`);
      }

      await clearDiscoverCache(this.projectRoot);

      if (!this.isGlobal) {
        await persistThonnasPackageLockAfterInstall({
          projectRoot: this.projectRoot,
          mode: 'merge',
          graph: uniqueGraph,
          dryRun: this.options.dryRun,
        });
      }

      const count =
        installedLibs.length + installedComponents.length + installedModules.length;
      if (this.options.json) {
        setDidEmitJson();
        console.log(
          JSON.stringify({
            ok: true,
            libs: installedLibs,
            components: installedComponents,
            modules: installedModules,
            skipped,
            count,
            ...(this.isGlobal ? { scope: 'global', home: path.join(this.projectRoot, '.thonnas') } : {}),
          }),
        );
      } else if (!this.options.quiet) {
        OutputFormatter.success(`Installed ${count} package(s) from lib graph(s)`);
        installedLibs.forEach((result) =>
          Logger.info(`  - lib ${result.name}@${result.version} (${result.path})`),
        );
        installedComponents.forEach((name) => Logger.info(`  - component ${name}`));
        installedModules.forEach((name) => Logger.info(`  - module ${name}`));
        if (skipped.length > 0) {
          Logger.info(`Skipped: ${skipped.join(', ')}`);
        }
      }
    } catch (error) {
      Logger.error(`Failed to install lib: ${(error as Error).message}`);
      throw error;
    } finally {
      await this.cleanup();
    }
  }

  // @intent Global installs accept libs only; reject before anything is installed (AC-1.4)
  private async assertGraphIsLibsOnly(nodes: DependencyNode[]): Promise<void> {
    for (const node of nodes) {
      const loaded = await this.packageLoader.loadPackage(node.name, node.version);
      const packageType = getLoadedPackageType(loaded);
      if (packageType !== 'lib') {
        throw new Error(
          `Only libs can be installed globally: ${node.name}@${node.version} is a ${packageType}. ` +
            'Install components and modules inside a project with `thonnas install`.',
        );
      }
    }
  }

  // @intent A lib already present as a dependency becomes a direct install when requested by name
  private async markRequestedRootsDirect(graph: DependencyNode[]): Promise<void> {
    if (this.options.dryRun) return;
    for (const node of graph.filter((n) => n.depth === 0)) {
      const existing = await this.tracker.getInstalled(node.name);
      if (existing && existing.direct === false) {
        await this.tracker.recordInstallation({ ...existing, direct: true });
      }
    }
  }

  // @intent Print the plan without writing the install tree, manifest or lock (AC-1.5)
  private reportGlobalDryRun(nodes: DependencyNode[]): void {
    const plan = nodes.map((node) => ({ name: node.name, version: node.version }));
    if (this.options.json) {
      setDidEmitJson();
      console.log(
        JSON.stringify({
          ok: true,
          dryRun: true,
          scope: 'global',
          home: path.join(this.projectRoot, '.thonnas'),
          libs: plan,
          count: plan.length,
        }),
      );
    } else if (!this.options.quiet) {
      OutputFormatter.info(`Dry run: would install ${plan.length} lib(s) under ${path.join(this.projectRoot, '.thonnas', 'libs')}`);
      plan.forEach((lib) => Logger.info(`  - ${lib.name}@${lib.version}`));
    }
  }

  // @intent Named spec must be a lib; no-arg installs declared root libs only (not root components/modules)
  private async resolveLibInstallRoots(): Promise<{
    libs: Array<{ name: string; version: string }>;
    skipped: string[];
  }> {
    if (this.isGlobal && this.args.length === 0) {
      throw new Error('Name a lib to install globally, e.g. `thonnas install @thonnas/sdk-thonnas -g`.');
    }
    if (this.args.length > 0) {
      const { name, version } = this.parsePackageSpec(this.args[0]);
      const resolvedVersion = await this.versionResolver.resolveVersion(name, version);
      const loaded = await this.packageLoader.loadPackage(name, resolvedVersion);
      if (getLoadedPackageType(loaded) !== 'lib') {
        if (this.isGlobal) {
          throw new Error(
            `Only libs can be installed globally: ${name}@${resolvedVersion} is a ${getLoadedPackageType(loaded)}. ` +
              'Install components and modules inside a project with `thonnas install`.',
          );
        }
        throw new Error(
          `${name}@${resolvedVersion} is not a lib (package_type=${getLoadedPackageType(loaded)}). Install that package with thonnas component install / thonnas module install, or install the lib that depends on it.`,
        );
      }
      return { libs: [{ name, version }], skipped: [] };
    }

    const manifestPath = path.join(this.projectRoot, 'thonnas-package.json');
    if (!(await fs.pathExists(manifestPath))) {
      throw new Error('No thonnas-package.json found. Run `thonnas init` first.');
    }
    const manifest = await fs.readJson(manifestPath);
    const dependencies = (manifest.dependencies ?? {}) as Record<string, string>;
    const libs: Array<{ name: string; version: string }> = [];
    const skipped: string[] = [];
    for (const [name, range] of Object.entries(dependencies)) {
      const resolvedVersion = await this.versionResolver.resolveVersion(name, range);
      const loaded = await this.packageLoader.loadPackage(name, resolvedVersion);
      if (getLoadedPackageType(loaded) === 'lib') {
        libs.push({ name, version: range });
      } else {
        skipped.push(`${name}@${resolvedVersion}`);
        Logger.info(
          `Skipping root ${getLoadedPackageType(loaded)} ${name}@${resolvedVersion} (not reached from a lib graph)`,
        );
      }
    }
    return { libs, skipped };
  }
}

