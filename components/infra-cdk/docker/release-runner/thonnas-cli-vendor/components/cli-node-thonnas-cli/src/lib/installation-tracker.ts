/**
 * Installation Tracker
 * 
 * Tracks installed Thonnas packages in .thonnas/installed-packages.json
 * Used for dependency resolution and version management.
 */

import * as fs from 'fs-extra';
import * as path from 'path';
import { Logger } from './logger';

export interface InstalledPackage {
  name: string;
  version: string;
  installedAt: string;
  dependencies?: Record<string, string>;
  'dependencies-one-of'?: Record<string, string[]>;
  resolvedOneOf?: Record<string, string>; // Track which one-of choices were made
}

export interface InstalledPackagesManifest {
  version: string;
  packages: Record<string, InstalledPackage>; // Key is package name
}

export class InstallationTracker {
  private projectRoot: string;
  private manifestPath: string;

  constructor(projectRoot?: string) {
    this.projectRoot = projectRoot || process.cwd();
    this.manifestPath = path.join(this.projectRoot, '.thonnas', 'installed-packages.json');
  }

  /**
   * Check if a package is installed
   */
  async isInstalled(name: string, version?: string): Promise<boolean> {
    const manifest = await this.loadManifest();
    const installed = manifest.packages[name];

    if (!installed) {
      return false;
    }

    // If version specified, check exact match
    if (version) {
      return installed.version === version;
    }

    return true;
  }

  /**
   * Get installed package info
   */
  async getInstalled(name: string): Promise<InstalledPackage | null> {
    const manifest = await this.loadManifest();
    return manifest.packages[name] || null;
  }

  /**
   * Get all installed packages
   */
  async getAllInstalled(): Promise<Record<string, InstalledPackage>> {
    const manifest = await this.loadManifest();
    return manifest.packages;
  }

  /**
   * Record a package installation
   */
  async recordInstallation(pkg: InstalledPackage): Promise<void> {
    Logger.verbose(`Tracking installation: ${pkg.name}@${pkg.version}`);

    const manifest = await this.loadManifest();
    manifest.packages[pkg.name] = {
      ...pkg,
      installedAt: new Date().toISOString(),
    };

    await this.saveManifest(manifest);
    Logger.verbose(`✓ Installation tracked: ${pkg.name}@${pkg.version}`);
  }

  /**
   * Remove a package from tracking
   */
  async removeInstallation(name: string): Promise<void> {
    Logger.verbose(`Removing installation tracking: ${name}`);

    const manifest = await this.loadManifest();
    delete manifest.packages[name];

    await this.saveManifest(manifest);
    Logger.verbose(`✓ Installation tracking removed: ${name}`);
  }

  /**
   * Check if any of the given packages is installed (for one-of resolution)
   */
  async findInstalledOption(options: string[]): Promise<string | null> {
    const manifest = await this.loadManifest();

    for (const option of options) {
      if (manifest.packages[option]) {
        return option;
      }
    }

    return null;
  }

  /**
   * Record one-of resolution choice
   */
  async recordOneOfChoice(packageName: string, group: string, choice: string): Promise<void> {
    Logger.verbose(`Recording one-of choice: ${packageName} - ${group} = ${choice}`);

    const manifest = await this.loadManifest();
    const pkg = manifest.packages[packageName];

    if (!pkg) {
      throw new Error(`Package ${packageName} not found in installation manifest`);
    }

    if (!pkg.resolvedOneOf) {
      pkg.resolvedOneOf = {};
    }

    pkg.resolvedOneOf[group] = choice;
    await this.saveManifest(manifest);
  }

  /**
   * Load installation manifest
   */
  private async loadManifest(): Promise<InstalledPackagesManifest> {
    // Ensure .thonnas directory exists
    await fs.ensureDir(path.dirname(this.manifestPath));

    // Check if manifest exists
    if (!(await fs.pathExists(this.manifestPath))) {
      // Create empty manifest
      return {
        version: '1.0',
        packages: {},
      };
    }

    try {
      return await fs.readJSON(this.manifestPath);
    } catch (error) {
      Logger.warn(`Failed to read installation manifest: ${error}`);
      // Return empty manifest on error
      return {
        version: '1.0',
        packages: {},
      };
    }
  }

  /**
   * Save installation manifest
   */
  private async saveManifest(manifest: InstalledPackagesManifest): Promise<void> {
    await fs.ensureDir(path.dirname(this.manifestPath));
    await fs.writeJSON(this.manifestPath, manifest, { spaces: 2 });
  }

  /**
   * Clear all installation tracking (for testing)
   */
  async clear(): Promise<void> {
    const manifest: InstalledPackagesManifest = {
      version: '1.0',
      packages: {},
    };
    await this.saveManifest(manifest);
  }
}


