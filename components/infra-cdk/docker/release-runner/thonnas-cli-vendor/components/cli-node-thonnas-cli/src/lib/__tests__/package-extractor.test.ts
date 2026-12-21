/**
 * Package Extractor Tests
 */

import { PackageExtractor, ExtractionError } from '../package-extractor';
import { ThonnasPackage } from '../types';
import * as fs from 'fs-extra';
import * as path from 'path';
import * as os from 'os';
import * as tar from 'tar';

describe('PackageExtractor', () => {
  let tempDir: string;
  let extractDir: string;
  let tarballPath: string;

  beforeEach(async () => {
    tempDir = path.join(os.tmpdir(), `thonnas-extractor-test-${Date.now()}`);
    extractDir = path.join(tempDir, 'extract');
    tarballPath = path.join(tempDir, 'test-package.tgz');
    await fs.ensureDir(tempDir);
    await fs.ensureDir(extractDir);
  });

  afterEach(async () => {
    if (await fs.pathExists(tempDir)) {
      await fs.remove(tempDir);
    }
  });

  /**
   * Helper to create a valid test tarball
   */
  async function createValidTarball(): Promise<string> {
    const packageDir = path.join(tempDir, 'package');
    await fs.ensureDir(packageDir);

    // Create thonnas-package.json
    const packageJson: ThonnasPackage = {
      name: '@thonnas/test-package',
      version: '1.0.0',
      thonnas: {
        package_type: 'component',
      },
    };

    await fs.writeJSON(path.join(packageDir, 'thonnas-package.json'), packageJson);

    // Create some additional files
    await fs.writeFile(path.join(packageDir, 'README.md'), '# Test Package');
    await fs.ensureDir(path.join(packageDir, 'src'));
    await fs.writeFile(path.join(packageDir, 'src', 'index.ts'), 'export {};');

    // Create tarball
    await tar.create(
      {
        gzip: true,
        file: tarballPath,
        cwd: tempDir,
      },
      ['package']
    );

    return tarballPath;
  }

  describe('Extraction', () => {
    it('should extract a valid tarball', async () => {
      await createValidTarball();

      const extractedPath = await PackageExtractor.extractPackage(
        tarballPath,
        extractDir
      );

      expect(extractedPath).toBe(extractDir);

      // Verify files were extracted
      expect(await fs.pathExists(path.join(extractDir, 'thonnas-package.json'))).toBe(
        true
      );
      expect(await fs.pathExists(path.join(extractDir, 'README.md'))).toBe(true);
      expect(await fs.pathExists(path.join(extractDir, 'src', 'index.ts'))).toBe(true);
    });

    it('should extract and validate package structure', async () => {
      await createValidTarball();

      const extractedPath = await PackageExtractor.extractPackage(
        tarballPath,
        extractDir,
        { validate: true }
      );

      expect(extractedPath).toBe(extractDir);

      // Package should be valid (validated during extraction)
      const packageJsonPath = path.join(extractDir, 'thonnas-package.json');
      const packageJson = await fs.readJSON(packageJsonPath);
      expect(packageJson.name).toBe('@thonnas/test-package');
    });

    it('should extract without validation when disabled', async () => {
      await createValidTarball();

      const extractedPath = await PackageExtractor.extractPackage(
        tarballPath,
        extractDir,
        { validate: false }
      );

      expect(extractedPath).toBe(extractDir);
    });

    it('should strip top-level package directory', async () => {
      await createValidTarball();

      await PackageExtractor.extractPackage(tarballPath, extractDir);

      // Files should be directly in extractDir, not in extractDir/package
      expect(await fs.pathExists(path.join(extractDir, 'package'))).toBe(false);
      expect(await fs.pathExists(path.join(extractDir, 'thonnas-package.json'))).toBe(
        true
      );
    });
  });

  describe('Error Handling', () => {
    it('should fail if tarball does not exist', async () => {
      await expect(
        PackageExtractor.extractPackage(
          path.join(tempDir, 'nonexistent.tgz'),
          extractDir
        )
      ).rejects.toThrow(/not found/);
    });

    it('should fail if tarball is not a file', async () => {
      // Create a directory instead of file
      await fs.ensureDir(tarballPath);

      await expect(
        PackageExtractor.extractPackage(tarballPath, extractDir)
      ).rejects.toThrow(/Not a file/);
    });

    it('should fail if package is missing thonnas-package.json', async () => {
      // Create tarball without thonnas-package.json
      const packageDir = path.join(tempDir, 'package');
      await fs.ensureDir(packageDir);
      await fs.writeFile(path.join(packageDir, 'README.md'), '# Test');

      await tar.create(
        {
          gzip: true,
          file: tarballPath,
          cwd: tempDir,
        },
        ['package']
      );

      await expect(
        PackageExtractor.extractPackage(tarballPath, extractDir, { validate: true })
      ).rejects.toThrow(/missing thonnas-package.json/);
    });

    it('should fail if thonnas-package.json is invalid', async () => {
      // Create tarball with invalid thonnas-package.json
      const packageDir = path.join(tempDir, 'package');
      await fs.ensureDir(packageDir);
      await fs.writeFile(
        path.join(packageDir, 'thonnas-package.json'),
        '{ invalid json }'
      );

      await tar.create(
        {
          gzip: true,
          file: tarballPath,
          cwd: tempDir,
        },
        ['package']
      );

      await expect(
        PackageExtractor.extractPackage(tarballPath, extractDir, { validate: true })
      ).rejects.toThrow(ExtractionError);
    });

    it('should cleanup on error when enabled', async () => {
      // Create invalid tarball
      const packageDir = path.join(tempDir, 'package');
      await fs.ensureDir(packageDir);
      await fs.writeFile(path.join(packageDir, 'README.md'), '# Test');

      await tar.create(
        {
          gzip: true,
          file: tarballPath,
          cwd: tempDir,
        },
        ['package']
      );

      try {
        await PackageExtractor.extractPackage(tarballPath, extractDir, {
          validate: true,
          cleanup: true,
        });
      } catch (error) {
        // Expected to fail
      }

      // Extract directory should not exist (cleaned up)
      const exists = await fs.pathExists(extractDir);
      expect(exists).toBe(false);
    });

    it('should not cleanup on error when disabled', async () => {
      // Create invalid tarball
      const packageDir = path.join(tempDir, 'package');
      await fs.ensureDir(packageDir);
      await fs.writeFile(path.join(packageDir, 'README.md'), '# Test');

      await tar.create(
        {
          gzip: true,
          file: tarballPath,
          cwd: tempDir,
        },
        ['package']
      );

      try {
        await PackageExtractor.extractPackage(tarballPath, extractDir, {
          validate: true,
          cleanup: false,
        });
      } catch (error) {
        // Expected to fail
      }

      // Extract directory should still exist (not cleaned up)
      const exists = await fs.pathExists(extractDir);
      expect(exists).toBe(true);
    });
  });

  describe('Synchronous Extraction', () => {
    it('should extract package synchronously', async () => {
      await createValidTarball();

      const extractedPath = PackageExtractor.extractPackageSync(
        tarballPath,
        extractDir
      );

      expect(extractedPath).toBe(extractDir);

      // Verify files were extracted
      expect(fs.pathExistsSync(path.join(extractDir, 'thonnas-package.json'))).toBe(
        true
      );
    });
  });

  describe('Helper Methods', () => {
    it('should return supported tarball extensions', () => {
      const extensions = PackageExtractor.getSupportedExtensions();

      expect(extensions).toContain('.tgz');
      expect(extensions).toContain('.tar.gz');
      expect(extensions).toContain('.tar');
    });

    it('should identify valid tarballs', () => {
      expect(PackageExtractor.isTarball('package.tgz')).toBe(true);
      expect(PackageExtractor.isTarball('package.tar.gz')).toBe(true);
      expect(PackageExtractor.isTarball('package.tar')).toBe(true);
      expect(PackageExtractor.isTarball('PACKAGE.TGZ')).toBe(true); // Case insensitive
    });

    it('should reject non-tarballs', () => {
      expect(PackageExtractor.isTarball('package.json')).toBe(false);
      expect(PackageExtractor.isTarball('package.zip')).toBe(false);
      expect(PackageExtractor.isTarball('package')).toBe(false);
    });
  });
});


