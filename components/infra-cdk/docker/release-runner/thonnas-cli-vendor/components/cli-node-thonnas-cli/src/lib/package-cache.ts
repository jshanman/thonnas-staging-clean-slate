/**
 * Package Cache - In-memory cache for package metadata with optional disk persistence
 */

import * as fs from 'fs-extra';
import * as path from 'path';
import { Logger } from './logger';

/**
 * Package metadata that can be cached
 */
export interface CachedPackageMetadata {
  name: string;
  version: string;
  description?: string;
  dist?: {
    tarball: string;
    shasum: string;
    size: number;
  };
  dependencies?: Record<string, string>;
  thonnas?: any;
  [key: string]: any; // Allow additional fields
}

/**
 * Cache entry with expiration
 */
interface CacheEntry {
  data: CachedPackageMetadata;
  timestamp: number;
  ttl: number; // Time-to-live in milliseconds
}

/**
 * Package Cache - Manages in-memory cache with optional disk persistence
 */
export class PackageCache {
  private cache: Map<string, CacheEntry> = new Map();
  private defaultTTL: number;
  private cacheDir?: string;
  private persistToDisk: boolean;

  /**
   * Create a new package cache
   * @param options Cache configuration options
   */
  constructor(options: {
    ttl?: number; // TTL in milliseconds (default: 1 hour)
    cacheDir?: string; // Directory for disk persistence
    persistToDisk?: boolean; // Whether to persist cache to disk
  } = {}) {
    this.defaultTTL = options.ttl || 60 * 60 * 1000; // 1 hour default
    this.cacheDir = options.cacheDir;
    this.persistToDisk = options.persistToDisk || false;

    if (this.persistToDisk && !this.cacheDir) {
      Logger.warn('Disk persistence enabled but no cache directory specified');
      this.persistToDisk = false;
    }

    Logger.debug(`Package cache initialized (TTL: ${this.defaultTTL}ms)`);
  }

  /**
   * Get a cache key for a package
   * @param name Package name
   * @param version Package version
   * @returns Cache key
   */
  private getCacheKey(name: string, version: string): string {
    return `${name}@${version}`;
  }

  /**
   * Check if a cache entry is still valid
   * @param entry Cache entry to check
   * @returns true if entry is still valid
   */
  private isEntryValid(entry: CacheEntry): boolean {
    const now = Date.now();
    return now - entry.timestamp < entry.ttl;
  }

  /**
   * Get package metadata from cache
   * @param name Package name
   * @param version Package version
   * @returns Cached metadata or undefined if not found/expired
   */
  get(name: string, version: string): CachedPackageMetadata | undefined {
    const key = this.getCacheKey(name, version);
    const entry = this.cache.get(key);

    if (!entry) {
      Logger.debug(`Cache miss: ${key}`);
      return undefined;
    }

    if (!this.isEntryValid(entry)) {
      Logger.debug(`Cache expired: ${key}`);
      this.cache.delete(key);
      return undefined;
    }

    Logger.debug(`Cache hit: ${key}`);
    return entry.data;
  }

  /**
   * Set package metadata in cache
   * @param name Package name
   * @param version Package version
   * @param metadata Package metadata to cache
   * @param ttl Optional custom TTL (in milliseconds)
   */
  async set(
    name: string,
    version: string,
    metadata: CachedPackageMetadata,
    ttl?: number
  ): Promise<void> {
    const key = this.getCacheKey(name, version);
    const entry: CacheEntry = {
      data: metadata,
      timestamp: Date.now(),
      ttl: ttl || this.defaultTTL,
    };

    this.cache.set(key, entry);
    Logger.debug(`Cached: ${key} (TTL: ${entry.ttl}ms)`);

    // Persist to disk if enabled
    if (this.persistToDisk && this.cacheDir) {
      await this.persistEntry(name, version, entry);
    }
  }

  /**
   * Set package metadata in cache (synchronous)
   * @param name Package name
   * @param version Package version
   * @param metadata Package metadata to cache
   * @param ttl Optional custom TTL (in milliseconds)
   */
  setSync(
    name: string,
    version: string,
    metadata: CachedPackageMetadata,
    ttl?: number
  ): void {
    const key = this.getCacheKey(name, version);
    const entry: CacheEntry = {
      data: metadata,
      timestamp: Date.now(),
      ttl: ttl || this.defaultTTL,
    };

    this.cache.set(key, entry);
    Logger.debug(`Cached: ${key} (TTL: ${entry.ttl}ms)`);

    // Persist to disk if enabled
    if (this.persistToDisk && this.cacheDir) {
      this.persistEntrySync(name, version, entry);
    }
  }

  /**
   * Remove a package from cache
   * @param name Package name
   * @param version Package version
   */
  delete(name: string, version: string): void {
    const key = this.getCacheKey(name, version);
    this.cache.delete(key);
    Logger.debug(`Cache deleted: ${key}`);

    // Remove from disk if persistence enabled
    if (this.persistToDisk && this.cacheDir) {
      this.deletePersistedEntry(name, version);
    }
  }

  /**
   * Clear all cache entries
   */
  clear(): void {
    const size = this.cache.size;
    this.cache.clear();
    Logger.debug(`Cache cleared (${size} entries removed)`);

    // Clear disk cache if persistence enabled
    if (this.persistToDisk && this.cacheDir) {
      this.clearPersistedCache();
    }
  }

  /**
   * Get the number of entries in cache
   * @returns Number of cached entries
   */
  size(): number {
    return this.cache.size;
  }

  /**
   * Clean up expired entries from cache
   * @returns Number of entries removed
   */
  cleanExpired(): number {
    let removed = 0;
    for (const [key, entry] of this.cache.entries()) {
      if (!this.isEntryValid(entry)) {
        this.cache.delete(key);
        removed++;
      }
    }

    if (removed > 0) {
      Logger.debug(`Cache cleanup: removed ${removed} expired entries`);
    }

    return removed;
  }

  /**
   * Persist cache entry to disk
   * @param name Package name
   * @param version Package version
   * @param entry Cache entry to persist
   */
  private async persistEntry(
    name: string,
    version: string,
    entry: CacheEntry
  ): Promise<void> {
    if (!this.cacheDir) return;

    try {
      const filePath = this.getPersistedEntryPath(name, version);
      await fs.ensureDir(path.dirname(filePath));
      await fs.writeJSON(filePath, entry, { spaces: 2 });
      Logger.debug(`Persisted cache entry: ${this.getCacheKey(name, version)}`);
    } catch (error) {
      Logger.warn(`Failed to persist cache entry: ${(error as Error).message}`);
    }
  }

  /**
   * Persist cache entry to disk (synchronous)
   * @param name Package name
   * @param version Package version
   * @param entry Cache entry to persist
   */
  private persistEntrySync(
    name: string,
    version: string,
    entry: CacheEntry
  ): void {
    if (!this.cacheDir) return;

    try {
      const filePath = this.getPersistedEntryPath(name, version);
      fs.ensureDirSync(path.dirname(filePath));
      fs.writeJSONSync(filePath, entry, { spaces: 2 });
      Logger.debug(`Persisted cache entry: ${this.getCacheKey(name, version)}`);
    } catch (error) {
      Logger.warn(`Failed to persist cache entry: ${(error as Error).message}`);
    }
  }

  /**
   * Delete persisted cache entry from disk
   * @param name Package name
   * @param version Package version
   */
  private deletePersistedEntry(name: string, version: string): void {
    if (!this.cacheDir) return;

    try {
      const filePath = this.getPersistedEntryPath(name, version);
      if (fs.existsSync(filePath)) {
        fs.removeSync(filePath);
        Logger.debug(`Deleted persisted cache entry: ${this.getCacheKey(name, version)}`);
      }
    } catch (error) {
      Logger.warn(`Failed to delete persisted cache entry: ${(error as Error).message}`);
    }
  }

  /**
   * Clear all persisted cache entries from disk
   */
  private clearPersistedCache(): void {
    if (!this.cacheDir) return;

    try {
      if (fs.existsSync(this.cacheDir)) {
        fs.removeSync(this.cacheDir);
        Logger.debug('Cleared persisted cache directory');
      }
    } catch (error) {
      Logger.warn(`Failed to clear persisted cache: ${(error as Error).message}`);
    }
  }

  /**
   * Get file path for persisted cache entry
   * @param name Package name
   * @param version Package version
   * @returns File path
   */
  private getPersistedEntryPath(name: string, version: string): string {
    // Sanitize name for use in file path (replace @ and / with -)
    const safeName = name.replace(/@/g, '').replace(/\//g, '-');
    return path.join(this.cacheDir!, safeName, `${version}.json`);
  }

  /**
   * Load cache from disk (if persistence enabled)
   * @returns Number of entries loaded
   */
  async loadFromDisk(): Promise<number> {
    if (!this.persistToDisk || !this.cacheDir) return 0;

    try {
      if (!(await fs.pathExists(this.cacheDir))) {
        return 0;
      }

      let loaded = 0;
      const packages = await fs.readdir(this.cacheDir);

      for (const packageDir of packages) {
        const packagePath = path.join(this.cacheDir, packageDir);
        const stat = await fs.stat(packagePath);

        if (stat.isDirectory()) {
          const versionFiles = await fs.readdir(packagePath);
          for (const versionFile of versionFiles) {
            if (versionFile.endsWith('.json')) {
              const filePath = path.join(packagePath, versionFile);
              try {
                const entry: CacheEntry = await fs.readJSON(filePath);

                // Only load if still valid
                if (this.isEntryValid(entry)) {
                  const key = this.getCacheKey(entry.data.name, entry.data.version);
                  this.cache.set(key, entry);
                  loaded++;
                }
              } catch (error) {
                Logger.warn(`Failed to load cache entry from ${filePath}`);
              }
            }
          }
        }
      }

      Logger.debug(`Loaded ${loaded} entries from disk cache`);
      return loaded;
    } catch (error) {
      Logger.warn(`Failed to load cache from disk: ${(error as Error).message}`);
      return 0;
    }
  }
}


