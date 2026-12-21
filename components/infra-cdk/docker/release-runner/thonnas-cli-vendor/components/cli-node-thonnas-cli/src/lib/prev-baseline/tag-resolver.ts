/**
 * Choose the previous release from git tags.
 * Tags are the only source: CI tags the commit that was published, so an untagged commit is never
 * picked automatically (update sets must be incremental from what was published).
 *
 * Ordering uses `semver` directly: semver-utils.normalizeVersion coerces and so drops prerelease
 * identifiers, which would make every `0.2.0-beta.N` compare equal.
 */

import * as semver from 'semver';
import { assertPackageAtCommit } from './package-at-commit';
import { BaselineUnresolvedError } from '../errors';
import {
  assertSafeGitValue,
  ensureGitAvailable,
  GIT_END_OF_OPTIONS,
  GitCommandError,
  runGit,
} from './git-exec';
import type { BaselinePlan, ResolvedTag, TagContext } from './types';

/**
 * @intent Read a semver out of a tag name: X, vX, <pkg>@X or <name>-X
 * @returns normalized version, or null when the tag is not one of those forms
 */
export function parseTagVersion(tag: string, ctx: TagContext): string | null {
  const prefixes = ['', 'v', `${ctx.packageName}@`, `${ctx.unscopedName}-`];
  for (const prefix of prefixes) {
    if (prefix !== '' && !tag.startsWith(prefix)) continue;
    const rest = tag.slice(prefix.length);
    if (rest === '') continue;
    const valid = semver.valid(rest);
    if (valid) return valid;
  }
  return null;
}

/**
 * @intent Pick the highest release tag strictly below the version being built
 * @returns the tag and its version, or null when none qualifies
 */
export function selectPreviousTag(tags: string[], currentVersion: string, ctx: TagContext): ResolvedTag | null {
  const current = semver.valid(currentVersion);
  if (!current) return null;

  let best: ResolvedTag | null = null;
  for (const tag of tags) {
    const version = parseTagVersion(tag, ctx);
    if (!version) continue;
    if (!semver.lt(version, current)) continue;
    if (!best || semver.gt(version, best.version)) {
      best = { tag, version };
    }
  }
  return best;
}

/** @intent Run a git query, mapping "not a repository" to the baseline error */
async function gitQuery(args: string[], cwd: string): Promise<string> {
  try {
    return await runGit(args, { cwd });
  } catch (e) {
    if (e instanceof GitCommandError && /not a git repository/i.test(e.stderr)) {
      throw BaselineUnresolvedError.notGit(cwd);
    }
    throw e;
  }
}

/**
 * @intent Find versions committed after the baseline tag, below the build version, with no tag
 * Offline staleness check: a clone with out-of-date tags still "finds" an old tag, so look at the
 * package's own version history between that tag and HEAD. Never selects a baseline; only reports.
 * @returns ascending versions; empty when the tag looks current or the history cannot be read
 */
export async function findVersionsAfterTag(
  buildRoot: string,
  subpath: string,
  commit: string,
  tagVersion: string,
  currentVersion: string,
): Promise<string[]> {
  const manifest = subpath ? `${subpath}/thonnas-package.json` : 'thonnas-package.json';
  let shas: string[];
  try {
    const out = await runGit(
      // pathspecs are relative to cwd (the build root); `git show <rev>:<path>` below is repo-root relative
      ['log', '--format=%H', '--reverse', '-G"version"', `${commit}..HEAD`, '--', 'thonnas-package.json'],
      { cwd: buildRoot },
    );
    shas = out.split(/\r?\n/).filter(Boolean);
  } catch {
    return [];
  }

  const found = new Set<string>();
  for (const sha of shas.slice(0, 500)) {
    try {
      const raw = await runGit(['show', `${sha}:${manifest}`], { cwd: buildRoot });
      const version = semver.valid((JSON.parse(raw) as { version?: unknown }).version as string);
      if (version && semver.gt(version, tagVersion) && semver.lt(version, currentVersion)) {
        found.add(version);
      }
    } catch {
      // Manifest missing or not JSON at that commit: skip it.
    }
  }
  return [...found].sort(semver.compare);
}

/**
 * @intent Resolve the previous release tag to a commit using read-only git queries
 * Makes no network call and creates nothing.
 * @throws BaselineUnresolvedError when git is unusable, the clone is shallow, no earlier tag
 *         exists, or the tag is not reachable from HEAD
 */
export async function resolvePreviousTag(
  buildRoot: string,
  currentVersion: string,
  ctx: TagContext,
): Promise<Extract<BaselinePlan, { source: 'tag' }>> {
  await ensureGitAvailable(buildRoot);

  if (!semver.valid(currentVersion)) {
    throw BaselineUnresolvedError.invalidVersion(currentVersion);
  }

  const inside = await gitQuery(['rev-parse', '--is-inside-work-tree'], buildRoot);
  if (inside !== 'true') {
    throw BaselineUnresolvedError.notGit(buildRoot);
  }

  const shallow = await gitQuery(['rev-parse', '--is-shallow-repository'], buildRoot);
  if (shallow === 'true') {
    throw BaselineUnresolvedError.shallow(buildRoot);
  }

  const listing = await gitQuery(['tag', '--list'], buildRoot);
  const tags = listing.split(/\r?\n/).map((t) => t.trim()).filter(Boolean);

  const chosen = selectPreviousTag(tags, currentVersion, ctx);
  if (!chosen) {
    throw BaselineUnresolvedError.noPreviousTag(currentVersion);
  }

  assertSafeGitValue(chosen.tag, 'tag');
  // @intent Peel annotated tags to the commit they point at
  const commit = await gitQuery(
    ['rev-parse', '--verify', GIT_END_OF_OPTIONS, `refs/tags/${chosen.tag}^{commit}`],
    buildRoot,
  );

  // @intent A tag that is not an ancestor of HEAD cannot be the previous release of this history
  try {
    await runGit(['merge-base', '--is-ancestor', commit, 'HEAD'], { cwd: buildRoot });
  } catch (e) {
    if (e instanceof GitCommandError && e.exitCode === 1) {
      throw BaselineUnresolvedError.tagUnreachable(chosen.tag, commit);
    }
    throw e;
  }

  const prefix = await gitQuery(['rev-parse', '--show-prefix'], buildRoot);
  const subpath = prefix.replace(/[\\/]+$/, '');

  await assertPackageAtCommit(buildRoot, commit, subpath, `Release tag "${chosen.tag}"`);
  const untaggedBetween = await findVersionsAfterTag(buildRoot, subpath, commit, chosen.version, currentVersion);

  return { source: 'tag', tag: chosen.tag, version: chosen.version, commit, subpath, untaggedBetween };
}

