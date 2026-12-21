/**
 * Package Cache Tests
 */

import { PackageCache, CachedPackageMetadata } from '../package-cache';
import * as fs from 'fs-extra';
import * as path from 'path';
import * as os from 'os';

describe('PackageCache', () => {
  let cache: PackageCache;
  let tempDir: string;

  beforeEach(() => {
    cache = new PackageCache({ ttl: 1000 }); // 1 second TTL for testing
    tempDir = path.join(os.tmpdir(), `thonnas-cache-test-${Date.now()}`);
  });

  afterEach(async () => {
    cache.clear();
    if (await fs.pathExists(tempDir)) {
      await fs.remove(tempDir);
    }
  });

  describe('Basic Operations', () => {
    it('should store and retrieve package metadata', () => {
      const metadata: CachedPackageMetadata = {
        name: '@thonnas/test-package',
        version: '1.0.0',
        dist: {
          tarball: 'https://example.com/test-package/1.0.0.tgz',
          shasum: 'abc123',
          size: 1024,
        },
      };

      cache.setSync('@thonnas/test-package', '1.0.0', metadata);
      const retrieved = cache.get('@thonnas/test-package', '1.0.0');

      expect(retrieved).toEqual(metadata);
    });

    it('should return undefined for non-existent entries', () => {
      const result = cache.get('@thonnas/nonexistent', '1.0.0');
      expect(result).toBeUndefined();
    });

    it('should return undefined after cache is cleared', () => {
      const metadata: CachedPackageMetadata = {
        name: '@thonnas/test-package',
        version: '1.0.0',
        dist: {
          tarball: 'https://example.com/test-package/1.0.0.tgz',
          shasum: 'abc123',
          size: 1024,
        },
      };

      cache.setSync('@thonnas/test-package', '1.0.0', metadata);
      cache.clear();

      const result = cache.get('@thonnas/test-package', '1.0.0');
      expect(result).toBeUndefined();
    });
  });

  describe('Cache Expiration', () => {
    it('should expire entries after TTL', async () => {
      const metadata: CachedPackageMetadata = {
        name: '@thonnas/test-package',
        version: '1.0.0',
        dist: {
          tarball: 'https://example.com/test-package/1.0.0.tgz',
          shasum: 'abc123',
          size: 1024,
        },
      };

      cache.setSync('@thonnas/test-package', '1.0.0', metadata);

      // Wait for TTL to expire
      await new Promise((resolve) => setTimeout(resolve, 1100));

      const result = cache.get('@thonnas/test-package', '1.0.0');
      expect(result).toBeUndefined();
    });

    it('should not expire entries before TTL', async () => {
      const metadata: CachedPackageMetadata = {
        name: '@thonnas/test-package',
        version: '1.0.0',
        dist: {
          tarball: 'https://example.com/test-package/1.0.0.tgz',
          shasum: 'abc123',
          size: 1024,
        },
      };

      cache.setSync('@thonnas/test-package', '1.0.0', metadata);

      // Wait for less than TTL
      await new Promise((resolve) => setTimeout(resolve, 500));

      const result = cache.get('@thonnas/test-package', '1.0.0');
      expect(result).toEqual(metadata);
    });

    it('should support custom TTL per entry', async () => {
      const metadata: CachedPackageMetadata = {
        name: '@thonnas/test-package',
        version: '1.0.0',
        dist: {
          tarball: 'https://example.com/test-package/1.0.0.tgz',
          shasum: 'abc123',
          size: 1024,
        },
      };

      // Set with 2 second TTL
      cache.setSync('@thonnas/test-package', '1.0.0', metadata, 2000);

      // Wait for default TTL (1 second) to expire
      await new Promise((resolve) => setTimeout(resolve, 1100));

      // Should still be valid
      const result = cache.get('@thonnas/test-package', '1.0.0');
      expect(result).toEqual(metadata);
    });
  });

  describe('Cache Cleanup', () => {
    it('should remove expired entries during cleanup', async () => {
      const metadata1: CachedPackageMetadata = {
        name: '@thonnas/package-1',
        version: '1.0.0',
        dist: { tarball: 'https://example.com/1.tgz', shasum: 'abc', size: 1024 },
      };

      const metadata2: CachedPackageMetadata = {
        name: '@thonnas/package-2',
        version: '1.0.0',
        dist: { tarball: 'https://example.com/2.tgz', shasum: 'def', size: 1024 },
      };

      cache.setSync('@thonnas/package-1', '1.0.0', metadata1);
      
      // Wait for first entry to expire
      await new Promise((resolve) => setTimeout(resolve, 1100));
      
      cache.setSync('@thonnas/package-2', '1.0.0', metadata2);

      const removed = cache.cleanExpired();

      expect(removed).toBe(1);
      expect(cache.size()).toBe(1);
      expect(cache.get('@thonnas/package-1', '1.0.0')).toBeUndefined();
      expect(cache.get('@thonnas/package-2', '1.0.0')).toEqual(metadata2);
    });

    it('should not remove valid entries during cleanup', () => {
      const metadata: CachedPackageMetadata = {
        name: '@thonnas/test-package',
        version: '1.0.0',
        dist: { tarball: 'https://example.com/1.tgz', shasum: 'abc', size: 1024 },
      };

      cache.setSync('@thonnas/test-package', '1.0.0', metadata);

      const removed = cache.cleanExpired();

      expect(removed).toBe(0);
      expect(cache.size()).toBe(1);
    });
  });

  describe('Cache Size', () => {
    it('should return correct cache size', () => {
      expect(cache.size()).toBe(0);

      const metadata: CachedPackageMetadata = {
        name: '@thonnas/test-package',
        version: '1.0.0',
        dist: { tarball: 'https://example.com/1.tgz', shasum: 'abc', size: 1024 },
      };

      cache.setSync('@thonnas/package-1', '1.0.0', metadata);
      expect(cache.size()).toBe(1);

      cache.setSync('@thonnas/package-2', '1.0.0', metadata);
      expect(cache.size()).toBe(2);
    });
  });

  describe('Delete Operation', () => {
    it('should delete specific cache entries', () => {
      const metadata: CachedPackageMetadata = {
        name: '@thonnas/test-package',
        version: '1.0.0',
        dist: { tarball: 'https://example.com/1.tgz', shasum: 'abc', size: 1024 },
      };

      cache.setSync('@thonnas/test-package', '1.0.0', metadata);
      expect(cache.size()).toBe(1);

      cache.delete('@thonnas/test-package', '1.0.0');
      expect(cache.size()).toBe(0);
      expect(cache.get('@thonnas/test-package', '1.0.0')).toBeUndefined();
    });
  });

  describe('Disk Persistence', () => {
    it('should persist to disk when enabled', async () => {
      const persistentCache = new PackageCache({
        ttl: 60000,
        cacheDir: tempDir,
        persistToDisk: true,
      });

      const metadata: CachedPackageMetadata = {
        name: '@thonnas/test-package',
        version: '1.0.0',
        dist: { tarball: 'https://example.com/1.tgz', shasum: 'abc', size: 1024 },
      };

      await persistentCache.set('@thonnas/test-package', '1.0.0', metadata);

      // Check that file was created
      // Name sanitization: @thonnas/test-package → thonnas-test-package
      const expectedPath = path.join(tempDir, 'thonnas-test-package', '1.0.0.json');
      const exists = await fs.pathExists(expectedPath);

      expect(exists).toBe(true);

      persistentCache.clear();
    });

    it('should load cache from disk', async () => {
      const metadata: CachedPackageMetadata = {
        name: '@thonnas/test-package',
        version: '1.0.0',
        dist: { tarball: 'https://example.com/1.tgz', shasum: 'abc', size: 1024 },
      };

      // Create first cache and persist
      const cache1 = new PackageCache({
        ttl: 60000,
        cacheDir: tempDir,
        persistToDisk: true,
      });

      await cache1.set('@thonnas/test-package', '1.0.0', metadata);

      // Create new cache and load from disk
      const cache2 = new PackageCache({
        ttl: 60000,
        cacheDir: tempDir,
        persistToDisk: true,
      });

      const loaded = await cache2.loadFromDisk();

      expect(loaded).toBe(1);
      const retrieved = cache2.get('@thonnas/test-package', '1.0.0');
      expect(retrieved).toEqual(metadata);

      cache1.clear();
      cache2.clear();
    });

    it('should not load expired entries from disk', async () => {
      const metadata: CachedPackageMetadata = {
        name: '@thonnas/test-package',
        version: '1.0.0',
        dist: { tarball: 'https://example.com/1.tgz', shasum: 'abc', size: 1024 },
      };

      // Create cache with short TTL
      const cache1 = new PackageCache({
        ttl: 100, // 100ms TTL
        cacheDir: tempDir,
        persistToDisk: true,
      });

      await cache1.set('@thonnas/test-package', '1.0.0', metadata);

      // Wait for TTL to expire
      await new Promise((resolve) => setTimeout(resolve, 200));

      // Create new cache and try to load
      const cache2 = new PackageCache({
        ttl: 100,
        cacheDir: tempDir,
        persistToDisk: true,
      });

      const loaded = await cache2.loadFromDisk();

      expect(loaded).toBe(0);
      expect(cache2.get('@thonnas/test-package', '1.0.0')).toBeUndefined();

      cache1.clear();
      cache2.clear();
    });
  });
});


