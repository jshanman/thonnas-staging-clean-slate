/**
 * Module List Command - List installed modules in the project
 */

import { CommandBase } from '../../lib/command-base';
import { isDirectoryOrSymlinkToDir } from '../../lib/discovery';
import { Logger } from '../../lib/logger';
import { OutputFormatter } from '../../lib/output-formatter';
import { PackageParser } from '../../lib/package-parser';
import * as fs from 'fs-extra';
import * as path from 'path';

/**
 * Module information for display
 */
export interface ModuleInfo {
  name: string;
  version: string;
  component: string;
  useCases: string[];
  strategies: string[];
}

/**
 * Module List Command - Lists all installed modules
 */
export class ModuleListCommand extends CommandBase {
  /**
   * Execute the module list command
   */
  async execute(): Promise<void> {
    Logger.info('Listing installed modules...\n');

    // Run pre-flight checks (minimal - just verify it's a git repo)
    await this.runPreflightChecks({
      requiresCleanGit: false,
      requiresLock: false,
      checkNodeVersion: false,
    });

    try {
      // Find all modules in the project
      const modules = await this.findInstalledModules();

      if (modules.length === 0) {
        OutputFormatter.info('No modules installed yet.');
        OutputFormatter.info(
          '\nInstall modules with: thonnas install <module-name>'
        );
        return;
      }

      // Display modules
      if (this.options.json) {
        this.displayAsJson(modules);
      } else {
        this.displayAsTable(modules);
      }
    } catch (error) {
      Logger.error(`Failed to list modules: ${(error as Error).message}`);
      throw error;
    }
  }

  /**
   * Get all installed modules in the project.
   * Public helper for thonnas list and other consumers.
   * @returns Array of module information
   */
  async getInstalledModules(): Promise<ModuleInfo[]> {
    return this.findInstalledModules();
  }

  /**
   * Find all installed modules in the project
   * @returns Array of module information
   * @private
   */
  private async findInstalledModules(): Promise<ModuleInfo[]> {
    const modules: ModuleInfo[] = [];
    const projectRoot = process.cwd();

    // Search for thonnas-package.json files in common locations
    const searchPaths = [
      'components',          // Component directories
      'api/src/modules',     // NestJS modules
      'web/src/modules',     // Angular modules
      'mobile/lib/modules',  // Flutter modules
    ];

    for (const searchPath of searchPaths) {
      const fullPath = path.join(projectRoot, searchPath);

      if (await fs.pathExists(fullPath)) {
        await this.searchForModules(fullPath, searchPath.split('/')[0], modules);
      }
    }

    // Sort by name
    modules.sort((a, b) => a.name.localeCompare(b.name));

    return modules;
  }

  /**
   * Recursively search for modules in a directory
   * @param directory Directory to search
   * @param componentName Component name (for display)
   * @param modules Array to accumulate modules
   * @private
   */
  private async searchForModules(
    directory: string,
    componentName: string,
    modules: ModuleInfo[]
  ): Promise<void> {
    try {
      const entries = await fs.readdir(directory, { withFileTypes: true });

      for (const entry of entries) {
        const fullPath = path.join(directory, entry.name);

        const isDir = await isDirectoryOrSymlinkToDir(fullPath);
        if (isDir) {
          // Check for thonnas-package.json in this directory
          const packagePath = await PackageParser.findPackageJson(fullPath);

          if (packagePath) {
            try {
              const pkg = await PackageParser.parseThonnasPackage(packagePath);

              // Only include module packages
              if (pkg.thonnas.package_type === 'module') {
                modules.push({
                  name: pkg.name,
                  version: pkg.version,
                  component: pkg.thonnas.component_type || componentName,
                  useCases: pkg.thonnas.use_cases?.map((uc) => `${uc.name}@${uc.version}`) || [],
                  strategies: pkg.thonnas.implements_strategies || [],
                });
              }
            } catch (error) {
              Logger.warn(`Failed to parse package at ${packagePath}`);
            }
          }

          // Recurse into subdirectories (up to 3 levels deep)
          const depth = fullPath.split(path.sep).length - directory.split(path.sep).length;
          if (depth < 3) {
            await this.searchForModules(fullPath, componentName, modules);
          }
        }
      }
    } catch (error) {
      Logger.debug(`Failed to search ${directory}: ${(error as Error).message}`);
    }
  }

  /**
   * Display modules as a formatted table
   * @param modules Array of module information
   * @private
   */
  private displayAsTable(modules: ModuleInfo[]): void {
    OutputFormatter.info(`Found ${modules.length} installed module(s):\n`);

    // Calculate column widths
    const nameWidth = Math.max(
      20,
      ...modules.map((m) => m.name.length)
    );
    const versionWidth = 10;
    const componentWidth = Math.max(
      15,
      ...modules.map((m) => m.component.length)
    );

    // Print header
    const header =
      'NAME'.padEnd(nameWidth + 2) +
      'VERSION'.padEnd(versionWidth + 2) +
      'COMPONENT'.padEnd(componentWidth + 2) +
      'USE CASES';

    console.log(header);
    console.log('─'.repeat(header.length));

    // Print rows
    for (const module of modules) {
      const useCasesStr = module.useCases.length > 0
        ? module.useCases.join(', ')
        : '(none)';

      console.log(
        module.name.padEnd(nameWidth + 2) +
        module.version.padEnd(versionWidth + 2) +
        module.component.padEnd(componentWidth + 2) +
        useCasesStr
      );

      // Print strategies if any
      if (module.strategies.length > 0) {
        console.log(
          ''.padEnd(nameWidth + 2) +
          ''.padEnd(versionWidth + 2) +
          ''.padEnd(componentWidth + 2) +
          `↳ Strategies: ${module.strategies.join(', ')}`
        );
      }
    }

    console.log('');
  }

  /**
   * Display modules as JSON
   * @param modules Array of module information
   * @private
   */
  private displayAsJson(modules: ModuleInfo[]): void {
    console.log(JSON.stringify(modules, null, 2));
  }

  /**
   * Get the command name
   * @returns Command name
   */
  getCommandName(): string {
    return 'module list';
  }

  /**
   * Get the transaction ID
   * @returns Transaction ID (none for list command)
   */
  getTransactionId(): string {
    return 'none';
  }
}


