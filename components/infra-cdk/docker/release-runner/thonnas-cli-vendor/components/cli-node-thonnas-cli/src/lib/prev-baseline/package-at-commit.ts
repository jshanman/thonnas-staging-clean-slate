/**
 * Check that the package folder being built exists in a baseline commit, read-only.
 * Without it, `git archive <commit>:<subpath>` fails later with a raw git message (exit 1).
 */

import { BaselineUnresolvedError } from '../errors';
import { GitCommandError, runGit } from './git-exec';

/**
 * @intent Fail with an exit-3 baseline error when the baseline predates the package folder
 * `<commit>:<subpath>` is an object name, so it is resolved from the repo root regardless of cwd.
 */
export async function assertPackageAtCommit(
  buildRoot: string,
  commit: string,
  subpath: string,
  label: string,
): Promise<void> {
  if (!subpath) return;
  try {
    await runGit(['cat-file', '-e', `${commit}:${subpath}`], { cwd: buildRoot });
  } catch (e) {
    if (e instanceof GitCommandError) {
      throw BaselineUnresolvedError.packageNotAtBaseline(label, commit, subpath);
    }
    throw e;
  }
}

