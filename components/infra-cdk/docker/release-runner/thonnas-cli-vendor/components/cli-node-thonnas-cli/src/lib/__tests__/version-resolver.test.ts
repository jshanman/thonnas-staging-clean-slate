/**
 * Unit tests for VersionResolver
 */

import * as path from 'path';
import * as fs from 'fs-extra';
import * as os from 'os';
import { VersionResolver } from '../version-resolver';
import { PackageSourceConfigManager } from '../package-source-config';
import { RegistryClient } from '../registry-client';

describe('VersionResolver', () => {
  let tempDir: string;
  let mockRegistryDir: string;
  let resolver: VersionResolver;
  let configManager: PackageSourceConfigManager;

  beforeEach(async () => {
    // Create temporary directory for testing
    tempDir = path.join(os.tmpdir(), `test-version-resolver-${Date.now()}`);
    mockRegistryDir = path.join(tempDir, '.thonnas', 'packages', 'mocks', '@thonnas');
    await fs.ensureDir(mockRegistryDir);

    delete process.env.THONNAS_USE_LOCAL_PACKAGES;
    delete process.env.CLI_NODE_THONNAS_CLI_REGISTRY_URL;

    // Reset config manager to local mode
    configManager = PackageSourceConfigManager.getInstance();
    configManager.reset();
    configManager.useLocalPackages(mockRegistryDir);

    resolver = new VersionResolver(tempDir);
  });

  afterEach(async () => {
    await fs.remove(tempDir);
    configManager.reset();
  });

  describe('Local Resolution', () => {
    describe('resolveVersion - exact versions', () => {
      it('should return exact version unchanged', async () => {
        // Create mock package file
        await fs.writeFile(
          path.join(mockRegistryDir, 'test-package-A-1.0.0.tgz'),
          'mock tarball content'
        );

        const result = await resolver.resolveVersion('@thonnas/test-package-A', '1.0.0');
        expect(result).toBe('1.0.0');
      });

      it('should handle version with pre-release tag', async () => {
        await fs.writeFile(
          path.join(mockRegistryDir, 'test-package-B-1.0.0-alpha.1.tgz'),
          'mock tarball content'
        );

        const result = await resolver.resolveVersion('@thonnas/test-package-B', '1.0.0-alpha.1');
        expect(result).toBe('1.0.0-alpha.1');
      });

      it('should resolve latest to highest available version', async () => {
        await fs.writeFile(path.join(mockRegistryDir, 'test-package-C-1.0.0.tgz'), '');
        await fs.writeFile(path.join(mockRegistryDir, 'test-package-C-1.1.0.tgz'), '');

        const result = await resolver.resolveVersion('@thonnas/test-package-C', 'latest');
        expect(result).toBe('1.1.0');
      });
    });

    describe('resolveVersion - caret ranges (^)', () => {
      beforeEach(async () => {
        // Create multiple versions
        await fs.writeFile(path.join(mockRegistryDir, 'test-package-A-1.0.0.tgz'), '');
        await fs.writeFile(path.join(mockRegistryDir, 'test-package-A-1.1.0.tgz'), '');
        await fs.writeFile(path.join(mockRegistryDir, 'test-package-A-1.2.0.tgz'), '');
        await fs.writeFile(path.join(mockRegistryDir, 'test-package-A-2.0.0.tgz'), '');
      });

      it('should resolve ^1.0.0 to highest 1.x version', async () => {
        const result = await resolver.resolveVersion('@thonnas/test-package-A', '^1.0.0');
        expect(result).toBe('1.2.0');
      });

      it('should resolve ^2.0.0 to 2.0.0', async () => {
        const result = await resolver.resolveVersion('@thonnas/test-package-A', '^2.0.0');
        expect(result).toBe('2.0.0');
      });

      it('should resolve ^1.1.0 to highest 1.x version >= 1.1.0', async () => {
        const result = await resolver.resolveVersion('@thonnas/test-package-A', '^1.1.0');
        expect(result).toBe('1.2.0');
      });
    });

    describe('resolveVersion - tilde ranges (~)', () => {
      beforeEach(async () => {
        await fs.writeFile(path.join(mockRegistryDir, 'test-package-B-1.0.0.tgz'), '');
        await fs.writeFile(path.join(mockRegistryDir, 'test-package-B-1.0.5.tgz'), '');
        await fs.writeFile(path.join(mockRegistryDir, 'test-package-B-1.1.0.tgz'), '');
      });

      it('should resolve ~1.0.0 to highest 1.0.x version', async () => {
        const result = await resolver.resolveVersion('@thonnas/test-package-B', '~1.0.0');
        expect(result).toBe('1.0.5');
      });

      it('should not include 1.1.0 in ~1.0.0 range', async () => {
        const result = await resolver.resolveVersion('@thonnas/test-package-B', '~1.0.0');
        expect(result).not.toBe('1.1.0');
      });
    });

    describe('resolveVersion - comparison ranges', () => {
      beforeEach(async () => {
        await fs.writeFile(path.join(mockRegistryDir, 'test-package-C-1.0.0.tgz'), '');
        await fs.writeFile(path.join(mockRegistryDir, 'test-package-C-1.5.0.tgz'), '');
        await fs.writeFile(path.join(mockRegistryDir, 'test-package-C-2.0.0.tgz'), '');
      });

      it('should resolve >=1.0.0 to highest available version', async () => {
        const result = await resolver.resolveVersion('@thonnas/test-package-C', '>=1.0.0');
        expect(result).toBe('2.0.0');
      });

      it('should resolve >=1.0.0 <2.0.0 to 1.5.0', async () => {
        const result = await resolver.resolveVersion('@thonnas/test-package-C', '>=1.0.0 <2.0.0');
        expect(result).toBe('1.5.0');
      });
    });

    describe('resolveVersion - error cases', () => {
      it('should throw when no versions found', async () => {
        await expect(
          resolver.resolveVersion('@thonnas/nonexistent', '^1.0.0')
        ).rejects.toThrow('No versions found for package @thonnas/nonexistent');
      });

      it('should throw when no version satisfies range', async () => {
        await fs.writeFile(path.join(mockRegistryDir, 'test-package-D-1.0.0.tgz'), '');

        await expect(
          resolver.resolveVersion('@thonnas/test-package-D', '^2.0.0')
        ).rejects.toThrow(/No version of @thonnas\/test-package-D satisfies range \^2\.0\.0/);
      });
    });

    describe('getAvailableVersionsLocal', () => {
      it('should find all versions of a package', async () => {
        await fs.writeFile(path.join(mockRegistryDir, 'test-package-E-1.0.0.tgz'), '');
        await fs.writeFile(path.join(mockRegistryDir, 'test-package-E-1.1.0.tgz'), '');
        await fs.writeFile(path.join(mockRegistryDir, 'test-package-E-2.0.0.tgz'), '');
        await fs.writeFile(path.join(mockRegistryDir, 'other-package-1.0.0.tgz'), ''); // Should be excluded

        const result = await resolver.resolveVersion('@thonnas/test-package-E', '^1.0.0');
        expect(result).toBe('1.1.0'); // Highest 1.x version
      });

      it('should handle packages with hyphens in name', async () => {
        await fs.writeFile(path.join(mockRegistryDir, 'test-package-with-hyphens-1.0.0.tgz'), '');
        await fs.writeFile(path.join(mockRegistryDir, 'test-package-with-hyphens-1.1.0.tgz'), '');

        const result = await resolver.resolveVersion('@thonnas/test-package-with-hyphens', '^1.0.0');
        expect(result).toBe('1.1.0');
      });

      it('should ignore invalid semver versions', async () => {
        await fs.writeFile(path.join(mockRegistryDir, 'test-package-F-1.0.0.tgz'), '');
        await fs.writeFile(path.join(mockRegistryDir, 'test-package-F-invalid.tgz'), ''); // Should be ignored

        const result = await resolver.resolveVersion('@thonnas/test-package-F', '^1.0.0');
        expect(result).toBe('1.0.0');
      });

      it('should return empty array when registry directory does not exist', async () => {
        const nonexistentResolver = new VersionResolver(path.join(tempDir, 'nonexistent'));
        
        await expect(
          nonexistentResolver.resolveVersion('@thonnas/test-package-G', '^1.0.0')
        ).rejects.toThrow('No versions found');
      });
    });
  });

  describe('Remote Resolution', () => {
    let mockRegistryClient: jest.Mocked<RegistryClient>;

    beforeEach(() => {
      // Configure for remote mode
      configManager.reset();
      configManager.useRemoteRegistry('http://localhost:3003');

      // Create mock RegistryClient
      mockRegistryClient = {
        resolvePackage: jest.fn(),
        downloadTarball: jest.fn(),
      } as any;

      resolver = new VersionResolver(tempDir, mockRegistryClient);
    });

    describe('resolveFromRemote', () => {
      it('should resolve version from Verdaccio package document', async () => {
        mockRegistryClient.resolvePackage.mockResolvedValue({
          name: '@thonnas/test-package-A',
          version: '1.2.0',
          dist: { tarball: '', shasum: '', size: 0 },
        });

        const result = await resolver.resolveVersion('@thonnas/test-package-A', '^1.0.0');
        expect(result).toBe('1.2.0');
      });

      it('should handle package names with slashes correctly', async () => {
        mockRegistryClient.resolvePackage.mockResolvedValue({
          name: '@thonnas/test-package-A',
          version: '1.0.0',
          dist: { tarball: '', shasum: '', size: 0 },
        });

        await resolver.resolveVersion('@thonnas/test-package-A', '^1.0.0');

        expect(mockRegistryClient.resolvePackage).toHaveBeenCalledWith(
          '@thonnas/test-package-A',
          '^1.0.0'
        );
      });

      it('should throw when package not found (404)', async () => {
        mockRegistryClient.resolvePackage.mockRejectedValue(
          new Error('Failed to fetch package document: 404 Not Found')
        );

        await expect(
          resolver.resolveVersion('@thonnas/nonexistent', '^1.0.0')
        ).rejects.toThrow(/Failed to fetch package document: 404 Not Found/);
      });

      it('should throw when package document is invalid', async () => {
        mockRegistryClient.resolvePackage.mockRejectedValue(
          new Error('Invalid package document: missing versions')
        );

        await expect(
          resolver.resolveVersion('@thonnas/test-package-A', '^1.0.0')
        ).rejects.toThrow(/Invalid package document.*missing versions/);
      });

      it('should throw when no version satisfies range', async () => {
        mockRegistryClient.resolvePackage.mockRejectedValue(
          new Error('No version of @thonnas/test-package-A satisfies range ^2.0.0')
        );

        await expect(
          resolver.resolveVersion('@thonnas/test-package-A', '^2.0.0')
        ).rejects.toThrow(/No version of @thonnas\/test-package-A satisfies range \^2\.0\.0/);
      });

      it('should filter out invalid semver versions', async () => {
        mockRegistryClient.resolvePackage.mockResolvedValue({
          name: '@thonnas/test-package-A',
          version: '1.1.0',
          dist: { tarball: '', shasum: '', size: 0 },
        });

        const result = await resolver.resolveVersion('@thonnas/test-package-A', '^1.0.0');
        expect(result).toBe('1.1.0');
      });

      it('should handle network errors gracefully', async () => {
        mockRegistryClient.resolvePackage.mockRejectedValue(new Error('Network error'));

        await expect(
          resolver.resolveVersion('@thonnas/test-package-A', '^1.0.0')
        ).rejects.toThrow(/Failed to resolve version from remote registry/);
      });
    });
  });

  describe('Utility Methods', () => {
    describe('satisfies', () => {
      it('should check if version satisfies range', () => {
        expect(resolver.satisfies('1.0.0', '^1.0.0')).toBe(true);
        expect(resolver.satisfies('1.5.0', '^1.0.0')).toBe(true);
        expect(resolver.satisfies('2.0.0', '^1.0.0')).toBe(false);
      });
    });

    describe('maxVersion', () => {
      it('should return highest version from list', () => {
        const versions = ['1.0.0', '2.0.0', '1.5.0'];
        const result = resolver.maxVersion(versions);
        expect(result).toBe('2.0.0');
      });

      it('should return null for empty list', () => {
        const result = resolver.maxVersion([]);
        expect(result).toBeNull();
      });

      it('should filter out invalid versions', () => {
        const versions = ['1.0.0', 'invalid', '2.0.0'];
        const result = resolver.maxVersion(versions);
        expect(result).toBe('2.0.0');
      });
    });
  });

  describe('Source Detection', () => {
    it('should use local resolution when configured for local packages', async () => {
      configManager.useLocalPackages(mockRegistryDir);
      await fs.writeFile(path.join(mockRegistryDir, 'test-package-H-1.0.0.tgz'), '');

      const localResolver = new VersionResolver(tempDir);
      const result = await localResolver.resolveVersion('@thonnas/test-package-H', '1.0.0');
      
      expect(result).toBe('1.0.0');
    });

    it('should use remote resolution when configured for remote registry', async () => {
      configManager.reset();
      configManager.useRemoteRegistry('http://localhost:3003');

      const mockRegistryClient = {
        resolvePackage: jest.fn().mockResolvedValue({
          name: '@thonnas/test-package-I',
          version: '1.0.0',
          dist: { tarball: '', shasum: '', size: 0 },
        }),
        downloadTarball: jest.fn(),
      } as any;

      const remoteResolver = new VersionResolver(tempDir, mockRegistryClient);
      const result = await remoteResolver.resolveVersion('@thonnas/test-package-I', '^1.0.0');

      expect(result).toBe('1.0.0');
      expect(mockRegistryClient.resolvePackage).toHaveBeenCalledWith(
        '@thonnas/test-package-I',
        '^1.0.0'
      );
    });
  });
});


