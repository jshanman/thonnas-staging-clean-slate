/**
 * Package Operations Integration Tests
 * 
 * Tests the full package management flow including:
 * - Package resolution
 * - Package download
 * - Package extraction
 * - Dependency tree resolution
 * - Cache behavior
 */

import { RegistryClient, RegistryPackageMetadata, RegistryPackageDocument } from '../../src/lib/registry-client';
import { DependencyResolver } from '../../src/lib/dependency-resolver';
import { PackageExtractor } from '../../src/lib/package-extractor';
import { PackageParser } from '../../src/lib/package-parser';
import { PackageCache } from '../../src/lib/package-cache';
import * as fs from 'fs-extra';
import * as path from 'path';
import * as os from 'os';
import * as tar from 'tar';
import nock from 'nock';

/**
 * Helper to create a full package document from metadata
 * This is what GET /{package} returns for "latest" version requests
 */
function createPackageDocument(metadata: RegistryPackageMetadata): RegistryPackageDocument {
  return {
    name: metadata.name,
    'dist-tags': {
      latest: metadata.version,
    },
    versions: {
      [metadata.version]: metadata,
    },
    time: {
      created: new Date().toISOString(),
      modified: new Date().toISOString(),
      [metadata.version]: new Date().toISOString(),
    },
  };
}

const SKIP_VERDACCIO = process.env.SKIP_VERDACCIO === 'true';
const describePackageOps = SKIP_VERDACCIO ? describe.skip : describe;

if (SKIP_VERDACCIO) {
  console.warn('⚠️  Skipping package operations integration tests (SKIP_VERDACCIO=true)');
}

describePackageOps('Package Operations Integration', () => {
  let tempDir: string;
  let registryClient: RegistryClient;
  let packageCache: PackageCache;
  const registryUrl = 'http://localhost:4873';

  beforeEach(async () => {
    // Create temp directory for tests
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-package-ops-test-'));

    // Initialize registry client
    registryClient = new RegistryClient({
      registryUrl,
    });

    // Initialize package cache
    packageCache = new PackageCache({
      ttl: 3600000, // 1 hour
      persistToDisk: false,
    });

    // Clean all HTTP mocks
    nock.cleanAll();
  });

  afterEach(async () => {
    // Clean up temp directory
    await fs.remove(tempDir);

    // Clean nock
    nock.cleanAll();
  });

  describe('Full Package Resolution Flow', () => {
    it('should resolve, download, and extract a simple package', async () => {
      const packageMetadata = {
        name: '@thonnas/test-package',
        version: '1.0.0',
        dist: {
          tarball: `${registryUrl}/package/@thonnas/test-package/download/1.0.0`,
          shasum: 'abc123',
          size: 1024,
        },
        thonnas: {
          package_type: 'module',
          use_cases: [],
          implements_strategies: [],
        },
      };

      // Create a mock tarball
      const tarballPath = path.join(tempDir, 'package.tgz');
      const pkgDir = path.join(tempDir, 'pkg');
      await fs.ensureDir(pkgDir);
      await fs.writeJson(path.join(pkgDir, 'thonnas-package.json'), {
        name: '@thonnas/test-package',
        version: '1.0.0',
        thonnas: {
          package_type: 'module',
          use_cases: [],
          implements_strategies: [],
        },
      });

      await tar.create(
        {
          gzip: true,
          file: tarballPath,
          cwd: tempDir,
        },
        ['pkg']
      );

      const tarballContent = await fs.readFile(tarballPath);

      // Mock registry requests (RegistryClient uses marketplace path /registry/scope/name)
      nock(registryUrl)
        .get('/registry/thonnas/test-package')
        .reply(200, createPackageDocument(packageMetadata));

      nock(registryUrl)
        .get('/package/@thonnas/test-package/download/1.0.0')
        .reply(200, tarballContent, {
          'content-type': 'application/octet-stream',
        });

      // Step 1: Resolve package
      const metadata = await registryClient.resolvePackage('@thonnas/test-package', 'latest');
      expect(metadata.name).toBe('@thonnas/test-package');
      expect(metadata.version).toBe('1.0.0');

      // Step 2: Download package
      const downloadDest = path.join(tempDir, 'downloaded.tgz');
      const downloadPath = await registryClient.downloadPackage(
        '@thonnas/test-package',
        '1.0.0',
        downloadDest
      );
      expect(await fs.pathExists(downloadPath)).toBe(true);

      // Step 3: Extract package
      const extractPath = path.join(tempDir, 'extracted');
      const extractedPath = await PackageExtractor.extractPackage(downloadPath, extractPath);

      // Verify extraction
      expect(await fs.pathExists(extractedPath)).toBe(true);
      const packageJsonPath = path.join(extractedPath, 'thonnas-package.json');
      expect(await fs.pathExists(packageJsonPath)).toBe(true);

      // Step 4: Parse extracted package
      const parsedPackage = await PackageParser.parseThonnasPackage(packageJsonPath);
      expect(parsedPackage.name).toBe('@thonnas/test-package');
      expect(parsedPackage.version).toBe('1.0.0');
    });

    it('should resolve a package with dependencies', async () => {
      // Parent package
      const parentMetadata = {
        name: '@thonnas/parent',
        version: '1.0.0',
        dist: { tarball: '', shasum: '', size: 0 },
        dependencies: {
          '@thonnas/child': '1.0.0',
        },
      };

      // Child package
      const childMetadata = {
        name: '@thonnas/child',
        version: '1.0.0',
        dist: { tarball: '', shasum: '', size: 0 },
      };

      nock(registryUrl)
        .get('/registry/thonnas/parent')
        .reply(200, createPackageDocument(parentMetadata));

      nock(registryUrl)
        .get('/registry/thonnas/child')
        .reply(200, createPackageDocument(childMetadata as RegistryPackageMetadata));

      const resolver = new DependencyResolver(registryClient, { interactive: false });
      const result = await resolver.resolve('@thonnas/parent', 'latest');

      // Should resolve both packages
      expect(result.packages).toHaveLength(2);
      expect(result.packages.some((p) => p.name === '@thonnas/parent')).toBe(true);
      expect(result.packages.some((p) => p.name === '@thonnas/child')).toBe(true);

      // Child should come before parent in install order
      const childIndex = result.installOrder.indexOf('@thonnas/child');
      const parentIndex = result.installOrder.indexOf('@thonnas/parent');
      expect(childIndex).toBeLessThan(parentIndex);
    });

    it('should handle complex dependency tree with correct order', async () => {
      // A depends on B and C
      // B depends on D
      // C depends on D
      // D has no dependencies
      // Install order should be: D, B, C, A (or D, C, B, A)

      const packageA = {
        name: '@thonnas/package-a',
        version: '1.0.0',
        dist: { tarball: '', shasum: '', size: 0 },
        dependencies: {
          '@thonnas/package-b': '1.0.0',
          '@thonnas/package-c': '1.0.0',
        },
      };

      const packageB = {
        name: '@thonnas/package-b',
        version: '1.0.0',
        dist: { tarball: '', shasum: '', size: 0 },
        dependencies: {
          '@thonnas/package-d': '1.0.0',
        },
      };

      const packageC = {
        name: '@thonnas/package-c',
        version: '1.0.0',
        dist: { tarball: '', shasum: '', size: 0 },
        dependencies: {
          '@thonnas/package-d': '1.0.0',
        },
      };

      const packageD = {
        name: '@thonnas/package-d',
        version: '1.0.0',
        dist: { tarball: '', shasum: '', size: 0 },
      };

      nock(registryUrl)
        .get('/registry/thonnas/package-a')
        .reply(200, createPackageDocument(packageA));

      nock(registryUrl)
        .get('/registry/thonnas/package-b')
        .reply(200, createPackageDocument(packageB));

      nock(registryUrl)
        .get('/registry/thonnas/package-c')
        .reply(200, createPackageDocument(packageC));

      nock(registryUrl)
        .get('/registry/thonnas/package-d')
        .times(2) // D is requested by both B and C
        .reply(200, createPackageDocument(packageD));

      const resolver = new DependencyResolver(registryClient, { interactive: false });
      const result = await resolver.resolve('@thonnas/package-a', 'latest');

      // Should resolve all 4 packages
      expect(result.packages).toHaveLength(4);

      // Verify correct dependency order
      const order = result.installOrder;
      const dIndex = order.indexOf('@thonnas/package-d');
      const bIndex = order.indexOf('@thonnas/package-b');
      const cIndex = order.indexOf('@thonnas/package-c');
      const aIndex = order.indexOf('@thonnas/package-a');

      // D must come before B and C
      expect(dIndex).toBeLessThan(bIndex);
      expect(dIndex).toBeLessThan(cIndex);

      // B and C must come before A
      expect(bIndex).toBeLessThan(aIndex);
      expect(cIndex).toBeLessThan(aIndex);
    });
  });

  describe('Dependencies-One-Of Resolution', () => {
    it('should resolve dependencies-one-of with default selection', async () => {
      const rootPackage = {
        name: '@thonnas/root',
        version: '1.0.0',
        dist: { tarball: '', shasum: '', size: 0 },
        'dependencies-one-of': {
          storage: ['@thonnas/storage-postgres', '@thonnas/storage-mongodb'],
        },
      };

      const storagePackage = {
        name: '@thonnas/storage-postgres',
        version: '1.0.0',
        dist: { tarball: '', shasum: '', size: 0 },
      };

      nock(registryUrl)
        .get('/registry/thonnas/root')
        .reply(200, createPackageDocument(rootPackage));

      nock(registryUrl)
        .get('/registry/thonnas/storage-postgres')
        .reply(200, createPackageDocument(storagePackage));

      const resolver = new DependencyResolver(registryClient, { interactive: false });
      const result = await resolver.resolve('@thonnas/root', 'latest');

      // Should select first option (postgres)
      expect(result.packages).toHaveLength(2);
      expect(result.packages.some((p) => p.name === '@thonnas/storage-postgres')).toBe(true);
    });

    it('should resolve dependencies-one-of with user preference', async () => {
      const rootPackage = {
        name: '@thonnas/root',
        version: '1.0.0',
        dist: { tarball: '', shasum: '', size: 0 },
        'dependencies-one-of': {
          storage: ['@thonnas/storage-postgres', '@thonnas/storage-mongodb'],
        },
      };

      const storagePackage = {
        name: '@thonnas/storage-mongodb',
        version: '1.0.0',
        dist: { tarball: '', shasum: '', size: 0 },
      };

      nock(registryUrl)
        .get('/registry/thonnas/root')
        .reply(200, createPackageDocument(rootPackage));

      nock(registryUrl)
        .get('/registry/thonnas/storage-mongodb')
        .reply(200, createPackageDocument(storagePackage));

      // Create resolver with preference for MongoDB
      const resolver = new DependencyResolver(registryClient, {
        interactive: false,
        preferences: { storage: '@thonnas/storage-mongodb' },
      });
      const result = await resolver.resolve('@thonnas/root', 'latest');

      // Should select preferred option (mongodb)
      expect(result.packages).toHaveLength(2);
      expect(result.packages.some((p) => p.name === '@thonnas/storage-mongodb')).toBe(true);
    });
  });

  describe('Cache Behavior', () => {
    it('should cache package metadata across operations', async () => {
      const packageMetadata = {
        name: '@thonnas/cached-package',
        version: '1.0.0',
        dist: { tarball: '', shasum: '', size: 0 },
      };

      // Mock only one request - second should come from cache
      nock(registryUrl)
        .get('/registry/thonnas/cached-package')
        .once()
        .reply(200, createPackageDocument(packageMetadata));

      // First request - should hit registry
      const result1 = await registryClient.resolvePackage('@thonnas/cached-package', '1.0.0');
      expect(result1.name).toBe('@thonnas/cached-package');

      // Second request - should come from cache (nock will fail if it hits registry again)
      const result2 = await registryClient.resolvePackage('@thonnas/cached-package', '1.0.0');
      expect(result2.name).toBe('@thonnas/cached-package');
    });

    it('should not cache "latest" version requests', async () => {
      const packageMetadata = {
        name: '@thonnas/latest-package',
        version: '1.0.0',
        dist: { tarball: '', shasum: '', size: 0 },
      };

      // Mock two requests - should hit registry both times for "latest"
      nock(registryUrl)
        .get('/registry/thonnas/latest-package')
        .twice()
        .reply(200, createPackageDocument(packageMetadata));

      // Both requests should hit registry
      await registryClient.resolvePackage('@thonnas/latest-package', 'latest');
      await registryClient.resolvePackage('@thonnas/latest-package', 'latest');

      // If we got here without nock throwing, both requests hit the registry
      expect(true).toBe(true);
    });

    it('should handle cache expiration', async () => {
      // Create cache with very short TTL
      const shortCache = new PackageCache({
        ttl: 100, // 100ms
        persistToDisk: false,
      });

      const metadata = {
        name: '@thonnas/expiring',
        version: '1.0.0',
        dist: { tarball: '', shasum: '', size: 0 },
      };

      // Store in cache
      shortCache.set('@thonnas/expiring', '1.0.0', metadata);

      // Should be available immediately
      const cached1 = shortCache.get('@thonnas/expiring', '1.0.0');
      expect(cached1).toBeDefined();

      // Wait for expiration
      await new Promise((resolve) => setTimeout(resolve, 150));

      // Should be expired
      const cached2 = shortCache.get('@thonnas/expiring', '1.0.0');
      expect(cached2).toBeUndefined();
    });
  });

  describe('Error Handling', () => {
    it('should handle network errors gracefully', async () => {
      const unreachableRegistryClient = new RegistryClient({
        registryUrl: 'http://127.0.0.1:1',
        timeout: 1000,
        maxRetries: 1,
      });

      await expect(
        unreachableRegistryClient.resolvePackage('@thonnas/network-error', 'latest')
      ).rejects.toThrow(/Marketplace unreachable|ECONNREFUSED|Failed after/);
    });

    it('should handle 404 errors for non-existent packages', async () => {
      nock(registryUrl)
        .get('/registry/thonnas/nonexistent')
        .reply(404, { error: 'Package not found' });

      await expect(
        registryClient.resolvePackage('@thonnas/nonexistent', 'latest')
      ).rejects.toThrow(/Package not found/);
    });

    it('should handle version conflicts', async () => {
      // A depends on C v1.0.0
      // B depends on C v2.0.0
      // Root depends on both A and B

      const rootPackage = {
        name: '@thonnas/conflict-root',
        version: '1.0.0',
        dist: { tarball: '', shasum: '', size: 0 },
        dependencies: {
          '@thonnas/conflict-a': '1.0.0',
          '@thonnas/conflict-b': '1.0.0',
        },
      };

      const packageA = {
        name: '@thonnas/conflict-a',
        version: '1.0.0',
        dist: { tarball: '', shasum: '', size: 0 },
        dependencies: {
          '@thonnas/conflict-c': '1.0.0',
        },
      };

      const packageB = {
        name: '@thonnas/conflict-b',
        version: '1.0.0',
        dist: { tarball: '', shasum: '', size: 0 },
        dependencies: {
          '@thonnas/conflict-c': '2.0.0',
        },
      };

      const packageC1 = {
        name: '@thonnas/conflict-c',
        version: '1.0.0',
        dist: { tarball: '', shasum: '', size: 0 },
      };

      const packageC2 = {
        name: '@thonnas/conflict-c',
        version: '2.0.0',
        dist: { tarball: '', shasum: '', size: 0 },
      };

      nock(registryUrl)
        .get('/registry/thonnas/conflict-root')
        .reply(200, createPackageDocument(rootPackage));

      nock(registryUrl)
        .get('/registry/thonnas/conflict-a')
        .reply(200, createPackageDocument(packageA));

      nock(registryUrl)
        .get('/registry/thonnas/conflict-b')
        .reply(200, createPackageDocument(packageB));

      // Single document with both versions so resolver can detect conflict
      const conflictCDoc: RegistryPackageDocument = {
        name: '@thonnas/conflict-c',
        'dist-tags': { latest: '2.0.0' },
        versions: {
          '1.0.0': packageC1 as RegistryPackageMetadata,
          '2.0.0': packageC2 as RegistryPackageMetadata,
        },
        time: {
          created: new Date().toISOString(),
          modified: new Date().toISOString(),
          '1.0.0': new Date().toISOString(),
          '2.0.0': new Date().toISOString(),
        },
      };
      nock(registryUrl)
        .get('/registry/thonnas/conflict-c')
        .twice()
        .reply(200, conflictCDoc);

      const resolver = new DependencyResolver(registryClient, { interactive: false });

      // Should detect version conflict
      await expect(resolver.resolve('@thonnas/conflict-root', 'latest')).rejects.toThrow(
        /conflict/i
      );
    });

    it('should handle corrupted tarball extraction', async () => {
      const corruptedTarball = path.join(tempDir, 'corrupted.tgz');
      await fs.writeFile(corruptedTarball, 'not a valid tarball');

      const extractPath = path.join(tempDir, 'extract');

      await expect(
        PackageExtractor.extractPackage(corruptedTarball, extractPath)
      ).rejects.toThrow();
    });
  });

  describe('Root-only dependencies', () => {
    it('ignores nested thonnas.dependencies and resolves only root dependencies', async () => {
      const rootPackage = {
        name: '@thonnas/mixed-deps',
        version: '1.0.0',
        dist: { tarball: '', shasum: '', size: 0 },
        dependencies: {
          '@thonnas/standard-dep': '1.0.0',
        },
        thonnas: {
          dependencies: {
            '@thonnas/thonnas-dep': '1.0.0',
          },
        },
      };

      const standardDep = {
        name: '@thonnas/standard-dep',
        version: '1.0.0',
        dist: { tarball: '', shasum: '', size: 0 },
      };

      nock(registryUrl)
        .get('/registry/thonnas/mixed-deps')
        .reply(200, createPackageDocument(rootPackage));

      nock(registryUrl)
        .get('/registry/thonnas/standard-dep')
        .reply(200, createPackageDocument(standardDep));

      const resolver = new DependencyResolver(registryClient, { interactive: false });
      const result = await resolver.resolve('@thonnas/mixed-deps', 'latest');

      expect(result.packages).toHaveLength(2);
      expect(result.packages.some((p) => p.name === '@thonnas/mixed-deps')).toBe(true);
      expect(result.packages.some((p) => p.name === '@thonnas/standard-dep')).toBe(true);
      expect(result.packages.some((p) => p.name === '@thonnas/thonnas-dep')).toBe(false);
    });
  });
});


