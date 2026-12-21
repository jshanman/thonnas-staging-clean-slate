/**
 * Package Installer
 * 
 * Orchestrates the complete package installation flow:
 * 1. Dependency Resolution
 * 2. Package Fetching
 * 3. Pre-Installation Checks
 * 4. Patch Application
 * 5. Post-Installation
 */

import * as fs from 'fs-extra';
import * as path from 'path';
import { Logger } from './logger';
import { OutputFormatter } from './output-formatter';
import { DependencyResolver } from './dependency-resolver';
import { RegistryClient } from './registry-client';
import { PackageSourceConfigManager } from './package-source-config';
import { PackageExtractor } from './package-extractor';
import { PatchLoader } from './patch-loader';
import { PatchApplier } from './patch-applier';
import { FileOperations } from './file-operations';
import { ThonnasPackage } from './types';
import { InstallationContext } from './types/patch';

export interface InstallOptions {
  projectRoot?: string;
  dryRun?: boolean;
  skipPostInstall?: boolean;
  /** Registry to install from; defaults to the configured registry (env, .env, preferences, default). */
  registryUrl?: string;
}

export class PackageInstaller {
  private projectRoot: string;
  private resolver: DependencyResolver;
  private registry: RegistryClient;
  private fileOps: FileOperations;

  constructor(options: InstallOptions = {}) {
    this.projectRoot = options.projectRoot || process.cwd();
    // @intent Install from the configured registry and send its token/project header (AC-35.2)
    this.registry = new RegistryClient({
      registryUrl: options.registryUrl ?? PackageSourceConfigManager.getInstance().getRegistryUrl(),
    });
    this.resolver = new DependencyResolver(this.registry);
    this.fileOps = new FileOperations();
  }

  /**
   * Installs all dependencies from thonnas-package.json
   */
  async installAll(): Promise<void> {
    Logger.info('🔍 Reading thonnas-package.json...');

    // Read thonnas-package.json
    const pkgPath = path.join(this.projectRoot, 'thonnas-package.json');
    if (!(await fs.pathExists(pkgPath))) {
      throw new Error(
        'thonnas-package.json not found. Run "thonnas init" to create it.'
      );
    }

    const pkg: ThonnasPackage = await fs.readJSON(pkgPath);

    if (!pkg.dependencies || Object.keys(pkg.dependencies).length === 0) {
      Logger.info('✅ No dependencies to install.');
      return;
    }

    const dependencyCount = Object.keys(pkg.dependencies).length;
    Logger.info(`Found ${dependencyCount} direct dependencies:\n`);
    
    for (const [name, version] of Object.entries(pkg.dependencies)) {
      Logger.info(`  - ${name}@${version}`);
    }
    Logger.info('');

    // Phase 1: Dependency Resolution
    // For MVP, we'll install each dependency directly without deep resolution
    // Full transitive dependency resolution will be implemented later
    Logger.info('📦 Resolving dependencies...');

    const allResolvedPackages = new Map<string, { name: string; version: string }>();

    for (const [name, version] of Object.entries(pkg.dependencies)) {
      // Resolve this package (this will fetch metadata and validate)
      const result = await this.resolver.resolve(name, version);

      // Add all resolved packages (including transitive)
      for (const resolvedPkg of result.packages) {
        if (!allResolvedPackages.has(resolvedPkg.name)) {
          allResolvedPackages.set(resolvedPkg.name, {
            name: resolvedPkg.name,
            version: resolvedPkg.version,
          });
        }
      }
    }

    const resolvedList = Array.from(allResolvedPackages.values());

    Logger.info(`✅ Resolved ${resolvedList.length} package(s) (including transitive):\n`);
    resolvedList.forEach((dep: { name: string; version: string }) => {
      Logger.info(`  - ${dep.name}@${dep.version}`);
    });
    Logger.info('');

    // Install each resolved dependency
    for (const dep of resolvedList) {
      await this.installPackage(dep.name, dep.version);
    }

    Logger.info('');
    OutputFormatter.success('✅ All packages installed successfully!');
  }

  /**
   * Installs a single package
   * @param packageName - Package name (e.g., @thonnas/api-nest)
   * @param version - Package version
   */
  async installPackage(packageName: string, version: string): Promise<void> {
    Logger.info(`\n${'='.repeat(80)}`);
    Logger.info(`📥 Installing ${packageName}@${version}`);
    Logger.info('='.repeat(80));

    try {
      // Phase 2: Package Fetching
      const tempPackagePath = await this.fetchPackage(packageName, version);

      // Load patch manifest
      const patchLoader = new PatchLoader(tempPackagePath);
      await patchLoader.loadManifest();

      const manifest = patchLoader.getManifest();
      if (!manifest) {
        throw new Error('Failed to load patch manifest');
      }

      // Phase 3: Pre-Installation Checks
      await this.performPreInstallChecks(manifest, patchLoader);

      // Phase 4: Patch Application
      await this.applyPatches(packageName, version, tempPackagePath, patchLoader);

      // Phase 5: Post-Installation
      await this.performPostInstall(packageName, version, manifest);

      // Cleanup temp package
      await this.cleanupTempPackage(tempPackagePath);

      OutputFormatter.success(`✅ ${packageName}@${version} installed successfully`);
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : String(error);
      Logger.error(`Failed to install ${packageName}@${version}: ${errorMessage}`);
      throw error;
    }
  }

  /**
   * Parses a dependency string like "@thonnas/api-nest@^1.0.0" into name and version
   */
  private parseDependencyString(dep: string): { name: string; version: string } {
    const lastAtIndex = dep.lastIndexOf('@');
    if (lastAtIndex <= 0) {
      // No version specified, use 'latest'
      return { name: dep, version: 'latest' };
    }

    const name = dep.substring(0, lastAtIndex);
    const version = dep.substring(lastAtIndex + 1);

    return { name, version };
  }

  /**
   * Phase 2: Fetches package from registry and extracts to temp workspace
   */
  private async fetchPackage(
    packageName: string,
    version: string
  ): Promise<string> {
    Logger.info('\n📦 Fetching package from registry...');

    // Extract to temp workspace: .thonnas/packages/{name-version}/
    const tempDir = path.join(
      this.projectRoot,
      '.thonnas',
      'packages',
      `${packageName.replace(/\//g, '-').replace(/@/g, '')}-${version}`
    );

    // Download tarball directly to temp directory
    const tarballPath = await this.registry.downloadPackage(
      packageName,
      version,
      tempDir
    );

    // Extract tarball
    await PackageExtractor.extractPackage(tarballPath, tempDir, {
      validate: true,
      cleanup: true,
    });

    Logger.info(`✅ Package extracted to: ${tempDir}`);

    return tempDir;
  }

  /**
   * Phase 3: Pre-Installation Checks
   */
  private async performPreInstallChecks(
    manifest: any,
    patchLoader: PatchLoader
  ): Promise<void> {
    Logger.info('\n🔍 Pre-installation checks...');

    // Check if already installed
    const isInstalled = await this.isPackageInstalled(manifest.package);
    if (isInstalled) {
      Logger.warn(
        `⚠️  ${manifest.package} is already installed. Use "thonnas upgrade" to update.`
      );
      // For MVP, we'll skip, but in full implementation, this would trigger upgrade flow
    }

    // Validate patch files exist
    const initialPatch = patchLoader.getInitialPatch();
    if (!initialPatch) {
      throw new Error('No initial patch found in manifest');
    }

    const valid = await patchLoader.validatePatch(initialPatch);
    if (!valid) {
      throw new Error('Patch validation failed: missing required files');
    }

    Logger.info('✅ Pre-installation checks passed');
  }

  /**
   * Phase 4: Patch Application
   */
  private async applyPatches(
    packageName: string,
    version: string,
    tempPackagePath: string,
    patchLoader: PatchLoader
  ): Promise<void> {
    Logger.info('\n🎨 Applying patches...');

    // Get initial patch
    const initialPatch = patchLoader.getInitialPatch();
    if (!initialPatch) {
      throw new Error('No initial patch found');
    }

    // Load version intent
    const versionIntent = await patchLoader.loadIntent(initialPatch);

    // Load all patch contents
    const patchContents = new Map<string, string>();
    const allFiles = [...initialPatch.files, ...initialPatch.external_files];

    for (const file of allFiles) {
      const content = await patchLoader.loadPatchContent(file);
      patchContents.set(file.patch_file, content);
    }

    // Apply patches using PatchApplier
    const patchApplier = new PatchApplier(this.projectRoot);
    const results = await patchApplier.applyPatches(
      allFiles,
      patchContents,
      versionIntent
    );

    // Check for failures
    const failures = results.filter(r => !r.success);
    if (failures.length > 0) {
      Logger.warn(
        `⚠️  ${failures.length} patch(es) could not be applied automatically`
      );
    }
  }

  /**
   * Phase 5: Post-Installation
   */
  private async performPostInstall(
    packageName: string,
    version: string,
    manifest: any
  ): Promise<void> {
    Logger.info('\n⚙️  Post-installation tasks...');

    // Update thonnas-package.json to add installed package (if not already present)
    // For MVP, we skip this since dependencies are already defined
    // In full implementation, this would update the lock file

    Logger.info('✅ Post-installation complete');
  }

  /**
   * Checks if a package is already installed
   */
  private async isPackageInstalled(packageName: string): Promise<boolean> {
    // For MVP, check if component directory exists
    // In full implementation, check lock file
    const componentName = packageName.split('/').pop() || packageName;
    const componentPath = path.join(this.projectRoot, 'components', componentName);
    return await fs.pathExists(componentPath);
  }

  /**
   * Cleans up temp package directory
   */
  private async cleanupTempPackage(tempPath: string): Promise<void> {
    Logger.debug(`Cleaning up temp package: ${tempPath}`);
    try {
      await fs.remove(tempPath);
    } catch (error) {
      Logger.warn(`Failed to cleanup temp package: ${error}`);
    }
  }
}


