/**
 * Component Install E2E Tests
 * 
 * Tests installation using real mock packages from .thonnas/packages/mocks/@thonnas/
 */

import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { ComponentInstallCommand } from '../../src/commands/component/install';
import { InstallationTracker } from '../../src/lib/installation-tracker';
import { LockManager } from '../../src/lib/lock-manager';
import { PackageLoader } from '../../src/lib/package-loader';
import { GlobalOptions } from '../../src/lib/types';
import { PackageSourceConfigManager } from '../../src/lib/package-source-config';

describe('Component Install E2E Tests', () => {
  let tempProjectDir: string;
  let mockPackagesDir: string;
  let tracker: InstallationTracker;
  let loader: PackageLoader;
  let configManager: PackageSourceConfigManager;
  let tempMockDir: string;

  beforeAll(() => {
    // Path to mock packages (relative to project root)
    const projectRoot = path.resolve(__dirname, '../../../..');
    mockPackagesDir = path.join(projectRoot, '.thonnas', 'packages', 'mocks', '@thonnas');
  });

  beforeEach(async () => {
    // @intent Isolate e2e projects in OS temp so walk-up misses this monorepo
    tempProjectDir = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-e2e-install-'));
    LockManager.clearLockFilePathOverride();
    (LockManager as unknown as { currentLock: null }).currentLock = null;

    // Copy mock packages to temp directory
    tempMockDir = path.join(tempProjectDir, '.thonnas', 'packages', 'mocks', '@thonnas');
    await fs.ensureDir(tempMockDir);

    // Copy all mock packages
    if (await fs.pathExists(mockPackagesDir)) {
      await fs.copy(mockPackagesDir, tempMockDir);
    } else {
      throw new Error(`Mock packages directory not found: ${mockPackagesDir}`);
    }

    // Ensure git ignores .thonnas/ to keep working tree clean
    await fs.writeFile(path.join(tempProjectDir, '.gitignore'), '.thonnas/\n', 'utf8');

    configManager = PackageSourceConfigManager.getInstance();
    configManager.reset();
    configManager.useLocalPackages(tempMockDir);
    process.env.THONNAS_USE_LOCAL_PACKAGES = tempMockDir;

    // Initialize tracker and loader after configuration
    tracker = new InstallationTracker(tempProjectDir);
    loader = new PackageLoader(tempProjectDir);

    // Initialize git repository (required for pre-flight checks)
    const { execSync } = require('child_process');
    try {
      execSync('git init', { cwd: tempProjectDir, stdio: 'pipe' });
      execSync('git config user.email "test@example.com"', { cwd: tempProjectDir, stdio: 'pipe' });
      execSync('git config user.name "Test User"', { cwd: tempProjectDir, stdio: 'pipe' });

      // Create initial commit
      await fs.writeFile(path.join(tempProjectDir, '.gitkeep'), '');
      execSync('git add .', { cwd: tempProjectDir, stdio: 'pipe' });
      execSync('git commit -m "Initial commit"', { cwd: tempProjectDir, stdio: 'pipe' });
    } catch (error) {
      console.warn('Git initialization failed:', error);
    }
  });

  afterEach(async () => {
    await LockManager.releaseLock().catch(() => {});
    LockManager.clearLockFilePathOverride();
    (LockManager as unknown as { currentLock: null }).currentLock = null;
    if (await fs.pathExists(tempProjectDir)) {
      await fs.remove(tempProjectDir);
    }
    if (configManager) {
      configManager.reset();
    }
    delete process.env.THONNAS_USE_LOCAL_PACKAGES;
  });

  describe('Test Case 1: Install Simple Package (test-package-C)', () => {
    it('should install test-package-C successfully', async () => {
      const options: GlobalOptions = {
        verbose: false,
        yes: true, // Skip prompts
      };

      const originalCwd = process.cwd();
      process.chdir(tempProjectDir);

      try {
        const command = new ComponentInstallCommand(options, ['@thonnas/test-package-C@1.0.0']);
        await command.execute();

        // Verify installation was tracked
        const isInstalled = await tracker.isInstalled('@thonnas/test-package-C', '1.0.0');
        expect(isInstalled).toBe(true);

        // Verify package was loaded and extracted
        const loaded = await loader.loadPackage('@thonnas/test-package-C', '1.0.0');
        expect(loaded).toBeDefined();
        expect(loaded.name).toBe('@thonnas/test-package-C');
        expect(loaded.version).toBe('1.0.0');
      } finally {
        process.chdir(originalCwd);
      }
    }, 30000); // 30 second timeout
  });

  describe('Test Case 2: Install Package with Dependencies (test-package-A)', () => {
    it('should install test-package-A with dependencies', async () => {
      const options: GlobalOptions = {
        verbose: false,
        yes: true, // Auto-select for one-of dependencies
      };

      const originalCwd = process.cwd();
      process.chdir(tempProjectDir);

      try {
        const command = new ComponentInstallCommand(options, ['@thonnas/test-package-A@1.0.0']);
        await command.execute();

        // Verify all packages in dependency chain were installed
        expect(await tracker.isInstalled('@thonnas/test-package-A', '1.0.0')).toBe(true);
        expect(await tracker.isInstalled('@thonnas/test-package-B', '1.0.0')).toBe(true);

        // Verify one-of dependency was resolved (C or D)
        const hasC = await tracker.isInstalled('@thonnas/test-package-C', '1.0.0');
        const hasD = await tracker.isInstalled('@thonnas/test-package-D', '1.0.0');
        expect(hasC || hasD).toBe(true);
      } finally {
        process.chdir(originalCwd);
      }
    }, 60000); // 60 second timeout for dependency resolution
  });

  describe('Test Case 3: Partial Install (C Already Installed)', () => {
    it('should skip already installed packages', async () => {
      // Pre-install test-package-C
      await tracker.recordInstallation({
        name: '@thonnas/test-package-C',
        version: '1.0.0',
        installedAt: new Date().toISOString(),
      });

      const options: GlobalOptions = {
        verbose: false,
        yes: true,
      };

      const originalCwd = process.cwd();
      process.chdir(tempProjectDir);

      try {
        const command = new ComponentInstallCommand(options, ['@thonnas/test-package-A@1.0.0']);
        await command.execute();

        // Verify A and B were installed, but C was skipped
        expect(await tracker.isInstalled('@thonnas/test-package-A', '1.0.0')).toBe(true);
        expect(await tracker.isInstalled('@thonnas/test-package-B', '1.0.0')).toBe(true);
        expect(await tracker.isInstalled('@thonnas/test-package-C', '1.0.0')).toBe(true);

        // D should not be installed (C was already there)
        expect(await tracker.isInstalled('@thonnas/test-package-D', '1.0.0')).toBe(false);
      } finally {
        process.chdir(originalCwd);
      }
    }, 60000);
  });

  describe('Test Case 4: Checksum Verification', () => {
    it('should fail on corrupted tarball', async () => {
      // Corrupt test-package-C tarball
      const tarballPath = path.join(
        tempProjectDir,
        '.thonnas',
        'packages',
        'mocks',
        '@thonnas',
        'test-package-C-1.0.0.tgz'
      );

      if (await fs.pathExists(tarballPath)) {
        await fs.appendFile(tarballPath, 'corrupted data');
      }

      const options: GlobalOptions = {
        verbose: false,
        yes: true,
      };

      const originalCwd = process.cwd();
      process.chdir(tempProjectDir);

      try {
        const command = new ComponentInstallCommand(options, ['@thonnas/test-package-C@1.0.0']);
        await expect(command.execute()).rejects.toThrow('Package integrity check failed');

        // Verify package was not tracked
        expect(await tracker.isInstalled('@thonnas/test-package-C')).toBe(false);
      } finally {
        process.chdir(originalCwd);
      }
    }, 30000);
  });

  describe('Test Case 5: Already Installed', () => {
    it('should skip installation if package already installed', async () => {
      // Pre-install test-package-C
      await tracker.recordInstallation({
        name: '@thonnas/test-package-C',
        version: '1.0.0',
        installedAt: new Date().toISOString(),
      });

      const options: GlobalOptions = {
        verbose: false,
        yes: true,
      };

      const originalCwd = process.cwd();
      process.chdir(tempProjectDir);

      try {
        const command = new ComponentInstallCommand(options, ['@thonnas/test-package-C@1.0.0']);
        // Should complete without error and skip installation
        await command.execute();

        // Verify package is still tracked
        expect(await tracker.isInstalled('@thonnas/test-package-C', '1.0.0')).toBe(true);
      } finally {
        process.chdir(originalCwd);
      }
    }, 30000);
  });

  describe('PackageLoader Integration', () => {
    it('should load and verify mock packages', async () => {
      const originalCwd = process.cwd();
      process.chdir(tempProjectDir);

      try {
        // Test loading each mock package
        const packages = ['test-package-A', 'test-package-B', 'test-package-C', 'test-package-D'];

        for (const pkg of packages) {
          const loaded = await loader.loadPackage(`@thonnas/${pkg}`, '1.0.0');

          expect(loaded).toBeDefined();
          expect(loaded.name).toBe(`@thonnas/${pkg}`);
          expect(loaded.version).toBe('1.0.0');
          expect(loaded.manifest).toBeDefined();
          expect(loaded.thonnasPackage).toBeDefined();
          expect(loaded.manifest.patches.length).toBeGreaterThan(0);
        }
      } finally {
        process.chdir(originalCwd);
      }
    }, 60000);
  });

  describe('Dependency Resolution', () => {
    it('should resolve dependency graph correctly', async () => {
      const originalCwd = process.cwd();
      process.chdir(tempProjectDir);

      try {
        // Load test-package-A and verify its dependencies
        const loaded = await loader.loadPackage('@thonnas/test-package-A', '1.0.0');

        expect(loaded.thonnasPackage.dependencies).toBeDefined();
        expect(loaded.thonnasPackage.dependencies['@thonnas/test-package-B']).toBe('^1.0.0');

        // Load test-package-B and verify one-of dependency
        const loadedB = await loader.loadPackage('@thonnas/test-package-B', '1.0.0');

        expect(loadedB.thonnasPackage['dependencies-one-of']).toBeDefined();
        expect(loadedB.thonnasPackage['dependencies-one-of'].storage).toContain('@thonnas/test-package-C');
        expect(loadedB.thonnasPackage['dependencies-one-of'].storage).toContain('@thonnas/test-package-D');
      } finally {
        process.chdir(originalCwd);
      }
    }, 30000);
  });
});


