/**
 * Collect source files for component/module patch generation.
 * Uses the same ignore semantics as extract: component .gitignore + .thonnas-ignore via the ignore package.
 */

import * as fs from 'fs-extra';
import * as path from 'path';
import {
  isPathIgnoredByGitignore,
  isPathIgnoredByThonnasIgnore,
  relativePathForDirectoryIgnoreCheck,
} from './copy-with-gitignore';
import { Logger } from './logger';

/** @intent Cap patch body size as a safety net when ignore rules miss a large or binary file */
export const MAX_PATCH_SOURCE_BYTES = 1024 * 1024;

export type PatchSourceDecodeResult =
  | { kind: 'text'; content: string }
  | { kind: 'binary'; size: number }
  | { kind: 'large'; size: number; limit: number };

const HARD_EXCLUDED_DIR_NAMES = new Set([
  'dist',
  'build',
  'coverage',
  'artifacts',
  'node_modules',
  '.git',
  '.github',
]);

const HARD_EXCLUDED_THONNAS_DIRS = new Set([
  'tmp',
  'cache',
  'backups',
]);

// @intent Skip generated/cache directories even when ignore files miss them.
function isHardExcludedPatchSourcePath(relativePath: string): boolean {
  const parts = relativePath.split('/').filter(Boolean);
  if (parts.some((part) => HARD_EXCLUDED_DIR_NAMES.has(part))) return true;
  const thonnasIndex = parts.indexOf('.thonnas');
  if (thonnasIndex >= 0 && HARD_EXCLUDED_THONNAS_DIRS.has(parts[thonnasIndex + 1] ?? '')) {
    return true;
  }
  return false;
}

// @intent Detect common binary / executable content so we never embed them as unified-diff text lines
export function isProbablyBinaryBuffer(buf: Buffer): boolean {
  if (buf.length === 0) return false;
  const checkLen = Math.min(buf.length, 8192);
  for (let i = 0; i < checkLen; i++) {
    if (buf[i] === 0) return true;
  }
  if (buf.length >= 2 && buf[0] === 0x4d && buf[1] === 0x5a) return true; // PE (Windows exe / DLL)
  if (buf.length >= 4 && buf[0] === 0x7f && buf[1] === 0x45 && buf[2] === 0x4c && buf[3] === 0x46) return true; // ELF
  return false;
}

/** @intent Classify source bytes before deciding patch vs copy artifact handling */
export function classifyPatchSourceBuffer(
  buf: Buffer,
  options: { bypassSizeLimit?: boolean } = {},
): PatchSourceDecodeResult {
  if (isProbablyBinaryBuffer(buf)) {
    return { kind: 'binary', size: buf.length };
  }
  if (!options.bypassSizeLimit && buf.length > MAX_PATCH_SOURCE_BYTES) {
    return { kind: 'large', size: buf.length, limit: MAX_PATCH_SOURCE_BYTES };
  }
  return { kind: 'text', content: buf.toString('utf8') };
}

/** @intent Reject binary or oversized sources so patches stay text-only and small */
export function decodePatchSourceForPatch(
  buf: Buffer,
  relativeForLog: string,
  options: { bypassSizeLimit?: boolean } = {},
): string | null {
  const classified = classifyPatchSourceBuffer(buf, options);
  if (classified.kind === 'binary') {
    Logger.warn(`  Skipping binary file (not included in patches): ${relativeForLog}`);
    return null;
  }
  if (classified.kind === 'large') {
    Logger.warn(
      `  Skipping large file (${classified.size} bytes, max ${classified.limit}): ${relativeForLog}`,
    );
    return null;
  }
  return classified.content;
}

/**
 * @param scanRootDir - Directory tree to include (component root or module folder).
 * @param gitignoreRoot - Component root for .gitignore / .thonnas-ignore path resolution (matches module extract).
 */
export async function walkFilesForPatchGeneration(
  scanRootDir: string,
  gitignoreRoot: string,
): Promise<string[]> {
  const out: string[] = [];
  const normalizedScan = path.normalize(scanRootDir);
  const normalizedIgnoreRoot = path.normalize(gitignoreRoot);

  async function walk(dir: string): Promise<void> {
    if (!(await fs.pathExists(dir))) return;
    const entries = await fs.readdir(dir, { withFileTypes: true });
    for (const e of entries) {
      const full = path.join(dir, e.name);
      const relFromIgnoreRoot = path.relative(normalizedIgnoreRoot, full).replace(/\\/g, '/');
      if (isHardExcludedPatchSourcePath(relFromIgnoreRoot)) continue;
      if (await isPathIgnoredByGitignore(normalizedIgnoreRoot, relFromIgnoreRoot)) continue;
      if (await isPathIgnoredByThonnasIgnore(normalizedIgnoreRoot, relFromIgnoreRoot)) continue;
      if (e.isDirectory()) {
        const dirProbe = relativePathForDirectoryIgnoreCheck(relFromIgnoreRoot);
        if (await isPathIgnoredByGitignore(normalizedIgnoreRoot, dirProbe)) continue;
        if (await isPathIgnoredByThonnasIgnore(normalizedIgnoreRoot, dirProbe)) continue;
        await walk(full);
      } else if (e.isFile()) {
        out.push(full);
      }
    }
  }

  await walk(normalizedScan);
  return out.sort();
}

