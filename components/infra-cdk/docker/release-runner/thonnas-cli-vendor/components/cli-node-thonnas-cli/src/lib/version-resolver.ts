/**
 * Version Resolution using npm's semver
 * 
 * Resolves semver ranges (^1.0.0, ~1.2.0, >=2.0.0) to specific versions
 * by finding available versions in either:
 * - Local mock registry (for testing)
 * - Remote Verdaccio registry (for production)
 */

import * as path from 'path';
import * as fs from 'fs-extra';
import * as semver from 'semver';
import { Logger } from './logger';
import { PackageSourceConfigManager } from './package-source-config';
import { RegistryClient } from './registry-client';

export class VersionResolver {
  private projectRoot: string;
  private mockRegistryPath: string;
  private configManager: PackageSourceConfigManager;
  private registryClient: RegistryClient | null;

  constructor(projectRoot?: string, registryClient?: RegistryClient) {
    this.projectRoot = projectRoot || process.cwd();
    this.mockRegistryPath = path.join(this.projectRoot, '.thonnas', 'packages', 'mocks', '@thonnas');
    this.configManager = PackageSourceConfigManager.getInstance();
    
    // @intent Create RegistryClient if using remote source
    if (this.configManager.isRemote()) {
      const registryUrl = this.configManager.getRegistryUrl();
      this.registryClient = registryClient || new RegistryClient({ registryUrl });
      Logger.debug(`VersionResolver initialized with remote registry: ${registryUrl}`);
    } else {
      this.registryClient = null;
      Logger.debug(`VersionResolver initialized with local registry: ${this.mockRegistryPath}`);
    }
  }

  /**
   * Resolve a semver range to a specific version
   * @param packageName - Package name (e.g., "@thonnas/test-package-A")
   * @param versionRange - Semver range (e.g., "^1.0.0", "~1.2.0", "1.0.0")
   * @returns Resolved specific version (e.g., "1.0.0")
   * @throws Error if no matching version found
   */
  async resolveVersion(packageName: string, versionRange: string): Promise<string> {
    Logger.verbose(`Resolving version for ${packageName}@${versionRange} (source: ${this.configManager.getConfig().source})`);

    // @intent If version range is already exact (no special characters), return as-is
    if (semver.valid(versionRange)) {
      Logger.verbose(`Version ${versionRange} is already exact, no resolution needed`);
      return versionRange;
    }

    // @intent Resolve npm "latest" tag to highest available version locally
    if (versionRange === 'latest' && this.configManager.isLocal()) {
      const availableVersions = await this.getAvailableVersionsLocal(packageName);
      if (availableVersions.length === 0) {
        throw new Error(
          `No versions found for package ${packageName} in local registry.\n` +
          `Registry path: ${this.mockRegistryPath}`,
        );
      }
      const resolvedVersion = availableVersions[0];
      Logger.verbose(`Resolved ${packageName}@latest → ${resolvedVersion}`);
      return resolvedVersion;
    }

    // @intent Delegate to appropriate source (local or remote)
    if (this.configManager.isLocal()) {
      return this.resolveFromLocal(packageName, versionRange);
    } else {
      return this.resolveFromRemote(packageName, versionRange);
    }
  }

  /**
   * Resolve version from local mock registry
   */
  private async resolveFromLocal(packageName: string, versionRange: string): Promise<string> {
    // @intent Find all available versions for this package in the local registry
    const availableVersions = await this.getAvailableVersionsLocal(packageName);

    if (availableVersions.length === 0) {
      throw new Error(
        `No versions found for package ${packageName} in local registry.\n` +
        `Registry path: ${this.mockRegistryPath}`
      );
    }

    Logger.verbose(`Found ${availableVersions.length} available versions: ${availableVersions.join(', ')}`);

    // @intent Find the highest version that satisfies the range
    const resolvedVersion = semver.maxSatisfying(availableVersions, versionRange);

    if (!resolvedVersion) {
      throw new Error(
        `No version of ${packageName} satisfies range ${versionRange}.\n` +
        `Available versions: ${availableVersions.join(', ')}\n` +
        `Requested range: ${versionRange}`
      );
    }

    Logger.verbose(`Resolved ${packageName}@${versionRange} → ${resolvedVersion}`);
    return resolvedVersion;
  }

  // @intent Delegate to RegistryClient for consistent URL construction (T-7.2, L-53)
  private async resolveFromRemote(packageName: string, versionRange: string): Promise<string> {
    if (!this.registryClient) {
      throw new Error('RegistryClient not initialized for remote version resolution');
    }

    try {
      // @intent Use RegistryClient.resolvePackage to fetch the full package document
      // This ensures marketplace URL conventions are applied consistently with T-7.1 fixes
      const metadata = await this.registryClient.resolvePackage(packageName, versionRange);

      Logger.verbose(`Resolved ${packageName}@${versionRange} → ${metadata.version}`);
      return metadata.version;
    } catch (error) {
      throw new Error(
        `Failed to resolve version from remote registry: ${(error as Error).message}`
      );
    }
  }

  /**
   * Get all available versions for a package from the local mock registry
   * @param packageName - Package name (e.g., "@thonnas/test-package-A")
   * @returns Array of available versions (e.g., ["1.0.0", "1.1.0", "2.0.0"])
   */
  private async getAvailableVersionsLocal(packageName: string): Promise<string[]> {
    const versions: string[] = [];

    // @intent Extract package name without scope for filesystem operations
    const shortName = packageName.replace('@thonnas/', '');

    // @intent Check if registry directory exists
    if (!(await fs.pathExists(this.mockRegistryPath))) {
      Logger.warn(`Mock registry path does not exist: ${this.mockRegistryPath}`);
      return versions;
    }

    // @intent Read all files in the mock registry directory
    const files = await fs.readdir(this.mockRegistryPath);

    // @intent Find all .tgz files matching the package name pattern
    // Pattern: {package-name}-{version}.tgz
    const pattern = new RegExp(`^${this.escapeRegex(shortName)}-(\\d+\\.\\d+\\.\\d+.*?)\\.tgz$`);

    for (const file of files) {
      const match = file.match(pattern);
      if (match && match[1]) {
        const version = match[1];
        // Validate that it's a valid semver
        if (semver.valid(version)) {
          versions.push(version);
        }
      }
    }

    // @intent Sort versions in descending order (highest first)
    return versions.sort((a, b) => semver.rcompare(a, b));
  }

  /**
   * Escape special regex characters in a string
   * @param str - String to escape
   * @returns Escaped string safe for use in regex
   */
  private escapeRegex(str: string): string {
    return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  /**
   * Check if a version satisfies a semver range
   * @param version - Specific version (e.g., "1.0.0")
   * @param range - Semver range (e.g., "^1.0.0")
   * @returns True if version satisfies range
   */
  satisfies(version: string, range: string): boolean {
    return semver.satisfies(version, range);
  }

  /**
   * Get the highest version from a list
   * @param versions - Array of versions
   * @returns Highest version
   */
  maxVersion(versions: string[]): string | null {
    const validVersions = versions.filter(v => semver.valid(v));
    if (validVersions.length === 0) return null;
    return semver.sort(validVersions).reverse()[0];
  }
}


