/**
 * Lib list command - list installed Thonnas libs.
 */
import { CommandBase } from '../../lib/command-base';
import { discoverLibs } from '../../lib/discovery';
import { Logger } from '../../lib/logger';
import { OutputFormatter } from '../../lib/output-formatter';
import { GlobalOptions } from '../../lib/types';
import { assertGlobalRootIsolatedInTests, getGlobalRoot } from '../../lib/thonnas-paths';
import * as path from 'path';

export interface LibInfo {
  name: string;
  version: string;
  key: string;
  libType?: string;
  path: string;
}

export interface LibListOptions extends GlobalOptions {
  /** List libs under the global root (`~/.thonnas/libs`) instead of the project (FEAT-017). */
  global?: boolean;
}

export class LibListCommand extends CommandBase {
  private isGlobal: boolean;

  constructor(options: LibListOptions) {
    super(options);
    this.isGlobal = options.global === true;
  }

  getCommandName(): string {
    return this.isGlobal ? 'lib list -g' : 'lib list';
  }

  getTransactionId(): string {
    return 'none';
  }

  // @intent Discover installed libs from the default lib install root
  async getInstalledLibs(): Promise<LibInfo[]> {
    // @intent Global mode ignores options.projectRoot (getGlobalOpts() sets it to the cwd project)
    const projectRoot = this.isGlobal ? getGlobalRoot() : this.options.projectRoot ?? process.cwd();
    const libs = await discoverLibs(projectRoot);
    return libs
      .map((lib) => ({
        name: lib.name,
        version: lib.version,
        key: lib.key,
        libType: lib.libType,
        path: lib.path,
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  async execute(): Promise<void> {
    if (this.isGlobal) assertGlobalRootIsolatedInTests();
    await this.runPreflightChecks({
      ...(this.isGlobal ? { requiresGitRepo: false } : {}),
      requiresCleanGit: false,
      requiresLock: false,
      checkNodeVersion: false,
    });

    const libs = await this.getInstalledLibs();
    if (this.options.json) {
      // Project scope keeps the bare array (backward compatible); global adds scope and home
      console.log(
        JSON.stringify(
          this.isGlobal ? { scope: 'global', home: path.join(getGlobalRoot(), '.thonnas'), libs } : libs,
          null,
          2,
        ),
      );
      return;
    }

    if (libs.length === 0) {
      OutputFormatter.info(this.isGlobal ? 'No libs installed globally yet.' : 'No libs installed yet.');
      OutputFormatter.info(
        this.isGlobal
          ? '\nInstall libs with: thonnas install <package-name> -g'
          : '\nInstall libs with: thonnas lib install <package-name>',
      );
      return;
    }

    OutputFormatter.info(
      `Found ${libs.length} ${this.isGlobal ? 'globally installed' : 'installed'} lib(s):\n`,
    );
    const nameWidth = Math.max(24, ...libs.map((lib) => lib.name.length));
    const versionWidth = 10;
    const keyWidth = Math.max(16, ...libs.map((lib) => lib.key.length));
    const header =
      'NAME'.padEnd(nameWidth + 2) +
      'VERSION'.padEnd(versionWidth + 2) +
      'KEY'.padEnd(keyWidth + 2) +
      'TYPE';
    console.log(header);
    console.log('-'.repeat(header.length));
    for (const lib of libs) {
      console.log(
        lib.name.padEnd(nameWidth + 2) +
          lib.version.padEnd(versionWidth + 2) +
          lib.key.padEnd(keyWidth + 2) +
          (lib.libType || 'unknown')
      );
    }
    Logger.info('');
  }
}

