/**
 * Lib ci command — deploy recopies of locked libs. Never writes lock or manifest.
 */
import * as fs from 'fs-extra';
import * as path from 'path';
import { CommandBase } from '../../lib/command-base';
import { InstallationTracker } from '../../lib/installation-tracker';
import { installLoadedLib } from '../../lib/lib-installer';
import {
  collectMissingLibPeers,
  listLockedLibEntries,
  wipeUnrecordedLibCopies,
} from '../../lib/lib-ci';
import { Logger } from '../../lib/logger';
import { PackageLoader } from '../../lib/package-loader';
import { PackageSourceConfigManager } from '../../lib/package-source-config';
import { OutputFormatter } from '../../lib/output-formatter';
import { GlobalOptions } from '../../lib/types';
import { setDidEmitJson } from '../../lib/cli-output-options';
import {
  loadThonnasPackageLock,
  validateLockAgainstManifest,
  type ThonnasPackageManifestForLock,
} from '../../lib/thonnas-package-lock';
import { getLoadedPackageType } from '../../lib/package-dependency-policy';

export interface LibCiOptions extends GlobalOptions {
  replaceDevLink?: boolean;
}

export class LibCiCommand extends CommandBase {
  private readonly extraArgs: string[];
  private readonly ciOptions: LibCiOptions;
  private projectRoot: string;
  private packageLoader: PackageLoader;
  private tracker: InstallationTracker;

  constructor(options: LibCiOptions, extraArgs: string[] = []) {
    super(options);
    this.ciOptions = options;
    this.extraArgs = extraArgs;
    this.projectRoot = options.projectRoot ?? process.cwd();

    if (options.useLocalPackages) {
      const localPath = typeof options.useLocalPackages === 'string' ? options.useLocalPackages : undefined;
      PackageSourceConfigManager.getInstance().useLocalPackages(localPath);
    }

    this.packageLoader = new PackageLoader(this.projectRoot);
    this.tracker = new InstallationTracker(this.projectRoot);
  }

  getCommandName(): string {
    return 'lib ci';
  }

  getTransactionId(): string {
    return `lib-ci-${Date.now()}`;
  }

  async execute(): Promise<void> {
    try {
      if (this.extraArgs.length > 0) {
        throw new Error(
          'thonnas lib ci does not take a package argument. It recopies every locked lib. Usage: thonnas lib ci',
        );
      }

      await this.runPreflightChecks({
        requiresCleanGit: false,
        requiresLock: true,
        checkNodeVersion: true,
        requiresGitRepo: true,
      });

      const manifestPath = path.join(this.projectRoot, 'thonnas-package.json');
      if (!(await fs.pathExists(manifestPath))) {
        throw new Error('No thonnas-package.json found. Run `thonnas init` first.');
      }
      const manifest = (await fs.readJson(manifestPath)) as ThonnasPackageManifestForLock;
      const rootDeps = manifest.dependencies ?? {};
      const lock = await loadThonnasPackageLock(this.projectRoot);
      const lockedLibs = lock ? listLockedLibEntries(lock) : [];

      if (Object.keys(rootDeps).length === 0 && (!lock || Object.keys(lock.packages).length === 0)) {
        await this.emitSuccess({ libs: [], skipped: [], count: 0 });
        return;
      }

      if (!lock) {
        throw new Error(
          'thonnas-package-lock.json is missing. Run `thonnas install` or `thonnas lib install` on an authoring machine and commit the lock, then retry `thonnas lib ci`.',
        );
      }

      const validation = validateLockAgainstManifest(lock, manifest, { libsOnly: true });
      if (!validation.valid) {
        throw new Error(
          `Lock does not match the libs in thonnas-package.json:\n- ${validation.errors.join('\n- ')}\nRe-author with \`thonnas install\` or \`thonnas lib install\` and commit the lock. lib ci does not repair the lock.`,
        );
      }

      const missingPeers = await collectMissingLibPeers(this.projectRoot, lock, this.tracker);
      if (missingPeers.length > 0) {
        const error = `Locked lib peers are missing or the wrong version on disk:\n- ${missingPeers
          .map((peer) => `${peer.name}@${peer.version} (${peer.package_type}, ${peer.detail})`)
          .join('\n- ')}\nAuthor and commit that component/module source, then retry lib ci.`;
        if (this.options.json) {
          setDidEmitJson();
          console.log(
            JSON.stringify({
              ok: false,
              libs: [],
              skipped: [],
              missing_peers: missingPeers,
              count: 0,
              error,
            }),
          );
        }
        throw new Error(error);
      }

      if (this.options.dryRun) {
        await this.emitSuccess({
          libs: lockedLibs.map((entry) => entry.name),
          skipped: [],
          count: lockedLibs.length,
        });
        return;
      }

      await wipeUnrecordedLibCopies(this.projectRoot);

      const installed: string[] = [];
      const skipped: string[] = [];
      for (const entry of lockedLibs) {
        const loaded = await this.packageLoader.loadPackage(entry.name, entry.version);
        const artifactType = getLoadedPackageType(loaded);
        if (artifactType !== 'lib') {
          throw new Error(
            `Lock lists ${entry.name}@${entry.version} as a lib, but the downloaded artifact has package_type=${artifactType}.`,
          );
        }
        const result = await installLoadedLib(loaded, {
          projectRoot: this.projectRoot,
          updateRootDependency: false,
          replaceDevLink: this.ciOptions.replaceDevLink === true,
        });
        if (result.skipped) {
          skipped.push(result.key);
        } else {
          installed.push(result.key);
        }
      }

      await this.emitSuccess({ libs: installed, skipped, count: installed.length });
    } catch (error) {
      Logger.error(`lib ci failed: ${(error as Error).message}`);
      throw error;
    } finally {
      await this.cleanup();
    }
  }

  private async emitSuccess(payload: { libs: string[]; skipped: string[]; count: number }): Promise<void> {
    if (this.options.json) {
      setDidEmitJson();
      console.log(JSON.stringify({ ok: true, ...payload }));
      return;
    }
    if (!this.options.quiet) {
      OutputFormatter.success(`lib ci copied ${payload.count} lib(s)`);
      if (payload.skipped.length > 0) {
        Logger.info(`Skipped dest-linked libs: ${payload.skipped.join(', ')}`);
      }
    }
  }
}

