/**
 * Unit tests for PackageInstaller
 */

import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { PackageInstaller } from '../package-installer';
import { Logger } from '../logger';

// Mock all dependencies
jest.mock('../logger');
jest.mock('../output-formatter');
jest.mock('../registry-client');
jest.mock('../dependency-resolver');
jest.mock('../package-extractor');
jest.mock('../file-operations');
jest.mock('../patch-loader');
jest.mock('../patch-applier');

import { OutputFormatter } from '../output-formatter';
import { RegistryClient } from '../registry-client';
import { DependencyResolver } from '../dependency-resolver';
import { PackageExtractor } from '../package-extractor';
import { PatchLoader } from '../patch-loader';
import { PatchApplier } from '../patch-applier';

describe('PackageInstaller', () => {
  let testDir: string;
  let projectRoot: string;
  let installer: PackageInstaller;

  beforeEach(async () => {
    // Create temp test directory
    testDir = await fs.mkdtemp(path.join(os.tmpdir(), 'test-installer-'));
    projectRoot = path.join(testDir, 'project');
    await fs.ensureDir(projectRoot);

    // Create thonnas-package.json
    const thonnasPackage = {
      name: 'test-project',
      version: '1.0.0',
      dependencies: {
        '@thonnas/test-pkg': '^1.0.0',
      },
      thonnas: {},
    };
    await fs.writeJSON(path.join(projectRoot, 'thonnas-package.json'), thonnasPackage);

    // Initialize installer
    installer = new PackageInstaller({ projectRoot });

    // Clear all mocks (clears call history but keeps implementations)
    jest.clearAllMocks();
  });

  afterEach(async () => {
    // Clean up temp directory with retry logic for Windows file locks
    const maxRetries = 3;
    const retryDelay = 100; // ms

    for (let i = 0; i < maxRetries; i++) {
      try {
        if (await fs.pathExists(testDir)) {
          await fs.remove(testDir);
        }
        break; // Success, exit loop
      } catch (error) {
        if (i === maxRetries - 1) {
          console.error(`Failed to clean up test directory after ${maxRetries} attempts: ${testDir}`);
          throw error;
        }
        await new Promise((resolve) => setTimeout(resolve, retryDelay));
      }
    }
  });

  describe('constructor', () => {
    it('should initialize with default project root', () => {
      const defaultInstaller = new PackageInstaller();
      expect(defaultInstaller).toBeInstanceOf(PackageInstaller);
    });

    it('should initialize with custom project root', () => {
      const customInstaller = new PackageInstaller({ projectRoot: '/custom/path' });
      expect(customInstaller).toBeInstanceOf(PackageInstaller);
    });
  });

  describe('installAll', () => {
    it('should throw error if thonnas-package.json does not exist', async () => {
      // Remove thonnas-package.json
      await fs.remove(path.join(projectRoot, 'thonnas-package.json'));

      await expect(installer.installAll()).rejects.toThrow(
        'thonnas-package.json not found'
      );
    });

    it('should log success if no dependencies', async () => {
      // Create thonnas-package.json with no dependencies
      await fs.writeJSON(path.join(projectRoot, 'thonnas-package.json'), {
        name: 'test',
        version: '1.0.0',
        thonnas: {},
      });

      await installer.installAll();

      expect(Logger.info).toHaveBeenCalledWith(expect.stringContaining('No dependencies'));
    });

    it('should resolve and install direct dependencies', async () => {
      // Mock dependency resolution - MUST return packages array
      const mockResolve = jest.fn().mockResolvedValue({
        package: { name: '@thonnas/test-pkg', version: '1.0.0' },
        packages: [{ name: '@thonnas/test-pkg', version: '1.0.0' }],
      });
      DependencyResolver.prototype.resolve = mockResolve;

      // Mock registry client
      const mockDownload = jest.fn().mockResolvedValue('/tmp/test-pkg.tgz');
      RegistryClient.prototype.downloadPackage = mockDownload;

      // Mock package extractor
      PackageExtractor.extractPackage = jest.fn().mockResolvedValue(undefined);

      // Mock patch loader - all methods used by PackageInstaller
      const mockInitialPatch = {
        id: 'initial',
        type: 'initial' as const,
        description: 'Initial patch',
        intent_file: 'patches/intent.md',
        files: [],
        external_files: [],
      };
      const mockManifest = {
        package: '@thonnas/test-pkg',
        version: '1.0.0',
        package_type: 'component' as const,
        patches: [mockInitialPatch],
      };
      PatchLoader.prototype.loadManifest = jest.fn().mockResolvedValue(mockManifest);
      PatchLoader.prototype.getManifest = jest.fn().mockReturnValue(mockManifest);
      PatchLoader.prototype.getInitialPatch = jest.fn().mockReturnValue(mockInitialPatch);
      PatchLoader.prototype.validatePatch = jest.fn().mockResolvedValue(true);
      PatchLoader.prototype.loadIntent = jest.fn().mockResolvedValue('Intent content');
      PatchLoader.prototype.loadPatchContent = jest.fn().mockResolvedValue('patch content');

      // Mock patch applier
      const mockApplyPatches = jest.fn().mockResolvedValue([
        { success: true, file_path: 'test.ts', operation: 'create', applied: false },
      ]);
      PatchApplier.prototype.applyPatches = mockApplyPatches;

      // Recreate installer AFTER setting mocks so it uses the mocked dependencies
      installer = new PackageInstaller({ projectRoot });

      await installer.installAll();

      expect(mockResolve).toHaveBeenCalledWith('@thonnas/test-pkg', '^1.0.0');
      expect(OutputFormatter.success).toHaveBeenCalledWith(expect.stringContaining('All packages installed'));
    });

    it('should handle installation errors and rollback', async () => {
      // Mock dependency resolution - MUST return packages array
      const mockResolve = jest.fn().mockResolvedValue({
        package: { name: '@thonnas/test-pkg', version: '1.0.0' },
        packages: [{ name: '@thonnas/test-pkg', version: '1.0.0' }],
      });
      DependencyResolver.prototype.resolve = mockResolve;

      // Mock registry client to throw error during download
      const mockDownload = jest.fn().mockRejectedValue(new Error('Download failed'));
      RegistryClient.prototype.downloadPackage = mockDownload;

      // Recreate installer AFTER setting mocks
      installer = new PackageInstaller({ projectRoot });

      await expect(installer.installAll()).rejects.toThrow('Download failed');
      expect(mockDownload).toHaveBeenCalled();
    });

    it('should resolve transitive dependencies', async () => {
      // Create package with transitive dependencies
      await fs.writeJSON(path.join(projectRoot, 'thonnas-package.json'), {
        name: 'test',
        version: '1.0.0',
        dependencies: {
          '@thonnas/pkg-a': '^1.0.0',
        },
        thonnas: {},
      });

      // Mock dependency resolution with transitive deps
      const mockResolve = jest.fn().mockResolvedValue({
        package: { name: '@thonnas/pkg-a', version: '1.0.0' },
        packages: [
          { name: '@thonnas/pkg-a', version: '1.0.0' },
          { name: '@thonnas/pkg-b', version: '2.0.0' }, // Transitive
        ],
      });
      DependencyResolver.prototype.resolve = mockResolve;

      // Mock other dependencies
      RegistryClient.prototype.downloadPackage = jest
        .fn()
        .mockResolvedValue('/tmp/pkg.tgz');
      PackageExtractor.extractPackage = jest.fn().mockResolvedValue(undefined);
      
      const mockInitialPatch = {
        id: 'initial',
        type: 'initial' as const,
        description: 'Initial patch',
        intent_file: 'patches/intent.md',
        files: [],
        external_files: [],
      };
      const mockManifest = {
        package: '@thonnas/pkg-a',
        version: '1.0.0',
        package_type: 'component' as const,
        patches: [mockInitialPatch],
      };
      PatchLoader.prototype.loadManifest = jest.fn().mockResolvedValue(mockManifest);
      PatchLoader.prototype.getManifest = jest.fn().mockReturnValue(mockManifest);
      PatchLoader.prototype.getInitialPatch = jest.fn().mockReturnValue(mockInitialPatch);
      PatchLoader.prototype.validatePatch = jest.fn().mockResolvedValue(true);
      PatchLoader.prototype.loadIntent = jest.fn().mockResolvedValue('Intent');
      PatchLoader.prototype.loadPatchContent = jest.fn().mockResolvedValue('patch');
      PatchApplier.prototype.applyPatches = jest.fn().mockResolvedValue([]);

      // Recreate installer AFTER setting mocks
      installer = new PackageInstaller({ projectRoot });

      await installer.installAll();

      // Verify both packages were resolved
      expect(Logger.info).toHaveBeenCalledWith(
        expect.stringContaining('Resolved 2 package(s)')
      );
    });
  });

  describe('error handling', () => {
    it('should handle missing patch manifest gracefully', async () => {
      // Mock successful download and extraction
      const mockResolve = jest.fn().mockResolvedValue({
        package: { name: '@thonnas/test-pkg', version: '1.0.0' },
        packages: [{ name: '@thonnas/test-pkg', version: '1.0.0' }],
      });
      DependencyResolver.prototype.resolve = mockResolve;
      RegistryClient.prototype.downloadPackage = jest
        .fn()
        .mockResolvedValue('/tmp/test.tgz');
      PackageExtractor.extractPackage = jest.fn().mockResolvedValue(undefined);

      // Mock patch loader to throw error (manifest not found)
      PatchLoader.prototype.loadManifest = jest
        .fn()
        .mockRejectedValue(new Error('Patch manifest not found'));

      // Recreate installer AFTER setting mocks
      installer = new PackageInstaller({ projectRoot });

      await expect(installer.installAll()).rejects.toThrow('Patch manifest not found');
    });

    it('should clean up temp directory after installation', async () => {
      // Mock successful installation
      const mockResolve = jest.fn().mockResolvedValue({
        package: { name: '@thonnas/test-pkg', version: '1.0.0' },
        packages: [{ name: '@thonnas/test-pkg', version: '1.0.0' }],
      });
      DependencyResolver.prototype.resolve = mockResolve;

      const tempDir = path.join(projectRoot, '.thonnas', 'packages', 'thonnas-test-pkg-1.0.0');
      await fs.ensureDir(tempDir);

      RegistryClient.prototype.downloadPackage = jest
        .fn()
        .mockResolvedValue(path.join(tempDir, 'pkg.tgz'));
      PackageExtractor.extractPackage = jest.fn().mockResolvedValue(undefined);
      
      const mockInitialPatch = {
        id: 'initial',
        type: 'initial' as const,
        description: 'Initial patch',
        intent_file: 'patches/intent.md',
        files: [],
        external_files: [],
      };
      const mockManifest = {
        package: '@thonnas/test-pkg',
        version: '1.0.0',
        package_type: 'component' as const,
        patches: [mockInitialPatch],
      };
      PatchLoader.prototype.loadManifest = jest.fn().mockResolvedValue(mockManifest);
      PatchLoader.prototype.getManifest = jest.fn().mockReturnValue(mockManifest);
      PatchLoader.prototype.getInitialPatch = jest.fn().mockReturnValue(mockInitialPatch);
      PatchLoader.prototype.validatePatch = jest.fn().mockResolvedValue(true);
      PatchLoader.prototype.loadIntent = jest.fn().mockResolvedValue('Intent');
      PatchLoader.prototype.loadPatchContent = jest.fn().mockResolvedValue('patch');
      PatchApplier.prototype.applyPatches = jest.fn().mockResolvedValue([]);

      // Recreate installer AFTER setting mocks
      installer = new PackageInstaller({ projectRoot });

      await installer.installAll();

      // Temp directory should be cleaned up
      // Note: Actual cleanup happens in finally block - tested by observing cleanup message
      expect(Logger.debug).toHaveBeenCalledWith(expect.stringContaining('Cleaning up temp package'));
    });
  });

  describe('complex scenarios', () => {
    it('should handle multiple direct dependencies', async () => {
      // Create package with multiple dependencies
      await fs.writeJSON(path.join(projectRoot, 'thonnas-package.json'), {
        name: 'test',
        version: '1.0.0',
        dependencies: {
          '@thonnas/pkg-a': '^1.0.0',
          '@thonnas/pkg-b': '^2.0.0',
          '@thonnas/pkg-c': '^3.0.0',
        },
        thonnas: {},
      });

      // Mock dependency resolution (each package resolves to itself)
      const mockResolve = jest.fn()
        .mockResolvedValueOnce({
          package: { name: '@thonnas/pkg-a', version: '1.0.0' },
          packages: [{ name: '@thonnas/pkg-a', version: '1.0.0' }],
        })
        .mockResolvedValueOnce({
          package: { name: '@thonnas/pkg-b', version: '2.0.0' },
          packages: [{ name: '@thonnas/pkg-b', version: '2.0.0' }],
        })
        .mockResolvedValueOnce({
          package: { name: '@thonnas/pkg-c', version: '3.0.0' },
          packages: [{ name: '@thonnas/pkg-c', version: '3.0.0' }],
        });
      DependencyResolver.prototype.resolve = mockResolve;

      // Mock successful installation
      RegistryClient.prototype.downloadPackage = jest
        .fn()
        .mockResolvedValue('/tmp/pkg.tgz');
      PackageExtractor.extractPackage = jest.fn().mockResolvedValue(undefined);
      
      const mockInitialPatch = {
        id: 'initial',
        type: 'initial' as const,
        description: 'Initial patch',
        intent_file: 'patches/intent.md',
        files: [],
        external_files: [],
      };
      const mockManifest = {
        package: '@thonnas/test',
        version: '1.0.0',
        package_type: 'component' as const,
        patches: [mockInitialPatch],
      };
      PatchLoader.prototype.loadManifest = jest.fn().mockResolvedValue(mockManifest);
      PatchLoader.prototype.getManifest = jest.fn().mockReturnValue(mockManifest);
      PatchLoader.prototype.getInitialPatch = jest.fn().mockReturnValue(mockInitialPatch);
      PatchLoader.prototype.validatePatch = jest.fn().mockResolvedValue(true);
      PatchLoader.prototype.loadIntent = jest.fn().mockResolvedValue('Intent');
      PatchLoader.prototype.loadPatchContent = jest.fn().mockResolvedValue('patch');
      PatchApplier.prototype.applyPatches = jest.fn().mockResolvedValue([]);

      // Recreate installer AFTER setting mocks
      installer = new PackageInstaller({ projectRoot });

      await installer.installAll();

      // Verify all packages were resolved
      expect(mockResolve).toHaveBeenCalledTimes(3);
      expect(Logger.info).toHaveBeenCalledWith(expect.stringContaining('3 package(s)'));
    });
  });
});


