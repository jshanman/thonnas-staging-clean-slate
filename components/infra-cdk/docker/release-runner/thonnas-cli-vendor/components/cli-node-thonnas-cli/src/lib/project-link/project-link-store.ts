/**
 * The marketplace project this checkout resolves to.
 *
 * A project's key is its name (the root `thonnas-package.json` `name`) within the signed-in marketplace account, so
 * nothing about the marketplace is kept in the manifest: every machine, clone and marketplace instance resolves the
 * same name to that account's project. The id the marketplace answers with is only remembered here, in the project's
 * own uncommitted cache (`.thonnas/cache/project-link.json`), one entry per registry, so later commands do not have
 * to ask again. It is a cache: losing it costs one request, and an entry made for another name (the manifest was
 * renamed) is ignored.
 *
 * A `thonnas.marketplace_project` block that an older CLI wrote into the manifest is not read.
 *
 * @usecase Project@1.0.0
 * @action link
 */

import * as fs from 'fs-extra';
import * as path from 'path';
import { Logger } from '../logger';
import { findThonnasProjectRoot } from '../thonnas-project-root';

export const PROJECT_MANIFEST_FILE = 'thonnas-package.json';
export const PROJECT_LINK_CACHE_FILE = path.join('.thonnas', 'cache', 'project-link.json');

/** The cache entry used when no registry is named (tools and tests that set a project by hand). */
const ANY_REGISTRY = '*';

export interface ProjectLink {
  /** Marketplace project id (24-char hex), as the marketplace answered it. */
  projectId: string;
  projectName: string;
  /** The manifest name this id was resolved for; an entry whose name no longer matches the manifest is ignored. */
  forName?: string;
}

type CacheFile = Record<string, { id?: unknown; name?: unknown; forName?: unknown }>;

// @intent Registry URLs compare without trailing slashes or case so equivalent spellings match
export function normalizeRegistryUrl(url: string): string {
  return url.trim().replace(/\/+$/, '').toLowerCase();
}

// @intent The same normalization the marketplace applies to a project name, so a case or spacing change is not a rename
export function projectNameKey(name: string): string {
  return name.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
}

function toProjectLink(value: unknown): ProjectLink | null {
  const v = value as { id?: unknown; name?: unknown; forName?: unknown } | null;
  if (!v || typeof v.id !== 'string' || !/^[a-f0-9]{24}$/i.test(v.id) || typeof v.name !== 'string') return null;
  return { projectId: v.id, projectName: v.name, ...(typeof v.forName === 'string' ? { forName: v.forName } : {}) };
}

// @intent Cached project state for one Thonnas project root; every method takes an optional root so tests need no cwd tricks
export class ProjectLinkStore {
  static getRoot(startDir: string = process.cwd()): string {
    return findThonnasProjectRoot(startDir);
  }

  /** The root manifest (`thonnas-package.json`); the project's name is read from it and nothing is written to it. */
  static getFilePath(root: string = ProjectLinkStore.getRoot()): string {
    return path.join(root, PROJECT_MANIFEST_FILE);
  }

  static getCachePath(root: string = ProjectLinkStore.getRoot()): string {
    return path.join(root, PROJECT_LINK_CACHE_FILE);
  }

  private static readCache(root: string): CacheFile {
    try {
      const data: unknown = fs.readJsonSync(ProjectLinkStore.getCachePath(root));
      return data && typeof data === 'object' && !Array.isArray(data) ? (data as CacheFile) : {};
    } catch {
      return {};
    }
  }

  // @intent Missing, unreadable, malformed or renamed-away state means "not resolved yet", never a crash on an install
  static readSync(root: string = ProjectLinkStore.getRoot(), registryUrl?: string): ProjectLink | null {
    const cache = ProjectLinkStore.readCache(root);
    const keys = Object.keys(cache);
    const raw = registryUrl
      ? cache[normalizeRegistryUrl(registryUrl)] ?? cache[ANY_REGISTRY]
      : cache[ANY_REGISTRY] ?? (keys.length === 1 ? cache[keys[0]] : undefined);
    const link = toProjectLink(raw);
    if (!link) return null;
    if (link.forName !== undefined && projectNameKey(link.forName) !== projectNameKey(ProjectLinkStore.projectName(root))) return null;
    return link;
  }

  static async read(root?: string, registryUrl?: string): Promise<ProjectLink | null> {
    return ProjectLinkStore.readSync(root, registryUrl);
  }

  /** The project's own name from the root manifest; null when it has none. */
  static manifestName(root: string = ProjectLinkStore.getRoot()): string | null {
    try {
      const name = (fs.readJsonSync(ProjectLinkStore.getFilePath(root)) as { name?: unknown }).name;
      return typeof name === 'string' && name.trim() ? name.trim() : null;
    } catch {
      return null;
    }
  }

  /** The name the marketplace keys this project by: the manifest's `name`, else the folder name. */
  static projectName(root: string = ProjectLinkStore.getRoot()): string {
    return ProjectLinkStore.manifestName(root) ?? (path.basename(root) || 'my-project');
  }

  // @intent Remember the answer for one registry (or for any, when none is named); the manifest is never touched
  static async write(link: ProjectLink, root: string = ProjectLinkStore.getRoot(), registryUrl?: string): Promise<void> {
    const cache = ProjectLinkStore.readCache(root);
    cache[registryUrl ? normalizeRegistryUrl(registryUrl) : ANY_REGISTRY] = {
      id: link.projectId,
      name: link.projectName,
      ...(link.forName !== undefined ? { forName: link.forName } : {}),
    };
    await fs.outputJson(ProjectLinkStore.getCachePath(root), cache, { spaces: 2 });
  }

  static async clear(root: string = ProjectLinkStore.getRoot()): Promise<void> {
    await fs.remove(ProjectLinkStore.getCachePath(root));
  }

  /** True when the manifest still carries the block an older CLI wrote; it is no longer read and can be deleted. */
  static hasLegacyManifestBlock(root: string = ProjectLinkStore.getRoot()): boolean {
    try {
      const manifest = fs.readJsonSync(ProjectLinkStore.getFilePath(root)) as { thonnas?: Record<string, unknown> };
      return !!manifest?.thonnas && 'marketplace_project' in manifest.thonnas;
    } catch {
      return false;
    }
  }

  // @intent Change the project's name in the root manifest and nothing else (used by `thonnas project rename` after the marketplace accepted the name)
  static async writeManifestName(name: string, root: string = ProjectLinkStore.getRoot()): Promise<void> {
    const file = ProjectLinkStore.getFilePath(root);
    const manifest = (await fs.readJson(file)) as Record<string, unknown>;
    manifest.name = name;
    const tmp = `${file}.${process.pid}.tmp`;
    try {
      await fs.writeFile(tmp, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
      await fs.move(tmp, file, { overwrite: true });
    } catch (error: unknown) {
      Logger.debug(`Could not write ${file}: ${(error as Error).message}`);
      throw error;
    } finally {
      await fs.remove(tmp).catch(() => undefined);
    }
  }
}

