import * as fs from 'fs-extra';
import * as path from 'path';
import { CommandBase } from '../../lib/command-base';
import { InstallationTracker } from '../../lib/installation-tracker';
import { installLoadedLib } from '../../lib/lib-installer';
import { Logger } from '../../lib/logger';
import { PackageLoader } from '../../lib/package-loader';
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
}

type DependencyNode = InstallDependencyNode;

export class LibInstallCommand extends CommandBase {
  private transactionId: string;
  private projectRoot: string;
  private packageLoader: PackageLoader;
  private tracker: InstallationTracker;
  private versionResolver: VersionResolver;
  private installGraphState: InstallGraphResolveState = createInstallGraphState();

  constructor(options: LibInstallOptions, private args: string[]) {
    super(options);
    this.transactionId = `lib-install-${Date.now()}`;
    this.projectRoot = options.projectRoot ?? process.cwd();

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
    this.versionResolver = new VersionResolver(this.projectRoot);
  }

  getCommandName(): string {
    return 'lib:install';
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
      await this.runPreflightChecks({
        requiresCleanGit: true,
        allowInitOnlyDirty: true,
        requiresLock: true,
        checkNodeVersion: true,
      });

      this.installGraphState = createInstallGraphState();
      const roots = await this.resolveLibInstallRoots();
      if (roots.libs.length === 0) {
        await persistThonnasPackageLockAfterInstall({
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
            updateRootDependency: node.depth === 0,
            replaceDevLink: this.options.replaceDevLink === true,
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

      await persistThonnasPackageLockAfterInstall({
        projectRoot: this.projectRoot,
        mode: 'merge',
        graph: uniqueGraph,
        dryRun: this.options.dryRun,
      });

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

  // @intent Named spec must be a lib; no-arg installs declared root libs only (not root components/modules)
  private async resolveLibInstallRoots(): Promise<{
    libs: Array<{ name: string; version: string }>;
    skipped: string[];
  }> {
    if (this.args.length > 0) {
      const { name, version } = this.parsePackageSpec(this.args[0]);
      const resolvedVersion = await this.versionResolver.resolveVersion(name, version);
      const loaded = await this.packageLoader.loadPackage(name, resolvedVersion);
      if (getLoadedPackageType(loaded) !== 'lib') {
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

