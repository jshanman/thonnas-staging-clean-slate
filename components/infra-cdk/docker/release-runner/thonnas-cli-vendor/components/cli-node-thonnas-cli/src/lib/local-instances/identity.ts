import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { ThonnasError } from '../errors';

/** Instance names are used as docker compose project names: lowercase alnum start, <= 50 chars. */
export const MAX_INSTANCE_NAME_LENGTH = 50;
const VALID_INSTANCE_NAME = /^[a-z0-9][a-z0-9_-]*$/;

// @intent Pure path normalization shared by real and test paths; Windows paths compare case-insensitively
export function normalizePath(p: string, platform: NodeJS.Platform = process.platform): string {
  let out = p.replace(/\\/g, '/');
  while (out.length > 1 && out.endsWith('/') && !/^[A-Za-z]:\/$/.test(out)) {
    out = out.slice(0, -1);
  }
  return platform === 'win32' ? out.toLowerCase() : out;
}

// @intent Resolve symlinks (worktrees are often reached via different paths) then normalize
export function normalizeRoot(root: string, platform: NodeJS.Platform = process.platform): string {
  let resolved = path.resolve(root);
  try {
    resolved = fs.realpathSync.native(resolved);
  } catch {
    // Root may not exist yet in tests or early init; fall back to the resolved path
  }
  return normalizePath(resolved, platform);
}

// @intent Turn a project name (may be scoped like @org/app) into a compose-safe slug
export function slugProject(name: string | undefined, fallback = 'thonnas'): string {
  let s = (name ?? '').trim().toLowerCase().replace(/^@/, '').replace(/\//g, '-');
  s = s.replace(/[^a-z0-9_-]+/g, '-').replace(/-{2,}/g, '-').replace(/^[-_]+|[-_]+$/g, '');
  // Edge separators were trimmed above, so a non-empty slug always starts with a letter or digit
  if (!s) return fallback;
  return s.slice(0, MAX_INSTANCE_NAME_LENGTH).replace(/[-_]+$/, '');
}

// @intent Stable short hash of the normalized root; length grows only to break a collision
export function pathHash(normalizedRoot: string, length = 6): string {
  return crypto.createHash('sha1').update(normalizedRoot).digest('hex').slice(0, length);
}

/**
 * Primary keeps the plain project slug; others append -<hash> and are truncated to fit.
 *
 * @usecase LocalInstanceIsolation
 */
export function buildInstanceName(
  project: string | undefined,
  normalizedRoot: string,
  primary: boolean,
  hashLength = 6,
): string {
  const slug = slugProject(project);
  if (primary) return slug;
  const hash = pathHash(normalizedRoot, hashLength);
  const room = MAX_INSTANCE_NAME_LENGTH - hash.length - 1;
  return `${slug.slice(0, room).replace(/[-_]+$/, '')}-${hash}`;
}

// @intent Reject names compose cannot use before they reach any docker command
export function validateInstanceName(name: string): string {
  const trimmed = name.trim();
  if (
    !trimmed ||
    trimmed.length > MAX_INSTANCE_NAME_LENGTH ||
    !VALID_INSTANCE_NAME.test(trimmed)
  ) {
    throw new ThonnasError(
      `Invalid THONNAS_INSTANCE "${name}": use lowercase letters, digits, "_" or "-", starting with a letter or digit, at most ${MAX_INSTANCE_NAME_LENGTH} characters.`,
      1,
    );
  }
  return trimmed;
}

