/**
 * Installation Tracker Tests
 */

import * as fs from 'fs-extra';
import * as path from 'path';
import { InstallationTracker, InstalledPackage } from '../installation-tracker';

describe('InstallationTracker', () => {
  let tracker: InstallationTracker;
  let tempDir: string;

  beforeEach(async () => {
    // Create temporary directory for testing
    tempDir = path.join(__dirname, `test-tracker-${Date.now()}`);
    await fs.ensureDir(tempDir);

    tracker = new InstallationTracker(tempDir);
  });

  afterEach(async () => {
    // Clean up
    await fs.remove(tempDir);
  });

  describe('isInstalled', () => {
    it('should return false for uninstalled package', async () => {
      const installed = await tracker.isInstalled('@thonnas/test-package');
      expect(installed).toBe(false);
    });

    it('should return true for installed package', async () => {
      const pkg: InstalledPackage = {
        name: '@thonnas/test-package',
        version: '1.0.0',
        installedAt: new Date().toISOString(),
      };

      await tracker.recordInstallation(pkg);

      const installed = await tracker.isInstalled('@thonnas/test-package');
      expect(installed).toBe(true);
    });

    it('should check exact version when specified', async () => {
      const pkg: InstalledPackage = {
        name: '@thonnas/test-package',
        version: '1.0.0',
        installedAt: new Date().toISOString(),
      };

      await tracker.recordInstallation(pkg);

      expect(await tracker.isInstalled('@thonnas/test-package', '1.0.0')).toBe(true);
      expect(await tracker.isInstalled('@thonnas/test-package', '2.0.0')).toBe(false);
    });
  });

  describe('recordInstallation', () => {
    it('should record package installation', async () => {
      const pkg: InstalledPackage = {
        name: '@thonnas/test-package-A',
        version: '1.0.0',
        installedAt: new Date().toISOString(),
        dependencies: {
          '@thonnas/test-package-B': '^1.0.0',
        },
      };

      await tracker.recordInstallation(pkg);

      const installed = await tracker.getInstalled('@thonnas/test-package-A');
      expect(installed).toBeDefined();
      expect(installed?.name).toBe('@thonnas/test-package-A');
      expect(installed?.version).toBe('1.0.0');
      expect(installed?.dependencies).toEqual({
        '@thonnas/test-package-B': '^1.0.0',
      });
    });

    it('should update existing package', async () => {
      const pkg1: InstalledPackage = {
        name: '@thonnas/test-package',
        version: '1.0.0',
        installedAt: new Date().toISOString(),
      };

      await tracker.recordInstallation(pkg1);

      const pkg2: InstalledPackage = {
        name: '@thonnas/test-package',
        version: '2.0.0',
        installedAt: new Date().toISOString(),
      };

      await tracker.recordInstallation(pkg2);

      const installed = await tracker.getInstalled('@thonnas/test-package');
      expect(installed?.version).toBe('2.0.0');
    });

    it('should track one-of dependencies', async () => {
      const pkg: InstalledPackage = {
        name: '@thonnas/test-package-B',
        version: '1.0.0',
        installedAt: new Date().toISOString(),
        'dependencies-one-of': {
          storage: ['@thonnas/test-package-C', '@thonnas/test-package-D'],
        },
        resolvedOneOf: {
          storage: '@thonnas/test-package-C',
        },
      };

      await tracker.recordInstallation(pkg);

      const installed = await tracker.getInstalled('@thonnas/test-package-B');
      expect(installed?.resolvedOneOf).toEqual({
        storage: '@thonnas/test-package-C',
      });
    });
  });

  describe('removeInstallation', () => {
    it('should remove installed package', async () => {
      const pkg: InstalledPackage = {
        name: '@thonnas/test-package',
        version: '1.0.0',
        installedAt: new Date().toISOString(),
      };

      await tracker.recordInstallation(pkg);
      expect(await tracker.isInstalled('@thonnas/test-package')).toBe(true);

      await tracker.removeInstallation('@thonnas/test-package');
      expect(await tracker.isInstalled('@thonnas/test-package')).toBe(false);
    });

    it('should not error when removing non-existent package', async () => {
      await expect(tracker.removeInstallation('@thonnas/nonexistent')).resolves.not.toThrow();
    });
  });

  describe('getAllInstalled', () => {
    it('should return empty object when no packages installed', async () => {
      const installed = await tracker.getAllInstalled();
      expect(installed).toEqual({});
    });

    it('should return all installed packages', async () => {
      const pkg1: InstalledPackage = {
        name: '@thonnas/package-A',
        version: '1.0.0',
        installedAt: new Date().toISOString(),
      };

      const pkg2: InstalledPackage = {
        name: '@thonnas/package-B',
        version: '2.0.0',
        installedAt: new Date().toISOString(),
      };

      await tracker.recordInstallation(pkg1);
      await tracker.recordInstallation(pkg2);

      const installed = await tracker.getAllInstalled();
      expect(Object.keys(installed).length).toBe(2);
      expect(installed['@thonnas/package-A']).toBeDefined();
      expect(installed['@thonnas/package-B']).toBeDefined();
    });
  });

  describe('findInstalledOption', () => {
    it('should return null when no options installed', async () => {
      const option = await tracker.findInstalledOption([
        '@thonnas/test-package-C',
        '@thonnas/test-package-D',
      ]);

      expect(option).toBeNull();
    });

    it('should return first installed option', async () => {
      const pkgC: InstalledPackage = {
        name: '@thonnas/test-package-C',
        version: '1.0.0',
        installedAt: new Date().toISOString(),
      };

      await tracker.recordInstallation(pkgC);

      const option = await tracker.findInstalledOption([
        '@thonnas/test-package-C',
        '@thonnas/test-package-D',
      ]);

      expect(option).toBe('@thonnas/test-package-C');
    });

    it('should return first option when multiple installed', async () => {
      const pkgC: InstalledPackage = {
        name: '@thonnas/test-package-C',
        version: '1.0.0',
        installedAt: new Date().toISOString(),
      };

      const pkgD: InstalledPackage = {
        name: '@thonnas/test-package-D',
        version: '1.0.0',
        installedAt: new Date().toISOString(),
      };

      await tracker.recordInstallation(pkgC);
      await tracker.recordInstallation(pkgD);

      const option = await tracker.findInstalledOption([
        '@thonnas/test-package-C',
        '@thonnas/test-package-D',
      ]);

      // Should return first in list
      expect(option).toBe('@thonnas/test-package-C');
    });
  });

  describe('recordOneOfChoice', () => {
    it('should record one-of choice', async () => {
      const pkg: InstalledPackage = {
        name: '@thonnas/test-package-B',
        version: '1.0.0',
        installedAt: new Date().toISOString(),
      };

      await tracker.recordInstallation(pkg);

      await tracker.recordOneOfChoice('@thonnas/test-package-B', 'storage', '@thonnas/test-package-C');

      const installed = await tracker.getInstalled('@thonnas/test-package-B');
      expect(installed?.resolvedOneOf).toEqual({
        storage: '@thonnas/test-package-C',
      });
    });

    it('should throw error for non-existent package', async () => {
      await expect(
        tracker.recordOneOfChoice('@thonnas/nonexistent', 'storage', '@thonnas/test-package-C')
      ).rejects.toThrow('Package @thonnas/nonexistent not found');
    });
  });

  describe('clear', () => {
    it('should clear all installations', async () => {
      const pkg1: InstalledPackage = {
        name: '@thonnas/package-A',
        version: '1.0.0',
        installedAt: new Date().toISOString(),
      };

      const pkg2: InstalledPackage = {
        name: '@thonnas/package-B',
        version: '2.0.0',
        installedAt: new Date().toISOString(),
      };

      await tracker.recordInstallation(pkg1);
      await tracker.recordInstallation(pkg2);

      await tracker.clear();

      const installed = await tracker.getAllInstalled();
      expect(Object.keys(installed).length).toBe(0);
    });
  });

  describe('manifest persistence', () => {
    it('should persist across instances', async () => {
      const pkg: InstalledPackage = {
        name: '@thonnas/test-package',
        version: '1.0.0',
        installedAt: new Date().toISOString(),
      };

      await tracker.recordInstallation(pkg);

      // Create new tracker instance (same projectRoot)
      const newTracker = new InstallationTracker(tempDir);
      const installed = await newTracker.isInstalled('@thonnas/test-package');

      expect(installed).toBe(true);
    });

    it('should create manifest file in correct location', async () => {
      const pkg: InstalledPackage = {
        name: '@thonnas/test-package',
        version: '1.0.0',
        installedAt: new Date().toISOString(),
      };

      await tracker.recordInstallation(pkg);

      const manifestPath = path.join(tempDir, '.thonnas', 'installed-packages.json');
      const exists = await fs.pathExists(manifestPath);

      expect(exists).toBe(true);
    });

    it('should handle corrupted manifest gracefully', async () => {
      // Write corrupted JSON
      const manifestPath = path.join(tempDir, '.thonnas', 'installed-packages.json');
      await fs.ensureDir(path.dirname(manifestPath));
      await fs.writeFile(manifestPath, 'not valid json');

      // Should not throw, should return empty manifest
      const installed = await tracker.getAllInstalled();
      expect(installed).toEqual({});
    });
  });
});


