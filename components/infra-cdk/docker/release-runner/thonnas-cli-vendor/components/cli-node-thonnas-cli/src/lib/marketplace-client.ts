/**
 * Mock Marketplace API Client
 * 
 * Provides interface to Thonnas marketplace for:
 * - Checking package name uniqueness
 * - Fetching existing package versions
 * - Publishing packages
 * - Developer authentication
 * 
 * NOTE: This is a MOCK implementation for Phase 11.
 * Real marketplace integration will replace this in future phases.
 */

import { Logger } from './logger';

export interface PackageInfo {
  name: string;
  version: string;
  exists: boolean;
  latestVersion?: string;
  published?: string;
  author?: string;
}

export interface PublishResult {
  success: boolean;
  packageName: string;
  version: string;
  publishedAt: string;
  url: string;
}

export interface AuthInfo {
  authenticated: boolean;
  username?: string;
  email?: string;
  apiKey?: string;
}

export class MarketplaceClient {
  private apiUrl: string;
  private apiKey?: string;

  constructor(apiUrl: string = 'https://marketplace.thonnas.io/api', apiKey?: string) {
    this.apiUrl = apiUrl;
    this.apiKey = apiKey;
  }

  /**
   * Check if developer is authenticated with marketplace
   */
  async checkAuth(): Promise<AuthInfo> {
    Logger.debug('[Mock] Checking marketplace authentication...');
    
    // @intent Mock authentication check - always succeeds
    // Real implementation will validate API key against marketplace
    if (!this.apiKey) {
      return {
        authenticated: false
      };
    }

    return {
      authenticated: true,
      username: 'mock-developer',
      email: 'developer@example.com',
      apiKey: this.apiKey.substring(0, 8) + '...'
    };
  }

  /**
   * Check if package name exists in marketplace
   */
  async checkPackageExists(packageName: string): Promise<PackageInfo> {
    Logger.debug(`[Mock] Checking if package exists: ${packageName}`);
    
    // @intent Mock package lookup - always returns not found for new packages
    // Real implementation will query marketplace API
    
    // Simulate API call delay
    await this.simulateDelay(100);
    
    // Mock: Assume all packages starting with @thonnas/test- exist
    const exists = packageName.startsWith('@thonnas/test-package-');
    
    if (exists) {
      return {
        name: packageName,
        version: '1.0.0',
        exists: true,
        latestVersion: '1.0.0',
        published: new Date().toISOString(),
        author: 'mock-developer'
      };
    }

    return {
      name: packageName,
      version: '0.0.0',
      exists: false
    };
  }

  /**
   * Get latest version of a package
   */
  async getLatestVersion(packageName: string): Promise<string | null> {
    Logger.debug(`[Mock] Getting latest version for: ${packageName}`);
    
    const packageInfo = await this.checkPackageExists(packageName);
    return packageInfo.latestVersion || null;
  }

  /**
   * Get package info (alias for checkPackageExists with different return type)
   */
  async getPackage(packageName: string): Promise<PackageInfo | null> {
    const info = await this.checkPackageExists(packageName);
    return info.exists ? info : null;
  }

  /**
   * Upload package to marketplace (alias for publishPackage with different return type)
   */
  async uploadPackage(
    packageName: string,
    version: string,
    tarballPath: string,
    metadataPath: string
  ): Promise<{ success: boolean; message: string }> {
    const result = await this.publishPackage(packageName, version, tarballPath, metadataPath);
    return {
      success: result.success,
      message: `Package ${packageName}@${version} published successfully at ${result.url}`
    };
  }

  /**
   * Publish package to marketplace
   */
  async publishPackage(
    packageName: string,
    version: string,
    tarballPath: string,
    metadataPath: string
  ): Promise<PublishResult> {
    Logger.debug(`[Mock] Publishing package: ${packageName}@${version}`);
    Logger.debug(`  Tarball: ${tarballPath}`);
    Logger.debug(`  Metadata: ${metadataPath}`);
    
    // @intent Mock package publication - simulates upload
    // Real implementation will upload tarball and metadata to marketplace
    
    await this.simulateDelay(500);
    
    return {
      success: true,
      packageName,
      version,
      publishedAt: new Date().toISOString(),
      url: `${this.apiUrl}/packages/${packageName}/${version}`
    };
  }

  /**
   * Reserve a package name (prevent name squatting)
   */
  async reservePackageName(packageName: string): Promise<boolean> {
    Logger.debug(`[Mock] Reserving package name: ${packageName}`);
    
    // @intent Mock name reservation
    // Real implementation will reserve name in marketplace for 24 hours
    await this.simulateDelay(200);
    
    return true;
  }

  /**
   * Simulate network delay (for realistic mock behavior)
   */
  private async simulateDelay(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  /**
   * Validate package name format
   */
  static isValidPackageName(name: string): boolean {
    // @intent Validate package name follows npm naming conventions
    // Must be scoped (@thonnas/package-name) and follow kebab-case
    const scopedPattern = /^@thonnas\/[a-z0-9-]+$/;
    return scopedPattern.test(name);
  }

  /**
   * Suggest package name based on component name
   */
  static suggestPackageName(componentName: string): string {
    // @intent Convert component name to scoped package name
    // Example: api-nest → @thonnas/api-nest
    //          web-angular → @thonnas/web-angular
    const cleanName = componentName.toLowerCase().replace(/[^a-z0-9-]/g, '-');
    return `@thonnas/${cleanName}`;
  }
}


