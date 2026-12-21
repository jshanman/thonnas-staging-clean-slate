/**
 * Lib pack command - create .tgz and .meta.json from lib dist artifacts.
 */
import * as fs from 'fs-extra';
import * as path from 'path';
import { CommandBase } from '../../lib/command-base';
import { LibPackageGenerator } from '../../lib/lib-package-generator';
import { Logger } from '../../lib/logger';
import { OutputFormatter } from '../../lib/output-formatter';
import { getPackageDistParts } from '../../lib/package-naming';
import { formatPathForShellCopyPaste } from '../../lib/shell-display-path';
import { GlobalOptions } from '../../lib/types';

export interface LibPackOptions {
  distDir?: string;
}

export class LibPackCommand extends CommandBase {
  constructor(
    options: GlobalOptions,
    private readonly libPath: string | undefined,
    private readonly packOptions: LibPackOptions = {},
  ) {
    super(options);
  }

  getCommandName(): string {
    return 'lib pack';
  }

  getTransactionId(): string {
    return `lib-pack-${path.basename(this.libPath || this.packOptions.distDir || 'dist')}-${Date.now()}`;
  }

  async execute(): Promise<void> {
    await this.runPreflightChecks({
      requiresCleanGit: false,
      requiresLock: false,
      checkNodeVersion: false,
      requiresGitRepo: false,
    });

    try {
      const generator = new LibPackageGenerator();
      const packageDir = await this.resolvePackageDir(generator);
      const pkg = await generator.readAndValidateLibPackage(packageDir);
      const result = await generator.packDist(packageDir);
      const stats = await fs.stat(result.tarballPath);

      if (this.options.json) {
        OutputFormatter.success('Lib packed successfully', {
          package: pkg.name,
          version: pkg.version,
          tarball: result.tarballPath,
          metadata: result.metaPath,
          size: stats.size,
        });
      } else if (!this.options.quiet) {
        OutputFormatter.success(`Lib "${pkg.name}" packed successfully`);
        Logger.info(`  Tarball: ${formatPathForShellCopyPaste(result.tarballPath)} (${(stats.size / 1024).toFixed(1)} KB)`);
        Logger.info(`  Metadata: ${formatPathForShellCopyPaste(result.metaPath)}`);
        Logger.info('');
        Logger.info('Next step:');
        Logger.info(`  thonnas publish ${formatPathForShellCopyPaste(result.tarballPath)}`);
      }

      process.exitCode = 0;
    } catch (error: any) {
      OutputFormatter.error(`Lib pack failed: ${error.message}`);
      process.exitCode = 1;
    }
  }

  private async resolvePackageDir(generator: LibPackageGenerator): Promise<string> {
    if (this.packOptions.distDir) {
      const distDir = path.resolve(process.cwd(), this.packOptions.distDir);
      if (!(await fs.pathExists(distDir))) {
        throw new Error(`Dist package directory does not exist: ${distDir}`);
      }
      return distDir;
    }

    if (!this.libPath) {
      throw new Error('Lib path required unless --dist-dir is provided.');
    }

    const libRoot = path.resolve(process.cwd(), this.libPath);
    const pkg = await generator.readAndValidateLibPackage(libRoot);
    const { scopeDir, packageDirName } = getPackageDistParts(pkg);
    const packageDir = path.join(libRoot, 'dist', scopeDir, packageDirName);
    if (!(await fs.pathExists(packageDir))) {
      throw new Error(
        `No dist artifacts found at ${packageDir}. Run "thonnas lib build ${this.libPath}" first, or pass --dist-dir.`,
      );
    }
    return packageDir;
  }
}

