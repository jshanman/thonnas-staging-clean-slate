/**
 * Unit tests for discover cache (read/write/validity/clear). AC-3.1.
 */

import * as fs from 'fs-extra';
import * as path from 'path';
import { tmpdir } from 'os';
import {
  readDiscoverCache,
  writeDiscoverCache,
  clearDiscoverCache,
  getDiscoverCacheKey,
  getDiscoverCacheDir,
} from '../discover-cache';
import type { DiscoveredFileEntry } from '../discovery';

describe('discover-cache', () => {
  let projectRoot: string;
  const filename = 'thonnas-ai.json';

  beforeEach(async () => {
    projectRoot = path.join(tmpdir(), `discover-cache-test-${Date.now()}`);
    await fs.ensureDir(projectRoot);
  });

  afterEach(async () => {
    if (projectRoot && (await fs.pathExists(projectRoot))) {
      await fs.remove(projectRoot).catch(() => {});
    }
  });

  describe('getDiscoverCacheKey', () => {
    it('derives stable key from project root and filename', () => {
      const key1 = getDiscoverCacheKey(projectRoot, filename);
      const key2 = getDiscoverCacheKey(projectRoot, filename);
      expect(key1).toBe(key2);
      expect(key1).toContain('thonnas-ai');
      expect(key1).toMatch(/^[a-zA-Z0-9.-]+$/);
    });

    it('produces different key for different project root', () => {
      const key1 = getDiscoverCacheKey(projectRoot, filename);
      const key2 = getDiscoverCacheKey(path.join(projectRoot, 'other'), filename);
      expect(key1).not.toBe(key2);
    });

    it('produces different key for different filename', () => {
      const key1 = getDiscoverCacheKey(projectRoot, 'thonnas-ai.json');
      const key2 = getDiscoverCacheKey(projectRoot, 'other.json');
      expect(key1).not.toBe(key2);
    });
  });

  describe('writeDiscoverCache and readDiscoverCache', () => {
    it('write then read returns same entries', async () => {
      const entries: DiscoveredFileEntry[] = [
        { path: path.join(projectRoot, 'components', 'api', 'thonnas-ai.json'), component: '@thonnas/api' },
      ];
      await writeDiscoverCache(projectRoot, filename, entries);
      const read = await readDiscoverCache(projectRoot, filename);
      expect(read).not.toBeNull();
      expect(read).toHaveLength(1);
      expect(read![0].path).toBe(entries[0].path);
      expect(read![0].component).toBe(entries[0].component);
    });

    it('returns null when cache file does not exist', async () => {
      const read = await readDiscoverCache(projectRoot, filename);
      expect(read).toBeNull();
    });

    it('returns null when project root in manifest does not match', async () => {
      const entries: DiscoveredFileEntry[] = [{ path: '/p', component: 'c' }];
      await writeDiscoverCache(projectRoot, filename, entries);
      const cacheDir = getDiscoverCacheDir(projectRoot);
      const key = getDiscoverCacheKey(projectRoot, filename);
      const filePath = path.join(cacheDir, `${key}.json`);
      await fs.writeJson(filePath, {
        projectRoot: '/other/root',
        filename,
        entries,
        timestamp: new Date().toISOString(),
      });
      const read = await readDiscoverCache(projectRoot, filename);
      expect(read).toBeNull();
    });

    it('returns null when filename in manifest does not match', async () => {
      const entries: DiscoveredFileEntry[] = [{ path: '/p', component: 'c' }];
      await writeDiscoverCache(projectRoot, filename, entries);
      const read = await readDiscoverCache(projectRoot, 'other-file.json');
      expect(read).toBeNull();
    });
  });

  describe('clearDiscoverCache', () => {
    it('removes cache so next read returns null', async () => {
      const entries: DiscoveredFileEntry[] = [{ path: '/p', component: 'c' }];
      await writeDiscoverCache(projectRoot, filename, entries);
      expect(await readDiscoverCache(projectRoot, filename)).not.toBeNull();
      await clearDiscoverCache(projectRoot);
      expect(await readDiscoverCache(projectRoot, filename)).toBeNull();
    });

    it('does not throw when cache dir does not exist', async () => {
      await expect(clearDiscoverCache(projectRoot)).resolves.not.toThrow();
    });
  });

  describe('getDiscoverCacheDir', () => {
    it('returns path under .thonnas/cache/discover', () => {
      const dir = getDiscoverCacheDir(projectRoot);
      expect(dir).toBe(path.join(projectRoot, '.thonnas', 'cache', 'discover'));
    });
  });
});

