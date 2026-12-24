/**
 * Discover cache — read/write discovery results under .thonnas/cache/ for thonnas discover.
 * Cache key: filename + project root. Validity: same project root.
 * @intent Cache discover results under .thonnas/cache/; clear on install (AC-3.1, AC-3.4).
 */

import * as crypto from 'crypto';
import * as fs from 'fs-extra';
import * as path from 'path';
import type { DiscoveredFileEntry } from './discovery';

const CACHE_SUBDIR = 'discover';

/** Manifest stored in cache file: projectRoot + entries for validity check. */
export interface DiscoverCacheManifest {
  projectRoot: string;
  filename: string;
  cacheVariant?: string;
  entries: DiscoveredFileEntry[];
  timestamp: string;
}

/**
 * Derive a stable cache key from project root and filename (cross-platform).
 * Uses sanitized filename and short hash of project root.
 */
export function getDiscoverCacheKey(projectRoot: string, filename: string, cacheVariant?: string): string {
  const sanitized = filename.replace(/[/\\]/g, '-');
  const keyInput = cacheVariant ? `${projectRoot}:${cacheVariant}` : projectRoot;
  const hash = crypto.createHash('sha256').update(keyInput).digest('hex').slice(0, 16);
  return `${sanitized}-${hash}`;
}

/**
 * Resolve the cache directory for discover manifests: .thonnas/cache/discover/
 */
export function getDiscoverCacheDir(projectRoot: string): string {
  return path.join(projectRoot, '.thonnas', 'cache', CACHE_SUBDIR);
}

/**
 * Read cached discovery results if present and valid (same project root).
 * Returns null if cache miss or invalid.
 */
export async function readDiscoverCache(
  projectRoot: string,
  filename: string,
  cacheVariant?: string,
): Promise<DiscoveredFileEntry[] | null> {
  const cacheDir = getDiscoverCacheDir(projectRoot);
  const key = getDiscoverCacheKey(projectRoot, filename, cacheVariant);
  const filePath = path.join(cacheDir, `${key}.json`);

  if (!(await fs.pathExists(filePath))) {
    return null;
  }

  try {
    const raw = await fs.readFile(filePath, 'utf-8');
    const manifest = JSON.parse(raw) as DiscoverCacheManifest;
    if (
      manifest.projectRoot !== projectRoot ||
      manifest.filename !== filename ||
      manifest.cacheVariant !== cacheVariant
    ) {
      return null;
    }
    return manifest.entries ?? null;
  } catch {
    return null;
  }
}

/**
 * Write discovery results to cache. Ensures .thonnas/cache/discover/ exists.
 */
export async function writeDiscoverCache(
  projectRoot: string,
  filename: string,
  entries: DiscoveredFileEntry[],
  cacheVariant?: string,
): Promise<void> {
  const cacheDir = getDiscoverCacheDir(projectRoot);
  await fs.ensureDir(cacheDir);

  const key = getDiscoverCacheKey(projectRoot, filename, cacheVariant);
  const filePath = path.join(cacheDir, `${key}.json`);
  const manifest: DiscoverCacheManifest = {
    projectRoot,
    filename,
    cacheVariant,
    entries,
    timestamp: new Date().toISOString(),
  };
  await fs.writeJson(filePath, manifest, { spaces: 2 });
}

/**
 * Clear discover cache (all cached discovery manifests under .thonnas/cache/discover/).
 * Called after thonnas install, component install, module install (AC-3.4).
 */
export async function clearDiscoverCache(projectRoot: string): Promise<void> {
  const cacheDir = getDiscoverCacheDir(projectRoot);
  if (await fs.pathExists(cacheDir)) {
    await fs.remove(cacheDir);
  }
}

