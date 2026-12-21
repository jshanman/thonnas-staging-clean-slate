/**
 * Lib build command - copy package-ready lib content into dist/.
 */
import { enforceBuildScope } from '../../lib/scope-check';
import * as path from 'path';
import { CommandBase } from '../../lib/command-base';
import { LibPackageGenerator } from '../../lib/lib-package-generator';
import { Logger } from '../../lib/logger';
import { OutputFormatter } from '../../lib/output-formatter';
import { formatPathForShellCopyPaste } from '../../lib/shell-display-path';
import { GlobalOptions } from '../../lib/types';
import { BaselineUnresolvedError } from '../../lib/errors';
import { acquire, resolveBaseline, type BaselineHandle, type BaselinePlan, type BaselineRequest } from '../../lib/prev-baseline';
// Pure helpers are imported from their own file (not the barrel) so tests can mock the barrel alone
import {
  describeBaseline,
  findBaselineFlagConflict,
  releaseBaseline,
  unscopedPackageName,
} from '../../lib/prev-baseline/command-baseline';

export interface LibBuildOptions {
  outputDir?: string;
  /** Path to a previous lib checkout. Skips tag auto-detection. */
  prevVersion?: string;
  /** Previous release as a version or any git ref (`--prev-ref`); read from git, no checkout needed. */
  prevRef?: string;
  /** Build the full copy only; do not auto-detect a previous release (`--no-update-set`). */
  noUpdateSet?: boolean;
}

// @usecase LibBuild@1.0.0
export class LibBuildCommand extends CommandBase {
  /** Previous-release baseline for this run; released in `finally`. */
  private baseline?: BaselineHandle;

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
    // Git is not a preflight requirement: --no-update-set and --prev-version must keep working outside
    // a repository. The baseline resolver raises the not-git error (exit 3) only when it needs git.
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

    let succeeded = false;
    this.baseline = undefined;
    try {
      // @intent Validate the lib first so its own error wins over a baseline error (same order as component build)
      const generator = new LibPackageGenerator();
      const pkg = await generator.validateBuildInputs(this.libPath);

      // @intent Fail fast on an unresolvable previous release, before copying anything (AC-6.1)
      const libRoot = path.resolve(this.libPath);
      // @intent Check the package scope before copying anything; no default scope (AC-4.1, 4.2, 4.6)
      if (!(await enforceBuildScope(pkg.name, libRoot, this.options.quiet))) return;
      const name = pkg.name as string;
      const baselineRequest: BaselineRequest = {
        kind: 'lib',
        buildRoot: libRoot,
        packageName: name,
        unscopedName: unscopedPackageName(name),
        currentVersion: pkg.version,
        prevVersionPath: this.buildOptions.prevVersion,
        prevRef: this.buildOptions.prevRef,
        // @intent A lib package is the latest code only (it is installed by clean replace, never patched), so no update set is built;
        // --prev-version / --prev-ref / --no-update-set stay accepted for old scripts and are ignored.
        noUpdateSet: true,
        quiet: this.options.quiet,
      };
      const baselinePlan: BaselinePlan = await resolveBaseline(baselineRequest);

      // @intent Create the snapshot only after validation, just before generating (nothing left on failure)
      const result = await generator.buildDist(this.libPath, this.buildOptions.outputDir, async () => {
        this.baseline = await acquire(baselinePlan, baselineRequest);
        return this.baseline.path;
      });

      if (this.options.json) {
        OutputFormatter.success('Lib build complete', {
          ...result,
          baseline: describeBaseline(this.baseline, result.fromVersion),
        });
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
      succeeded = true;
    } catch (error: any) {
      if (error instanceof BaselineUnresolvedError) {
        // @intent Keep exit code 3 (not the generic 1) so callers can tell "no baseline" from other failures
        OutputFormatter.error(error.message);
        process.exitCode = error.exitCode;
      } else {
        OutputFormatter.error(`Lib build failed: ${error.message}`);
        process.exitCode = 1;
      }
    } finally {
      const handle = this.baseline;
      this.baseline = undefined;
      await releaseBaseline(handle, succeeded);
    }
  }
}

