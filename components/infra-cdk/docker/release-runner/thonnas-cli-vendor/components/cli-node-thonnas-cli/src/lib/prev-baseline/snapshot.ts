/**
 * Materialize a commit's tree into a plain directory with `git archive`.
 * No git state is created (no worktree, no ref), so nothing needs pruning if a run is killed.
 */

import * as fs from 'fs-extra';
import * as path from 'path';
import { Transform } from 'stream';
import { extractTarStream } from '../safe-tar-extract';
import { assertSafeGitValue, GIT_END_OF_OPTIONS, runGit, spawnGit } from './git-exec';

export const BASELINE_TMP_SUBDIR = path.join('.thonnas', 'tmp', 'prev-baseline');
export const BASELINE_MARKER_FILE = 'baseline.marker.json';
export const BASELINE_TREE_DIR = 'tree';

/** @intent Tidy an empty temp root so a clean run leaves nothing behind (never removes a non-empty one) */
export async function removeIfEmpty(dir: string): Promise<void> {
  try {
    await fs.rmdir(dir);
  } catch {
    // Not empty (another run is active) or already gone.
  }
}

/** @intent Remove an owned snapshot directory, but only if it carries our marker and sits under tmpRoot */
export async function removeOwned(dir: string, tmpRoot: string): Promise<void> {
  const rel = path.relative(tmpRoot, dir);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return;
  if (!(await fs.pathExists(path.join(dir, BASELINE_MARKER_FILE)))) return;
  await fs.remove(dir);
  await removeIfEmpty(tmpRoot);
}

export interface SnapshotOptions {
  /** Full commit id (or other tree-ish) to archive. */
  commit: string;
  /** Repo-relative subtree to archive; '' for the whole repository. */
  subpath: string;
  /** Directory to extract into; the subtree's files land directly in it. */
  destDir: string;
  /** Any directory inside the repository (git is run here). */
  cwd: string;
}

/**
 * @intent Extract `<commit>[:<subpath>]` into destDir using git archive piped to a safe extractor
 * @throws Error with git's stderr when archiving or extraction fails
 */
export async function createSnapshot(opts: SnapshotOptions): Promise<void> {
  assertSafeGitValue(opts.commit, 'commit');
  const treeish = opts.subpath ? `${opts.commit}:${opts.subpath.replace(/\\/g, '/')}` : opts.commit;
  await fs.ensureDir(opts.destDir);

  // @intent Archive from the repo top level: git archive also filters by the current directory, so
  // running it inside the subfolder being archived would yield an empty tar (component and lib builds).
  const topLevel = (await runGit(['rev-parse', '--show-toplevel'], { cwd: opts.cwd }).catch(() => '')).trim() || opts.cwd;
  const child = spawnGit(['archive', '--format=tar', GIT_END_OF_OPTIONS, treeish], { cwd: topLevel });
  let stderr = '';
  child.stderr?.on('data', (chunk: Buffer) => {
    stderr += chunk.toString();
  });

  const exited = new Promise<number>((resolve, reject) => {
    child.on('error', reject);
    child.on('close', (code) => resolve(code ?? 1));
  });
  // Avoid an unhandled rejection if extraction fails first and nobody awaits `exited`.
  exited.catch(() => undefined);

  // @intent Count what git wrote through a pass-through stream, never a 'data' listener on stdout:
  // that would start flowing mode while extractTarStream is still awaiting ensureDir and drop chunks.
  let bytes = 0;
  const counter = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      bytes += chunk.length;
      callback(null, chunk);
    },
  });
  child.stdout!.on('error', (err) => counter.destroy(err));
  child.stdout!.pipe(counter);

  const gitFailure = (code: number): Error =>
    new Error(
      `git archive ${treeish} failed (exit ${code})${stderr ? `: ${stderr.trim()}` : ''} [git wrote ${bytes} bytes]`,
    );

  // @intent Say what git did when the tar stream was unreadable, so an intermittent failure is diagnosable
  const withDiagnostics = (e: unknown, exitCode: number | undefined): Error => {
    const err = e instanceof Error ? e : new Error(String(e));
    const exit = exitCode === undefined ? 'still running' : `exit ${exitCode}`;
    err.message += ` (git archive ${treeish} wrote ${bytes} bytes, ${exit}${stderr ? `, stderr: ${stderr.trim()}` : ''})`;
    return err;
  };

  try {
    await extractTarStream(counter, opts.destDir);
  } catch (e) {
    // When git itself failed, the tar error is only a symptom (empty or truncated stream), so
    // prefer git's message. Give a dying git a moment to exit; otherwise stop it so it cannot
    // block forever on a full pipe.
    const settled = await Promise.race([
      exited.then((code) => ({ code })).catch(() => null),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 300)),
    ]);
    if (settled && settled.code !== 0) throw gitFailure(settled.code);
    const exitCode = settled ? settled.code : undefined;
    if (!settled) {
      child.kill();
      await exited.catch(() => undefined);
    }
    throw withDiagnostics(e, exitCode);
  }

  const code = await exited;
  if (code !== 0) {
    throw gitFailure(code);
  }
}

