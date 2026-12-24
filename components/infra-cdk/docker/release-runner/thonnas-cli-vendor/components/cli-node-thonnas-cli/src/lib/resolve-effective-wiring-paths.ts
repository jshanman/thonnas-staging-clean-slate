/**
 * Resolve effective wiring paths for a component from thonnas-package.json metadata.
 * Paths are component-root-relative with forward slashes (documented convention).
 */

import * as fs from 'fs-extra';
import fg from 'fast-glob';
import * as path from 'path';
import { ModuleReferencingFileEntry } from './discovery';
import { Logger } from './logger';

/** Component-only fields from thonnas-package.json → thonnas */
export interface ThonnasComponentMetadata {
  module_path?: string;
  wiring_file?: string;
  wiring_globs?: string[];
}

export interface WiringPathResolution {
  /** Component-root-relative paths (forward slashes) included in the wiring set */
  wiringPaths: string[];
  /** Glob patterns used (explicit + defaults when applied) */
  wiringGlobs: string[];
  /** Basenames/patterns always treated as non-wiring */
  nonWiringDenylist: string[];
  /** module_path from metadata (normalized, forward slashes) */
  modulePath?: string;
  /** True when default globs were applied because wiring_globs was absent */
  usedDefaultGlobs: boolean;
}

export const NON_WIRING_DENYLIST: readonly string[] = [
  'scripts/env-layer-generator.*',
  'scripts/aggregate-configs.*',
  '**/generated/**',
  'config/*.thonnas-config.json',
  'internal/config/generated.*',
  '**/wiring_hook.go',
];

const DEFAULT_WIRING_GLOBS: readonly string[] = [
  // Thonnas ecosystem path conventions when wiring_globs is omitted (not language parsing).
  '**/installed-modules.ts',
  '**/imports_wiring.go',
  '**/*_wiring_*.{go,ts,tsx,js,mjs,cjs}',
  '**/*.wiring.{go,ts,tsx,js,mjs,cjs}',
];

// @intent Normalize component-relative paths to forward-slash form for comparisons
export function normalizeComponentRelativePath(relativePath: string): string {
  const normalized = path.posix.normalize(relativePath.replace(/\\/g, '/'));
  return normalized === '.' ? '' : normalized.replace(/^\/+|\/+$/g, '');
}

// @intent Match denylist / wiring glob patterns against component-relative paths
export function matchGlobPattern(pattern: string, relativePath: string): boolean {
  const normPattern = normalizeComponentRelativePath(pattern);
  const normPath = normalizeComponentRelativePath(relativePath);
  const regexStr =
    '^' +
    normPattern
      .replace(/[.+^${}()|[\]\\]/g, '\\$&')
      .replace(/\*\*/g, '§§')
      .replace(/\*/g, '[^/]*')
      .replace(/§§/g, '.*')
      .replace(/\?/g, '.')
      .replace(/\\\{/g, '{')
      .replace(/\\\}/g, '}')
      .replace(/\{([^}]+)\}/g, (_, alts: string) => {
        const parts = alts.split(',').map((p: string) => p.trim().replace(/[.+^${}()|[\]\\]/g, '\\$&'));
        return `(?:${parts.join('|')})`;
      }) +
    '$';
  return new RegExp(regexStr).test(normPath);
}

// @intent Denylist paths must never become inline extract TASKS or pass contamination scan
export function isNonWiringDenylisted(relativePath: string): boolean {
  const rel = normalizeComponentRelativePath(relativePath);
  return NON_WIRING_DENYLIST.some((pattern) => matchGlobPattern(pattern, rel));
}

// @intent Module-owned paths under module_path/tm-* are deleted on extract, not wiring
export function isUnderInstalledModulePath(relativePath: string, modulePath?: string): boolean {
  const normModulePath = normalizeComponentRelativePath(modulePath ?? '');
  if (!normModulePath) {
    return false;
  }
  const prefix = `${normModulePath}/`;
  const rel = normalizeComponentRelativePath(relativePath);
  if (!rel.startsWith(prefix)) {
    return false;
  }
  const firstSegment = rel.slice(prefix.length).split('/')[0] ?? '';
  return firstSegment.startsWith('tm-');
}

// @intent Classify a component-relative path as part of the effective wiring set
export function isWiringPath(resolution: WiringPathResolution, relativePath: string): boolean {
  const rel = normalizeComponentRelativePath(relativePath);
  if (isNonWiringDenylisted(rel)) {
    return false;
  }
  if (isUnderInstalledModulePath(rel, resolution.modulePath)) {
    return false;
  }
  return resolution.wiringPaths.some((candidate) => normalizeComponentRelativePath(candidate) === rel);
}

async function expandGlobs(componentRoot: string, globs: string[]): Promise<string[]> {
  if (globs.length === 0) {
    return [];
  }
  const matches = await fg(globs, {
    cwd: componentRoot,
    onlyFiles: true,
    dot: false,
    unique: true,
  });
  return matches.map((match) => normalizeComponentRelativePath(match)).sort();
}

// @intent Merge wiring_file, wiring_globs, and backward-compat defaults into one wiring set
export async function resolveEffectiveWiringPaths(
  componentRoot: string,
  thonnasMeta: ThonnasComponentMetadata,
): Promise<WiringPathResolution> {
  const modulePath = thonnasMeta.module_path
    ? normalizeComponentRelativePath(thonnasMeta.module_path)
    : undefined;
  const wiringGlobs: string[] = [];
  const wiringPathSet = new Set<string>();
  const hasExplicitGlobs = thonnasMeta.wiring_globs !== undefined;
  let usedDefaultGlobs = false;

  if (thonnasMeta.wiring_file) {
    const wiringFile = normalizeComponentRelativePath(thonnasMeta.wiring_file);
    wiringPathSet.add(wiringFile);
    wiringGlobs.push(wiringFile);
  }

  if (hasExplicitGlobs && thonnasMeta.wiring_globs) {
    wiringGlobs.push(...thonnasMeta.wiring_globs.map((glob) => glob.replace(/\\/g, '/')));
  } else if (!hasExplicitGlobs) {
    usedDefaultGlobs = true;
    wiringGlobs.push(...DEFAULT_WIRING_GLOBS);
    if (thonnasMeta.wiring_file) {
      wiringGlobs.unshift(normalizeComponentRelativePath(thonnasMeta.wiring_file));
    }
  }

  const uniqueGlobs = [...new Set(wiringGlobs.map((glob) => glob.replace(/\\/g, '/')))];
  if (uniqueGlobs.length > 0 && (await fs.pathExists(componentRoot))) {
    for (const match of await expandGlobs(componentRoot, uniqueGlobs)) {
      wiringPathSet.add(match);
    }
  }

  const wiringPaths = [...wiringPathSet]
    .map((candidate) => normalizeComponentRelativePath(candidate))
    .filter((candidate) => {
      if (isNonWiringDenylisted(candidate)) {
        return false;
      }
      if (isUnderInstalledModulePath(candidate, modulePath)) {
        return false;
      }
      return true;
    })
    .sort();

  if (usedDefaultGlobs) {
    Logger.verbose(
      `[wiring] Applied default wiring_globs for ${path.basename(componentRoot)} (wiring_globs absent in thonnas-package.json)`,
    );
  }

  return {
    wiringPaths,
    wiringGlobs: uniqueGlobs,
    nonWiringDenylist: [...NON_WIRING_DENYLIST],
    modulePath,
    usedDefaultGlobs,
  };
}

// @intent Keep only module-referencing files that belong to the effective wiring set
export function filterReferencingFilesToEffectiveWiring(
  refs: ModuleReferencingFileEntry[],
  resolution: WiringPathResolution,
): ModuleReferencingFileEntry[] {
  return refs.filter((ref) => {
    const rel = normalizeComponentRelativePath(ref.relativePath);
    if (isNonWiringDenylisted(rel)) {
      return false;
    }
    if (isUnderInstalledModulePath(rel, resolution.modulePath)) {
      return false;
    }
    return isWiringPath(resolution, rel);
  });
}

