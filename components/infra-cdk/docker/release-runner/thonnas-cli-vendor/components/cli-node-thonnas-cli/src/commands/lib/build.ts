/**
 * Lib build command - copy package-ready lib content into dist/.
 */
import * as path from 'path';
import { CommandBase } from '../../lib/command-base';
import { LibPackageGenerator } from '../../lib/lib-package-generator';
import { Logger } from '../../lib/logger';
import { OutputFormatter } from '../../lib/output-formatter';
import { formatPathForShellCopyPaste } from '../../lib/shell-display-path';
import { GlobalOptions } from '../../lib/types';

export interface LibBuildOptions {
  outputDir?: string;
  prevVersion?: string;
}

export class LibBuildCommand extends CommandBase {
  constructor(
    options: GlobalOptions,
    private readonly libPath: string,
    private readonly buildOptions: LibBuildOptions = {},
  ) {
    super(options);
  }

  getCommandName(): string {
    return 'lib build';
  }

  getTransactionId(): string {
    return `lib-build-${path.basename(this.libPath)}-${Date.now()}`;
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
      const result = await generator.buildDist(
        this.libPath,
        this.buildOptions.outputDir,
        this.buildOptions.prevVersion,
      );

      if (this.options.json) {
        OutputFormatter.success('Lib build complete', result);
      } else if (!this.options.quiet) {
        OutputFormatter.success('Lib build complete');
        Logger.info(`  Output: ${formatPathForShellCopyPaste(result.packageDir)}`);
        Logger.info(`  Files: ${result.fileCount}`);
        if (result.update) {
          Logger.info(
            `  Update: +${result.update.added} ~${result.update.modified} -${result.update.deleted}` +
              (result.fromVersion ? ` (from ${result.fromVersion})` : ''),
          );
        }
        Logger.info('');
        Logger.info('Next steps:');
        Logger.info(`  1. thonnas lib pack ${formatPathForShellCopyPaste(this.libPath)}`);
        Logger.info('  2. thonnas publish <tarball>');
      }

      process.exitCode = 0;
    } catch (error: any) {
      OutputFormatter.error(`Lib build failed: ${error.message}`);
      process.exitCode = 1;
    }
  }
}

