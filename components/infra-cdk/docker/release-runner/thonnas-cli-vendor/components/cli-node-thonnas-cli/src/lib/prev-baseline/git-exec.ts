/**
 * Safe git invocation for prev-baseline: argv arrays only, never a shell.
 * Deliberately independent of GitValidator, whose execGit builds shell command strings.
 */

import { execFile, spawn, ChildProcess } from 'child_process';
import { BaselineUnresolvedError } from '../errors';

/** Marker placed before user-influenced values so git cannot read them as options. */
export const GIT_END_OF_OPTIONS = '--end-of-options';

const MIN_GIT: [number, number] = [2, 24];

/** @intent Carry git's exit code and stderr so callers can branch on them */
export class GitCommandError extends Error {
  constructor(
    message: string,
    public readonly exitCode: number | null,
    public readonly stderr: string,
    public readonly args: string[],
  ) {
    super(message);
    this.name = 'GitCommandError';
  }
}

/**
 * @intent Reject values that could be read as options or contain control characters
 * @throws Error when the value is unsafe to pass to git
 */
export function assertSafeGitValue(value: string, label = 'value'): void {
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error(`Invalid git ${label}: must not be empty`);
  }
  if (value.startsWith('-')) {
    throw new Error(`Invalid git ${label} "${value}": must not start with "-"`);
  }
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(value)) {
    throw new Error(`Invalid git ${label}: must not contain control characters`);
  }
}

/** @intent Run git with an argv array and return trimmed stdout */
export function runGit(args: string[], opts: { cwd: string }): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      'git',
      args,
      { cwd: opts.cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, windowsHide: true },
      (error, stdout, stderr) => {
        if (error) {
          // execFile reports a non-zero exit as a numeric `code`, and spawn failures (e.g. ENOENT) as a string
          const rawCode = (error as { code?: unknown }).code;
          const exitCode = typeof rawCode === 'number' ? rawCode : null;
          const wrapped = new GitCommandError(
            `git ${args.join(' ')} failed${stderr ? `: ${String(stderr).trim()}` : `: ${error.message}`}`,
            exitCode,
            String(stderr ?? ''),
            args,
          );
          (wrapped as GitCommandError & { cause?: unknown }).cause = error;
          reject(wrapped);
          return;
        }
        resolve(String(stdout).trim());
      },
    );
  });
}

/** @intent Start git with piped stdout/stderr for streaming output (e.g. archive) */
export function spawnGit(args: string[], opts: { cwd: string }): ChildProcess {
  return spawn('git', args, { cwd: opts.cwd, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
}

/** @intent Parse "git version 2.53.0.windows.1" into [major, minor] */
export function parseGitVersion(output: string): [number, number] | null {
  const m = /git version (\d+)\.(\d+)/.exec(output);
  return m ? [Number(m[1]), Number(m[2])] : null;
}

let gitChecked = false;

/** @intent Let tests re-run the one-time git version check */
export function resetGitCheckForTests(): void {
  gitChecked = false;
}

/**
 * @intent Validate `git --version` output against the minimum supported version
 * @throws BaselineUnresolvedError (git-unavailable) when unreadable or too old
 */
export function assertGitVersionOutput(output: string): void {
  const v = parseGitVersion(output);
  if (!v) {
    throw BaselineUnresolvedError.gitUnavailable(`could not read the git version from "${output}"`);
  }
  if (v[0] < MIN_GIT[0] || (v[0] === MIN_GIT[0] && v[1] < MIN_GIT[1])) {
    throw BaselineUnresolvedError.gitUnavailable(`git ${v[0]}.${v[1]} is too old (need ${MIN_GIT[0]}.${MIN_GIT[1]}+)`);
  }
}

/**
 * @intent Fail once, clearly, when git is missing or too old for --end-of-options
 * @throws BaselineUnresolvedError (git-unavailable)
 */
export async function ensureGitAvailable(cwd: string): Promise<void> {
  if (gitChecked) return;
  let out: string;
  try {
    out = await runGit(['--version'], { cwd });
  } catch (e) {
    throw BaselineUnresolvedError.gitUnavailable(`git could not be run (${(e as Error).message})`);
  }
  assertGitVersionOutput(out);
  gitChecked = true;
}

