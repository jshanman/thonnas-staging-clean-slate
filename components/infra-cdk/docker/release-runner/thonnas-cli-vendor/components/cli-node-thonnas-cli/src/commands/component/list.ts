/**
 * Component List Command - List installed components in the project
 */

import { CommandBase } from '../../lib/command-base';
import { isDirectoryOrSymlinkToDir } from '../../lib/discovery';
import { Logger } from '../../lib/logger';
import { OutputFormatter } from '../../lib/output-formatter';
import { PackageParser } from '../../lib/package-parser';
import * as fs from 'fs-extra';
import * as path from 'path';

/**
 * Component information for display
 */
export interface ComponentInfo {
  name: string;
  version: string;
  componentType: string;
  strategies: string[];
}

/**
 * Component List Command - Lists all installed components
 */
export class ComponentListCommand extends CommandBase {
  /**
   * Execute the component list command
   */
  async execute(): Promise<void> {
    Logger.info('Listing installed components...\n');

    // Run pre-flight checks (minimal - just verify it's a git repo)
    await this.runPreflightChecks({
      requiresCleanGit: false,
      requiresLock: false,
      checkNodeVersion: false,
    });

    try {
      // Find all components in the project
      const components = await this.getInstalledComponents();

      if (components.length === 0) {
        OutputFormatter.info('No components installed yet.');
        OutputFormatter.info(
          '\nInstall components with: thonnas component install <component-name>'
        );
        return;
      }

      // Display components
      if (this.options.json) {
        this.displayAsJson(components);
      } else {
        this.displayAsTable(components);
      }
    } catch (error) {
      Logger.error(`Failed to list components: ${(error as Error).message}`);
      throw error;
    }
  }

  /**
   * Get all installed components in the project
   * Public helper method for module installer to discover installed components
   * @returns Array of component information
   */
  async getInstalledComponents(): Promise<ComponentInfo[]> {
    const components: ComponentInfo[] = [];
    const projectRoot = process.cwd();

    // Search for thonnas-package.json files in component locations
    const searchPaths = [
      'components',  // Standard components directory
      '.',           // Root-level components (e.g., api, web, mobile at root)
    ];

    for (const searchPath of searchPaths) {
      const fullPath = path.join(projectRoot, searchPath);

      if (await fs.pathExists(fullPath)) {
        await this.searchForComponents(fullPath, searchPath === '.' ? 1 : 2, components);
      }
    }

    // Sort by name
    components.sort((a, b) => a.name.localeCompare(b.name));

    return components;
  }

  /**
   * Recursively search for components in a directory
   * @param directory Directory to search
   * @param maxDepth Maximum depth to search (components are typically top-level)
   * @param components Array to accumulate components
   * @private
   */
  private async searchForComponents(
    directory: string,
    maxDepth: number,
    components: ComponentInfo[]
  ): Promise<void> {
    try {
      const entries = await fs.readdir(directory, { withFileTypes: true });

      for (const entry of entries) {
        // Skip node_modules and hidden directories
        if (entry.name.startsWith('.') || entry.name === 'node_modules') {
          continue;
        }

        const fullPath = path.join(directory, entry.name);

        const isDir = await isDirectoryOrSymlinkToDir(fullPath);
        if (isDir) {
          // Check for thonnas-package.json in this directory
          const packagePath = await PackageParser.findPackageJson(fullPath);

          if (packagePath) {
            try {
              const pkg = await PackageParser.parseThonnasPackage(packagePath);

              // Only include component packages
              if (pkg.thonnas.package_type === 'component') {
                components.push({
                  name: pkg.name,
                  version: pkg.version,
                  componentType: pkg.thonnas.component_type || 'unknown',
                  strategies: pkg.thonnas.implements_strategies || [],
                });
              }
            } catch (error) {
              Logger.warn(`Failed to parse package at ${packagePath}`);
            }
          }

          // Recurse into subdirectories if within depth limit
          if (maxDepth > 1) {
            await this.searchForComponents(fullPath, maxDepth - 1, components);
          }
        }
      }
    } catch (error) {
      Logger.debug(`Failed to search ${directory}: ${(error as Error).message}`);
    }
  }

  /**
   * Display components as a formatted table
   * @param components Array of component information
   * @private
   */
  private displayAsTable(components: ComponentInfo[]): void {
    OutputFormatter.info(`Found ${components.length} installed component(s):\n`);

    // Calculate column widths
    const nameWidth = Math.max(
      30,
      ...components.map((c) => c.name.length)
    );
    const versionWidth = 10;
    const typeWidth = Math.max(
      15,
      ...components.map((c) => c.componentType.length)
    );

    // Print header
    const header =
      'NAME'.padEnd(nameWidth + 2) +
      'VERSION'.padEnd(versionWidth + 2) +
      'TYPE'.padEnd(typeWidth + 2) +
      'STRATEGIES';

    console.log(header);
    console.log('─'.repeat(header.length));

    // Print rows
    for (const component of components) {
      const strategiesStr = component.strategies.length > 0
        ? component.strategies.join(', ')
        : '(none)';

      console.log(
        component.name.padEnd(nameWidth + 2) +
        component.version.padEnd(versionWidth + 2) +
        component.componentType.padEnd(typeWidth + 2) +
        strategiesStr
      );
    }

    console.log('');
  }

  /**
   * Display components as JSON
   * @param components Array of component information
   * @private
   */
  private displayAsJson(components: ComponentInfo[]): void {
    console.log(JSON.stringify(components, null, 2));
  }

  /**
   * Get the command name
   * @returns Command name
   */
  getCommandName(): string {
    return 'component list';
  }

  /**
   * Get the transaction ID
   * @returns Transaction ID (none for list command)
   */
  getTransactionId(): string {
    return 'none';
  }
}


