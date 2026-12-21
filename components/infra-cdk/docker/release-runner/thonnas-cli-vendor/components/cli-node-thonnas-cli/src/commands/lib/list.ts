/**
 * Lib list command - list installed Thonnas libs.
 */
import { CommandBase } from '../../lib/command-base';
import { discoverLibs } from '../../lib/discovery';
import { Logger } from '../../lib/logger';
import { OutputFormatter } from '../../lib/output-formatter';
import { GlobalOptions } from '../../lib/types';

export interface LibInfo {
  name: string;
  version: string;
  key: string;
  libType?: string;
  path: string;
}

export class LibListCommand extends CommandBase {
  getCommandName(): string {
    return 'lib list';
  }

  getTransactionId(): string {
    return 'none';
  }

  // @intent Discover installed libs from the default lib install root
  async getInstalledLibs(): Promise<LibInfo[]> {
    const projectRoot = this.options.projectRoot ?? process.cwd();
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
    await this.runPreflightChecks({
      requiresCleanGit: false,
      requiresLock: false,
      checkNodeVersion: false,
    });

    const libs = await this.getInstalledLibs();
    if (this.options.json) {
      console.log(JSON.stringify(libs, null, 2));
      return;
    }

    if (libs.length === 0) {
      OutputFormatter.info('No libs installed yet.');
      OutputFormatter.info('\nInstall libs with: thonnas lib install <package-name>');
      return;
    }

    OutputFormatter.info(`Found ${libs.length} installed lib(s):\n`);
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

