/**
 * Resolve an explicit `--prev-ref <version|git-ref>` to a commit.
 * A valid semver is first looked up as a release tag (the four name forms); anything else, or a
 * version with no matching tag, is tried as any git ref. Read-only, offline, never prompts.
 *
 * Unlike auto-detection this does not require a full clone or reachability from HEAD: a ref the
 * user names may legitimately be any commit.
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
import { parseTagVersion } from './tag-resolver';
import type { BaselinePlan, TagContext } from './types';

/** @intent Resolve a rev expression to a commit id, or null when git does not know it */
async function revToCommit(rev: string, cwd: string): Promise<string | null> {
  try {
    const out = await runGit(['rev-parse', '--verify', '--quiet', GIT_END_OF_OPTIONS, `${rev}^{commit}`], { cwd });
    return out || null;
  } catch (e) {
    if (e instanceof GitCommandError) return null;
    throw e;
  }
}

/**
 * @intent Turn --prev-ref into a commit: a version via release tags first, else any git ref
 * @throws BaselineUnresolvedError when git is unusable or nothing matches (names what was tried)
 */
export async function resolveExplicitRef(
  buildRoot: string,
  value: string,
  ctx: TagContext,
): Promise<Extract<BaselinePlan, { source: 'ref' }>> {
  assertSafeGitValue(value, '--prev-ref');
  await ensureGitAvailable(buildRoot);

  let inside: string;
  try {
    inside = await runGit(['rev-parse', '--is-inside-work-tree'], { cwd: buildRoot });
  } catch (e) {
    if (e instanceof GitCommandError && /not a git repository/i.test(e.stderr)) {
      throw BaselineUnresolvedError.notGit(buildRoot);
    }
    throw e;
  }
  if (inside !== 'true') throw BaselineUnresolvedError.notGit(buildRoot);

  const tried: string[] = [];
  let commit: string | null = null;
  let tag: string | undefined;
  let tagVersion: string | undefined;

  const wanted = semver.valid(value);
  if (wanted) {
    const listing = await runGit(['tag', '--list'], { cwd: buildRoot });
    const tags = listing.split(/\r?\n/).map((t) => t.trim()).filter(Boolean);
    const match = tags.find((t) => parseTagVersion(t, ctx) === wanted);
    tried.push(
      `release tag for version ${wanted} (${[wanted, `v${wanted}`, `${ctx.packageName}@${wanted}`, `${ctx.unscopedName}-${wanted}`].join(', ')})`,
    );
    if (match) {
      assertSafeGitValue(match, 'tag');
      commit = await revToCommit(`refs/tags/${match}`, buildRoot);
      if (commit) {
        tag = match;
        tagVersion = wanted;
      }
    }
  }

  if (!commit) {
    tried.push(`git ref "${value}"`);
    commit = await revToCommit(value, buildRoot);
  }
  if (!commit) throw BaselineUnresolvedError.refNotFound(value, tried);

  const prefix = await runGit(['rev-parse', '--show-prefix'], { cwd: buildRoot });
  const subpath = prefix.replace(/[\/]+$/, '');
  await assertPackageAtCommit(buildRoot, commit, subpath, tag ? `Release tag "${tag}"` : `Ref "${value}"`);
  return { source: 'ref', ref: value, commit, subpath, tag, tagVersion };
}

