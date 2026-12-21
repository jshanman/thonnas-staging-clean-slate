/**
 * Package Loader
 * 
 * Loads packages from either:
 * - Local mock registry (.thonnas/packages/mocks/) for testing
 * 
 * Source is determined by PackageSourceConfig (env variable or flag).
 */

import * as fs from 'fs-extra';
import * as path from 'path';
import * as crypto from 'crypto';
import * as tar from 'tar';
import { Logger } from './logger';
import { RegistryClient } from './registry-client';
import { PackageSourceConfigManager, PackageSource } from './package-source-config';
import { CopyArtifactManifestEntry } from './package-artifacts';

export interface PackageMetadata {
  name: string;
  version: string;
  dist: {
    tarball: string;
    shasum?: string;
    integrity?: string;
    unpackedSize?: number;
    fileCount?: number;
    patchCount?: number;
  };
  checksums?: {
    sha256: string;
    sha512: string;
  };
}

export interface PatchManifestEntry {
  file: string;
  target_path: string;
  operation: 'create' | 'modify' | 'delete';
  description?: string;
  lock_file?: boolean;
  special?: string;
  component?: string;
}

export interface PatchManifest {
  version: string;
  package: string;
  package_version: string;
  /** Previous published version this package's patches/update set was built against. */
  from_version?: string;
  /** Fresh-install create-all patches (patches/initial/). */
  patches: PatchManifestEntry[];
  /** Increment vs from_version (patches/update/). Present on non-initial builds. */
  update_patches?: PatchManifestEntry[];
  copy_files?: CopyArtifactManifestEntry[];
  update_copy_files?: CopyArtifactManifestEntry[];
  auto_detected_binary_files?: string[];
  skipped_large_files?: any[];
  skipped_binary_files?: any[];
}

export interface LoadedPackage {
  name: string;
  version: string;
  metadata: PackageMetadata;
  manifest: PatchManifest;
  extractedPath: string;
  thonnasPackage: any; // thonnas-package.json content
}

/** Called before a package is fetched from the remote registry; throwing stops the install (paid packages). */
export type PackageDownloadGate = (name: string, version: string) => Promise<void>;

export class PackageLoader {
  private projectRoot: string;
  private cacheDir: string;
  private packageCacheDir: string;
  private mockRegistryPath: string;
  private registryClient: RegistryClient | null;
  private configManager: PackageSourceConfigManager;
  private beforeDownload?: PackageDownloadGate;

  constructor(projectRoot?: string, registryClient?: RegistryClient, beforeDownload?: PackageDownloadGate) {
    this.beforeDownload = beforeDownload;
    this.projectRoot = projectRoot || process.cwd();
    this.cacheDir = path.join(this.projectRoot, '.thonnas', 'cache', 'extracted');
    this.packageCacheDir = path.join(this.projectRoot, '.thonnas', 'cache', 'packages');
    this.mockRegistryPath = path.join(this.projectRoot, '.thonnas', 'packages', 'mocks', '@thonnas');
    this.configManager = PackageSourceConfigManager.getInstance();
    
    // @intent Create RegistryClient if using remote source
    if (this.configManager.isRemote()) {
      const registryUrl = this.configManager.getRegistryUrl();
      this.registryClient = registryClient || new RegistryClient({ registryUrl });
      Logger.debug(`PackageLoader initialized with remote registry: ${registryUrl}`);
    } else {
      this.registryClient = null;
      Logger.debug(`PackageLoader initialized with local registry: ${this.mockRegistryPath}`);
    }
  }

  // @intent True when a remote package is already in the local cache (a paid one was downloaded after payment)
  async hasCachedPackage(name: string, version: string): Promise<boolean> {
    if (this.configManager.isLocal()) return true;
    const packageKey = `${name.replace('@thonnas/', '')}-${version}`;
    return (
      (await fs.pathExists(path.join(this.packageCacheDir, `${packageKey}.tgz`))) &&
      (await fs.pathExists(path.join(this.packageCacheDir, `${packageKey}.meta.json`)))
    );
  }

  /**
   * Load a package from either local or remote source
   * @param name - Package name (e.g., "@thonnas/test-package-A")
   * @param version - Package version (e.g., "1.0.0")
   * @returns Loaded package with metadata and extracted files
   */
  async loadPackage(name: string, version: string): Promise<LoadedPackage> {
    Logger.verbose(`Loading package: ${name}@${version} (source: ${this.configManager.getConfig().source})`);

    // @intent Delegate to appropriate loading method based on source
    if (this.configManager.isLocal()) {
      return this.loadFromLocalRegistry(name, version);
    } else {
      return this.loadFromRemoteRegistry(name, version);
    }
  }

  /**
   * Load package from local mock registry
   */
  private async loadFromLocalRegistry(name: string, version: string): Promise<LoadedPackage> {
    // @intent Extract package name without scope for file system operations
    const packageName = name.replace('@thonnas/', '');
    const packageKey = `${packageName}-${version}`;

    Logger.verbose(`Loading from local registry: ${this.mockRegistryPath}`);

    // 1. Find tarball and metadata in mock registry
    const tarballPath = path.join(this.mockRegistryPath, `${packageKey}.tgz`);
    const metaPath = path.join(this.mockRegistryPath, `${packageKey}.meta.json`);

    if (!(await fs.pathExists(tarballPath))) {
      throw new Error(
        `Package tarball not found: ${tarballPath}\n` +
        `Expected location: .thonnas/packages/mocks/@thonnas/${packageKey}.tgz\n` +
        `Tip: Use THONNAS_USE_LOCAL_PACKAGES=true for local testing`
      );
    }

    if (!(await fs.pathExists(metaPath))) {
      throw new Error(
        `Package metadata not found: ${metaPath}\n` +
        `Expected location: .thonnas/packages/mocks/@thonnas/${packageKey}.meta.json`
      );
    }

    // 2. Read metadata
    Logger.verbose(`Reading metadata: ${metaPath}`);
    const metadata: PackageMetadata = await fs.readJSON(metaPath);

    // 3. Verify checksum
    Logger.verbose('Verifying package integrity...');
    await this.verifyChecksum(tarballPath, metadata);
    Logger.verbose('✓ Package integrity verified');

    // 4. Extract and load
    return this.extractAndLoad(name, version, tarballPath, metadata);
  }

  /**
   * Load package from remote Verdaccio registry
   */
  private async loadFromRemoteRegistry(name: string, version: string): Promise<LoadedPackage> {
    if (!this.registryClient) {
      throw new Error('RegistryClient not initialized for remote package loading');
    }

    const packageName = name.replace('@thonnas/', '');
    const packageKey = `${packageName}-${version}`;

    Logger.verbose(`Loading from remote registry: ${this.configManager.getRegistryUrl()}`);

    // 1. Check if already cached
    const cachedTarball = path.join(this.packageCacheDir, `${packageKey}.tgz`);
    const cachedMeta = path.join(this.packageCacheDir, `${packageKey}.meta.json`);

    if (await fs.pathExists(cachedTarball) && await fs.pathExists(cachedMeta)) {
      Logger.verbose(`Using cached package: ${cachedTarball}`);
      const metadata: PackageMetadata = await fs.readJSON(cachedMeta);
      
      // @intent Verify cached package integrity
      await this.verifyChecksum(cachedTarball, metadata);
      
      return this.extractAndLoad(name, version, cachedTarball, metadata);
    }

    // @intent Download guard: a paid package must have been cleared by the whole-set plan (AC-35.4, AC-61.1)
    if (this.beforeDownload) await this.beforeDownload(name, version);

    // 2. Download from registry
    Logger.verbose(`Downloading package from registry...`);
    const registryMetadata = await this.registryClient.resolvePackage(name, version);

    // @intent Convert registry metadata to our format
    const metadata: PackageMetadata = {
      name: registryMetadata.name,
      version: registryMetadata.version,
      dist: {
        tarball: registryMetadata.dist.tarball,
        shasum: registryMetadata.dist.shasum,
        integrity: registryMetadata.dist.integrity,
        unpackedSize: registryMetadata.dist.unpackedSize,
        fileCount: registryMetadata.dist.fileCount,
      },
      checksums: {
        sha256: registryMetadata.dist.shasum || '', // npm uses sha1, we need sha512
        sha512: registryMetadata.dist.integrity || '', // Will be calculated after download
      },
    };

    // 3. Download tarball
    const tarballUrl = registryMetadata.dist.tarball;
    Logger.verbose(`Downloading tarball: ${tarballUrl}`);
    
    await fs.ensureDir(this.packageCacheDir);
    const tarballPath = path.join(this.packageCacheDir, `${packageKey}.tgz`);
    
    await this.registryClient.downloadTarball(tarballUrl, tarballPath);
    Logger.verbose(`✓ Downloaded to: ${tarballPath}`);

    // 4. Calculate and store checksums
    Logger.verbose('Calculating checksums...');
    const sha512 = await this.calculateSHA512(tarballPath);
    metadata.checksums = {
      sha256: metadata.checksums?.sha256 || '',
      sha512,
    };

    // 5. Save metadata to cache
    await fs.writeJSON(cachedMeta, metadata, { spaces: 2 });
    Logger.verbose(`✓ Cached metadata: ${cachedMeta}`);

    // 6. Extract and load
    return this.extractAndLoad(name, version, tarballPath, metadata);
  }

  /**
   * Extract tarball and load package contents
   */
  private async extractAndLoad(
    name: string,
    version: string,
    tarballPath: string,
    metadata: PackageMetadata
  ): Promise<LoadedPackage> {
    const packageName = name.replace('@thonnas/', '');
    const packageKey = `${packageName}-${version}`;

    // 1. Extract tarball to cache
    const extractPath = path.join(this.cacheDir, packageKey);
    Logger.verbose(`Extracting to: ${extractPath}`);
    await this.extractTarball(tarballPath, extractPath);
    Logger.verbose('✓ Package extracted');

    // @intent Resolve tarball root — support unscoped/scoped Thonnas package roots and npm's package/
    const packageDirCandidates = [
      path.join(extractPath, packageKey),
      path.join(extractPath, '@thonnas', packageKey),
      path.join(extractPath, 'package'),
    ];
    let packageDir = packageDirCandidates[0];
    let foundPackageDir = false;
    for (const candidate of packageDirCandidates) {
      if (await fs.pathExists(path.join(candidate, 'thonnas-package.json'))) {
        packageDir = candidate;
        foundPackageDir = true;
        break;
      }
    }
    if (!foundPackageDir) {
      const discoveredPackageDir = await this.findExtractedPackageDir(extractPath);
      if (discoveredPackageDir) {
        packageDir = discoveredPackageDir;
      }
    }

    // 2. Read thonnas-package.json
    const thonnasPackagePath = path.join(packageDir, 'thonnas-package.json');
    if (!(await fs.pathExists(thonnasPackagePath))) {
      throw new Error(`thonnas-package.json not found in extracted package: ${thonnasPackagePath}`);
    }
    const thonnasPackage = await fs.readJSON(thonnasPackagePath);

    // 3. Read patches/manifest.json
    const manifestPath = path.join(packageDir, 'patches', 'manifest.json');
    let manifest: PatchManifest;
    if (!(await fs.pathExists(manifestPath))) {
      if (thonnasPackage.thonnas?.package_type === 'lib') {
        manifest = {
          version: '1.0',
          package: name,
          package_version: version,
          patches: [],
        };
      } else {
        throw new Error(`patches/manifest.json not found in extracted package: ${manifestPath}`);
      }
    } else {
      manifest = await fs.readJSON(manifestPath);
    }

    Logger.verbose(`✓ Loaded ${name}@${version} (${manifest.patches.length} patches)`);

    return {
      name,
      version,
      metadata,
      manifest,
      extractedPath: packageDir,
      thonnasPackage,
    };
  }

  // @intent Tolerate tarball root variations while avoiding an unbounded project-wide search.
  private async findExtractedPackageDir(root: string, maxDepth = 4): Promise<string | null> {
    const matches: string[] = [];

    const visit = async (dir: string, depth: number): Promise<void> => {
      if (depth > maxDepth) return;
      if (await fs.pathExists(path.join(dir, 'thonnas-package.json'))) {
        matches.push(dir);
      }

      const entries = await fs.readdir(dir, { withFileTypes: true });
      await Promise.all(entries
        .filter((entry) => entry.isDirectory())
        .map((entry) => visit(path.join(dir, entry.name), depth + 1)));
    };

    await visit(root, 0);
    if (matches.length === 0) return null;

    const withManifest = matches.find((dir) => fs.pathExistsSync(path.join(dir, 'patches', 'manifest.json')));
    if (withManifest) return withManifest;

    return matches.sort((a, b) => a.length - b.length)[0];
  }

  /**
   * Verify package checksum (SHA-512)
   */
  private async verifyChecksum(tarballPath: string, metadata: PackageMetadata): Promise<void> {
    if (!metadata.checksums || !metadata.checksums.sha512) {
      Logger.warn('No SHA-512 checksum found in metadata, skipping verification');
      return;
    }

    // Calculate SHA-512 of tarball
    const calculatedHash = await this.calculateSHA512(tarballPath);
    const expectedHash = metadata.checksums.sha512;

    if (calculatedHash !== expectedHash) {
      throw new Error(
        `Package integrity check failed!\n` +
        `Package: ${metadata.name}@${metadata.version}\n` +
        `Expected SHA-512: ${expectedHash}\n` +
        `Calculated SHA-512: ${calculatedHash}\n` +
        `The package may be corrupted or tampered with.`
      );
    }
  }

  /**
   * Calculate SHA-512 hash of a file
   */
  private async calculateSHA512(filePath: string): Promise<string> {
    return new Promise((resolve, reject) => {
      const hash = crypto.createHash('sha512');
      const stream = fs.createReadStream(filePath);

      stream.on('data', (data) => hash.update(data));
      stream.on('end', () => resolve(hash.digest('hex')));
      stream.on('error', (error) => reject(error));
    });
  }

  /**
   * Extract tarball to destination
   */
  private async extractTarball(tarballPath: string, destPath: string): Promise<void> {
    // @intent Ensure destination directory exists before extraction
    await fs.ensureDir(destPath);

    // @intent Remove existing extraction to ensure clean state
    if (await fs.pathExists(destPath)) {
      await fs.remove(destPath);
    }
    await fs.ensureDir(destPath);

    // Extract tarball
    await tar.extract({
      file: tarballPath,
      cwd: destPath,
    });
  }

  /**
   * Clear cache directory (for testing)
   */
  async clearCache(): Promise<void> {
    if (await fs.pathExists(this.cacheDir)) {
      await fs.remove(this.cacheDir);
    }
  }
}


