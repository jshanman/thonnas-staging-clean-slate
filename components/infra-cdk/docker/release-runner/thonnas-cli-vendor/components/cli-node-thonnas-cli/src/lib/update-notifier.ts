/**
 * Update notifier for checking CLI updates
 */

import * as path from 'path';
import * as fs from 'fs-extra';
import { Logger } from './logger';
import { OutputFormatter } from './output-formatter';
import { CLI_VERSION } from './cli-version';

class UpdateNotifierClass {
  private packageJson: any = null;

  /**
   * Load package metadata (thonnas-package.json preferred, then package.json)
   */
  private async loadPackageJson(): Promise<any> {
    if (this.packageJson) {
      return this.packageJson;
    }

    try {
      const baseDir = path.join(__dirname, '../..');
      for (const name of ['thonnas-package.json', 'package.json']) {
        const pkgPath = path.join(baseDir, name);
        if (await fs.pathExists(pkgPath)) {
          this.packageJson = await fs.readJson(pkgPath);
          return this.packageJson;
        }
      }
      const cwdPkg = path.join(process.cwd(), 'thonnas-package.json');
      if (await fs.pathExists(cwdPkg)) {
        this.packageJson = await fs.readJson(cwdPkg);
        return this.packageJson;
      }
      const cwdPackage = path.join(process.cwd(), 'package.json');
      if (await fs.pathExists(cwdPackage)) {
        this.packageJson = await fs.readJson(cwdPackage);
        return this.packageJson;
      }
      throw new Error('package.json not found');
    } catch (error) {
      Logger.debug(`Failed to load package.json: ${(error as Error).message}`);
      return { name: '@thonnas/cli', version: '0.0.0' };
    }
  }

  /**
   * Check for updates and notify if available
   * Non-blocking, runs in background
   */
  async checkForUpdates(): Promise<void> {
    try {
      // Skip in JSON mode or quiet mode
      if (
        OutputFormatter.isJsonMode() ||
        process.env.QUIET ||
        process.env.THONNAS_SKIP_UPDATE_NOTIFIER === 'true'
      ) {
        return;
      }

      const pkg = await this.loadPackageJson();

      // Lazy-load ESM-only dependency to avoid CJS require issues
      const { default: updateNotifier } = await import('update-notifier');

      // Create notifier with 24-hour cache
      const notifier = updateNotifier({
        pkg,
        updateCheckInterval: 1000 * 60 * 60 * 24, // 24 hours
      });

      // Display update notification if available
      if (notifier.update) {
        const { latest, current } = notifier.update;
        
        Logger.info('');
        Logger.info('╭─────────────────────────────────────────────╮');
        Logger.info('│                                             │');
        Logger.info(`│   Update available: ${current} → ${latest}   │`);
        Logger.info('│                                             │');
        Logger.info('│   Run the following to update:             │');
        Logger.info('│   npm install -g @thonnas/cli              │');
        Logger.info('│                                             │');
        Logger.info('╰─────────────────────────────────────────────╯');
        Logger.info('');
      }
    } catch (error) {
      // Silently fail - update checking is non-critical
      Logger.debug(`Update check failed: ${(error as Error).message}`);
    }
  }

  /**
   * Get current CLI version (build-injected when SEA, else thonnas-package.json / package.json)
   */
  async getCurrentVersion(): Promise<string> {
    if (CLI_VERSION) {
      return CLI_VERSION;
    }
    const pkg = await this.loadPackageJson();
    return pkg.version || '0.0.0';
  }

  /**
   * Get CLI package name
   */
  async getPackageName(): Promise<string> {
    const pkg = await this.loadPackageJson();
    return pkg.name || '@thonnas/cli';
  }
}

// Export singleton instance
export const UpdateNotifier = new UpdateNotifierClass();


