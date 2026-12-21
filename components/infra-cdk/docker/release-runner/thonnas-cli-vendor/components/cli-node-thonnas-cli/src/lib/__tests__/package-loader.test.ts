/**
 * Package Loader Tests
 */

import * as fs from 'fs-extra';
import * as path from 'path';
import * as tar from 'tar';
import * as crypto from 'crypto';
import { PackageLoader } from '../package-loader';
import { PackageSourceConfigManager } from '../package-source-config';

describe('PackageLoader', () => {
  let loader: PackageLoader;
  let tempDir: string;
  let mockRegistryDir: string;
  let configManager: PackageSourceConfigManager;

  beforeEach(async () => {
    // @intent Force local package mode for tests
    configManager = PackageSourceConfigManager.getInstance();
    configManager.useLocalPackages(); // Use default local path
    
    // Create temporary directory for testing
    tempDir = path.join(__dirname, `test-loader-${Date.now()}`);
    mockRegistryDir = path.join(tempDir, '.thonnas', 'packages', 'mocks', '@thonnas');
    await fs.ensureDir(mockRegistryDir);

    loader = new PackageLoader(tempDir);
  });

  afterEach(async () => {
    // Clean up
    await fs.remove(tempDir);
  });

  /**
   * Helper: Create a mock package
   */
  async function createMockPackage(
    name: string,
    version: string,
    patchCount: number = 2
  ): Promise<string> {
    const packageKey = `${name}-${version}`;
    const packageDir = path.join(tempDir, 'package-source', packageKey);

    // Create package structure
    await fs.ensureDir(packageDir);

    // Create package.json
    const packageJson = {
      name: `@thonnas/${name}`,
      version,
      description: `Test package ${name}`,
    };
    await fs.writeJSON(path.join(packageDir, 'package.json'), packageJson, { spaces: 2 });

    // Create thonnas-package.json
    const thonnasPackageJson = {
      name: `@thonnas/${name}`,
      version,
      dependencies: {},
      'dependencies-one-of': {},
    };
    await fs.writeJSON(path.join(packageDir, 'thonnas-package.json'), thonnasPackageJson, { spaces: 2 });

    // Create README.md
    await fs.writeFile(path.join(packageDir, 'README.md'), `# ${name}\n\nTest package`);

    // Create patches directory
    const patchesDir = path.join(packageDir, 'patches');
    const initialDir = path.join(patchesDir, 'initial');
    await fs.ensureDir(initialDir);

    // Create intent.md
    await fs.writeFile(
      path.join(patchesDir, 'intent.md'),
      `# Installation Intent: ${name}\n\nTest installation`
    );

    // Create patches
    const patches = [];
    for (let i = 1; i <= patchCount; i++) {
      const patchFile = `00${i}-README-md.patch`;
      const patchContent = `diff --git a/test-file-${i}.md b/test-file-${i}.md
new file mode 100644
index 0000000..1234567
--- /dev/null
+++ b/test-file-${i}.md
@@ -0,0 +1,1 @@
+Test file ${i}
`;
      await fs.writeFile(path.join(initialDir, patchFile), patchContent);

      patches.push({
        file: patchFile,
        target_path: `components/${name}/test-file-${i}.md`,
        operation: 'create',
        description: `Create test-file-${i}.md`,
      });
    }

    // Create manifest.json
    const manifest = {
      version: '1.0',
      package: `@thonnas/${name}`,
      package_version: version,
      patches,
    };
    await fs.writeJSON(path.join(patchesDir, 'manifest.json'), manifest, { spaces: 2 });

    // Create tarball
    const tarballPath = path.join(mockRegistryDir, `${packageKey}.tgz`);
    await tar.create(
      {
        gzip: true,
        file: tarballPath,
        cwd: path.dirname(packageDir),
      },
      [path.basename(packageDir)]
    );

    // Calculate SHA-512 checksum
    const sha512 = await calculateSHA512(tarballPath);
    const sha256 = await calculateSHA256(tarballPath);

    // Create metadata file
    const metadata = {
      name: `@thonnas/${name}`,
      version,
      dist: {
        tarball: tarballPath,
        shasum: sha256.substring(0, 40),
        integrity: `sha512-${Buffer.from(sha512, 'hex').toString('base64')}`,
        unpackedSize: 1024,
        fileCount: 5,
        patchCount,
      },
      checksums: {
        sha256,
        sha512,
      },
    };

    const metaPath = path.join(mockRegistryDir, `${packageKey}.meta.json`);
    await fs.writeJSON(metaPath, metadata, { spaces: 2 });

    return packageKey;
  }

  /**
   * Helper: Calculate SHA-512 checksum
   */
  async function calculateSHA512(filePath: string): Promise<string> {
    return new Promise((resolve, reject) => {
      const hash = crypto.createHash('sha512');
      const stream = fs.createReadStream(filePath);

      stream.on('data', (data) => hash.update(data));
      stream.on('end', () => resolve(hash.digest('hex')));
      stream.on('error', (error) => reject(error));
    });
  }

  /**
   * Helper: Calculate SHA-256 checksum
   */
  async function calculateSHA256(filePath: string): Promise<string> {
    return new Promise((resolve, reject) => {
      const hash = crypto.createHash('sha256');
      const stream = fs.createReadStream(filePath);

      stream.on('data', (data) => hash.update(data));
      stream.on('end', () => resolve(hash.digest('hex')));
      stream.on('error', (error) => reject(error));
    });
  }

  describe('loadPackage', () => {
    it('should load package successfully', async () => {
      await createMockPackage('test-package-A', '1.0.0', 2);

      const loaded = await loader.loadPackage('@thonnas/test-package-A', '1.0.0');

      expect(loaded).toBeDefined();
      expect(loaded.name).toBe('@thonnas/test-package-A');
      expect(loaded.version).toBe('1.0.0');
      expect(loaded.manifest.patches.length).toBe(2);
      expect(loaded.thonnasPackage.name).toBe('@thonnas/test-package-A');
    });

    it('should verify checksum successfully', async () => {
      await createMockPackage('test-package-B', '1.0.0', 2);

      await expect(
        loader.loadPackage('@thonnas/test-package-B', '1.0.0')
      ).resolves.toBeDefined();
    });

    it('should throw error for missing tarball', async () => {
      await expect(
        loader.loadPackage('@thonnas/nonexistent', '1.0.0')
      ).rejects.toThrow('Package tarball not found');
    });

    it('should throw error for missing metadata', async () => {
      // Create tarball without metadata
      const packageKey = 'test-package-C-1.0.0';
      const tarballPath = path.join(mockRegistryDir, `${packageKey}.tgz`);
      await fs.ensureFile(tarballPath);

      await expect(
        loader.loadPackage('@thonnas/test-package-C', '1.0.0')
      ).rejects.toThrow('Package metadata not found');
    });

    it('should throw error for checksum mismatch', async () => {
      const packageKey = await createMockPackage('test-package-D', '1.0.0', 2);

      // Corrupt the tarball
      const tarballPath = path.join(mockRegistryDir, `${packageKey}.tgz`);
      await fs.appendFile(tarballPath, 'corrupted data');

      await expect(
        loader.loadPackage('@thonnas/test-package-D', '1.0.0')
      ).rejects.toThrow('Package integrity check failed');
    });

    it('should extract tarball to cache directory', async () => {
      await createMockPackage('test-package-E', '1.0.0', 2);

      const loaded = await loader.loadPackage('@thonnas/test-package-E', '1.0.0');

      const cacheDir = path.join(tempDir, '.thonnas', 'cache', 'extracted');
      const extractedPath = path.join(cacheDir, 'test-package-E-1.0.0', 'test-package-E-1.0.0');

      expect(await fs.pathExists(extractedPath)).toBe(true);
      expect(loaded.extractedPath).toBe(extractedPath);
    });

    it('should load packages from a scoped tarball root', async () => {
      const name = 'test-package-scoped';
      const version = '1.0.0';
      const packageKey = `${name}-${version}`;
      const packageDir = path.join(tempDir, 'package-source', '@thonnas', packageKey);
      await fs.ensureDir(path.join(packageDir, 'patches'));
      await fs.writeJSON(path.join(packageDir, 'thonnas-package.json'), {
        name: `@thonnas/${name}`,
        version,
        dependencies: {},
        'dependencies-one-of': {},
      }, { spaces: 2 });
      await fs.writeJSON(path.join(packageDir, 'patches', 'manifest.json'), {
        version: '1.0',
        package: `@thonnas/${name}`,
        package_version: version,
        patches: [],
      }, { spaces: 2 });

      const tarballPath = path.join(mockRegistryDir, `${packageKey}.tgz`);
      await tar.create(
        {
          gzip: true,
          file: tarballPath,
          cwd: path.join(tempDir, 'package-source'),
        },
        [`./@thonnas/${packageKey}`]
      );
      const sha512 = await calculateSHA512(tarballPath);
      const sha256 = await calculateSHA256(tarballPath);
      await fs.writeJSON(path.join(mockRegistryDir, `${packageKey}.meta.json`), {
        name: `@thonnas/${name}`,
        version,
        dist: { tarball: tarballPath, patchCount: 0 },
        checksums: { sha256, sha512 },
      }, { spaces: 2 });

      const loaded = await loader.loadPackage(`@thonnas/${name}`, version);

      expect(loaded.thonnasPackage.name).toBe(`@thonnas/${name}`);
      expect(loaded.extractedPath).toBe(
        path.join(tempDir, '.thonnas', 'cache', 'extracted', packageKey, '@thonnas', packageKey)
      );
    });

    it('should read thonnas-package.json from extracted package', async () => {
      await createMockPackage('test-package-F', '1.0.0', 2);

      const loaded = await loader.loadPackage('@thonnas/test-package-F', '1.0.0');

      expect(loaded.thonnasPackage).toBeDefined();
      expect(loaded.thonnasPackage.name).toBe('@thonnas/test-package-F');
      expect(loaded.thonnasPackage.version).toBe('1.0.0');
    });

    it('should read manifest.json from extracted package', async () => {
      await createMockPackage('test-package-G', '1.0.0', 3);

      const loaded = await loader.loadPackage('@thonnas/test-package-G', '1.0.0');

      expect(loaded.manifest).toBeDefined();
      expect(loaded.manifest.version).toBe('1.0');
      expect(loaded.manifest.package).toBe('@thonnas/test-package-G');
      expect(loaded.manifest.patches.length).toBe(3);
    });

    it('should handle missing thonnas-package.json', async () => {
      const packageKey = await createMockPackage('test-package-H', '1.0.0', 2);

      // Remove thonnas-package.json from source before creating tarball
      const packageDir = path.join(tempDir, 'package-source', packageKey);
      const tarballPath = path.join(mockRegistryDir, `${packageKey}.tgz`);
      const metaPath = path.join(mockRegistryDir, `${packageKey}.meta.json`);

      // Remove existing tarball and metadata
      await fs.remove(tarballPath);
      await fs.remove(metaPath);

      // Remove thonnas-package.json
      await fs.remove(path.join(packageDir, 'thonnas-package.json'));

      // Recreate tarball without thonnas-package.json
      await tar.create(
        {
          gzip: true,
          file: tarballPath,
          cwd: path.dirname(packageDir),
        },
        [path.basename(packageDir)]
      );

      // Recreate metadata
      const sha512 = await calculateSHA512(tarballPath);
      const sha256 = await calculateSHA256(tarballPath);
      const metadata = {
        name: '@thonnas/test-package-H',
        version: '1.0.0',
        dist: {
          tarball: tarballPath,
          patchCount: 2,
        },
        checksums: {
          sha256,
          sha512,
        },
      };
      await fs.writeJSON(metaPath, metadata, { spaces: 2 });

      await expect(
        loader.loadPackage('@thonnas/test-package-H', '1.0.0')
      ).rejects.toThrow('thonnas-package.json not found');
    });

    it('should handle missing manifest.json', async () => {
      const packageKey = await createMockPackage('test-package-I', '1.0.0', 2);

      // Remove manifest.json from source
      const packageDir = path.join(tempDir, 'package-source', packageKey);
      const tarballPath = path.join(mockRegistryDir, `${packageKey}.tgz`);
      const metaPath = path.join(mockRegistryDir, `${packageKey}.meta.json`);

      // Remove existing tarball and metadata
      await fs.remove(tarballPath);
      await fs.remove(metaPath);

      // Remove manifest.json
      await fs.remove(path.join(packageDir, 'patches', 'manifest.json'));

      // Recreate tarball
      await tar.create(
        {
          gzip: true,
          file: tarballPath,
          cwd: path.dirname(packageDir),
        },
        [path.basename(packageDir)]
      );

      // Recreate metadata
      const sha512 = await calculateSHA512(tarballPath);
      const sha256 = await calculateSHA256(tarballPath);
      const metadata = {
        name: '@thonnas/test-package-I',
        version: '1.0.0',
        dist: {
          tarball: tarballPath,
          patchCount: 2,
        },
        checksums: {
          sha256,
          sha512,
        },
      };
      await fs.writeJSON(metaPath, metadata, { spaces: 2 });

      await expect(
        loader.loadPackage('@thonnas/test-package-I', '1.0.0')
      ).rejects.toThrow('patches/manifest.json not found');
    });
  });

  describe('clearCache', () => {
    it('should clear cache directory', async () => {
      await createMockPackage('test-package-J', '1.0.0', 2);

      // Load package to populate cache
      await loader.loadPackage('@thonnas/test-package-J', '1.0.0');

      const cacheDir = path.join(tempDir, '.thonnas', 'cache', 'extracted');
      expect(await fs.pathExists(cacheDir)).toBe(true);

      // Clear cache
      await loader.clearCache();

      expect(await fs.pathExists(cacheDir)).toBe(false);
    });

    it('should not error if cache does not exist', async () => {
      await expect(loader.clearCache()).resolves.not.toThrow();
    });
  });

  describe('parsePackageSpec', () => {
    it('should handle scoped package with version', () => {
      // This is tested indirectly through loadPackage
      // The parsePackageSpec logic is in ComponentInstallCommand
    });
  });

  describe('checksum verification', () => {
    it('should skip verification if no checksums in metadata', async () => {
      const packageKey = await createMockPackage('test-package-K', '1.0.0', 2);

      // Modify metadata to remove checksums
      const metaPath = path.join(mockRegistryDir, `${packageKey}.meta.json`);
      const metadata = await fs.readJSON(metaPath);
      delete metadata.checksums;
      await fs.writeJSON(metaPath, metadata, { spaces: 2 });

      // Should not throw (verification skipped with warning)
      await expect(
        loader.loadPackage('@thonnas/test-package-K', '1.0.0')
      ).resolves.toBeDefined();
    });
  });
});


