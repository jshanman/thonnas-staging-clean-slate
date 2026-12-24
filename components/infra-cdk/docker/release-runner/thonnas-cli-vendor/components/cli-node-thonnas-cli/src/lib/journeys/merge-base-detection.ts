/**
 * Merge-Base Detection — auto-detect the default branch and compute a merge-base ref (AC-7.2)
 *
 * Used by `thonnas test impacted` when `--base` is omitted. Resolution order (documented, not
 * silently guessed): remote `origin/HEAD` symbolic ref, then local `main`, then local `master`.
 */

import { exec } from 'child_process';
import { promisify } from 'util';

const execAsync = promisify(exec);

// @intent Try one git command, returning trimmed stdout or null on any failure
async function tryGit(projectRoot: string, command: string): Promise<string | null> {
  try {
    const { stdout } = await execAsync(`git ${command}`, { cwd: projectRoot });
    const trimmed = stdout.trim();
    return trimmed.length > 0 ? trimmed : null;
  } catch {
    return null;
  }
}

async function branchExists(projectRoot: string, branch: string): Promise<boolean> {
  const result = await tryGit(projectRoot, `rev-parse --verify --quiet ${branch}`);
  return result !== null;
}

// @intent Resolve the default branch: remote origin/HEAD symbolic ref, else local main, else local master
export async function detectDefaultBranch(projectRoot: string): Promise<string> {
  const symbolicRef = await tryGit(projectRoot, 'symbolic-ref refs/remotes/origin/HEAD');
  if (symbolicRef) {
    // @intent symbolic-ref returns e.g. "refs/remotes/origin/main" — take the branch name only
    const parts = symbolicRef.split('/');
    return parts[parts.length - 1];
  }
  if (await branchExists(projectRoot, 'main')) return 'main';
  if (await branchExists(projectRoot, 'master')) return 'master';
  throw new Error(
    'Could not auto-detect the default branch: no origin/HEAD symbolic ref, and neither ' +
      '"main" nor "master" exists locally. Pass --base <ref> explicitly.',
  );
}

// @intent Compute the merge-base between the detected (or given) default branch and HEAD (AC-7.2)
export async function resolveMergeBase(projectRoot: string, base?: string): Promise<string> {
  if (base) return base;
  const defaultBranch = await detectDefaultBranch(projectRoot);
  const mergeBase = await tryGit(projectRoot, `merge-base ${defaultBranch} HEAD`);
  if (!mergeBase) {
    throw new Error(`Could not compute merge-base between "${defaultBranch}" and HEAD.`);
  }
  return mergeBase;
}

