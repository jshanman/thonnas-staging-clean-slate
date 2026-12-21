/**
 * git-exec: argument safety, error surfacing and version gating (real git).
 */

import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { BaselineUnresolvedError } from '../../errors';
import {
  assertGitVersionOutput,
  assertSafeGitValue,
  ensureGitAvailable,
  GIT_END_OF_OPTIONS,
  GitCommandError,
  parseGitVersion,
  resetGitCheckForTests,
  runGit,
} from '../git-exec';
import { GitFixture } from './helpers/git-fixture';

describe('assertSafeGitValue', () => {
  it('accepts ordinary refs', () => {
    expect(() => assertSafeGitValue('refs/tags/0.2.0-beta.9')).not.toThrow();
    expect(() => assertSafeGitValue('abc123')).not.toThrow();
  });

  it.each(['', '-x', '--upload-pack=evil', '--end-of-options'])('rejects %j', (value) => {
    expect(() => assertSafeGitValue(value, 'ref')).toThrow(/Invalid git ref/);
  });

  it('rejects control characters', () => {
    expect(() => assertSafeGitValue('a\nb')).toThrow(/control characters/);
    expect(() => assertSafeGitValue('a\u0000b')).toThrow(/control characters/);
  });
});

describe('runGit', () => {
  let fx: GitFixture;
  beforeEach(() => {
    fx = GitFixture.create();
    fx.release('1.0.0');
  });
  afterEach(() => fx.cleanup());

  it('returns trimmed stdout', async () => {
    const sha = await runGit(['rev-parse', 'HEAD'], { cwd: fx.dir });
    expect(sha).toBe(fx.head());
  });

  it('surfaces stderr and exit code on failure', async () => {
    const err = await runGit(['rev-parse', '--verify', 'no-such-ref'], { cwd: fx.dir }).catch((e) => e);
    expect(err).toBeInstanceOf(GitCommandError);
    expect(err.exitCode).not.toBe(0);
    expect(err.stderr.length).toBeGreaterThan(0);
    expect(err.message).toContain('failed');
  });

  it('reports a null exit code when git cannot be started', async () => {
    const err = await runGit(['--version'], { cwd: path.join(os.tmpdir(), 'definitely-not-a-dir-' + Date.now()) }).catch(
      (e) => e,
    );
    expect(err).toBeInstanceOf(GitCommandError);
    expect(err.exitCode).toBeNull();
  });

  it('passes shell metacharacters as data and executes nothing', async () => {
    const proof = path.join(fx.dir, 'pwned.txt');
    const evil = `x; echo hi > "${proof}"; #`;
    await expect(
      runGit(['rev-parse', '--verify', GIT_END_OF_OPTIONS, evil], { cwd: fx.dir }),
    ).rejects.toBeInstanceOf(GitCommandError);
    expect(await fs.pathExists(proof)).toBe(false);
  });

  it('treats a leading-dash value after --end-of-options as a ref, not an option', async () => {
    const err = await runGit(['rev-parse', '--verify', GIT_END_OF_OPTIONS, '--version'], { cwd: fx.dir }).catch((e) => e);
    expect(err).toBeInstanceOf(GitCommandError);
  });
});

describe('git version gating', () => {
  afterEach(() => resetGitCheckForTests());

  it('parses typical version strings', () => {
    expect(parseGitVersion('git version 2.53.0.windows.1')).toEqual([2, 53]);
    expect(parseGitVersion('git version 2.24.0')).toEqual([2, 24]);
    expect(parseGitVersion('nonsense')).toBeNull();
  });

  it('accepts git 2.24 and newer', () => {
    expect(() => assertGitVersionOutput('git version 2.24.0')).not.toThrow();
    expect(() => assertGitVersionOutput('git version 3.0.1')).not.toThrow();
  });

  it('rejects older or unreadable versions with a git-unavailable error', () => {
    for (const out of ['git version 2.23.9', 'git version 1.9.0', 'garbage']) {
      try {
        assertGitVersionOutput(out);
        throw new Error('expected a throw for ' + out);
      } catch (e) {
        expect(e).toBeInstanceOf(BaselineUnresolvedError);
        expect((e as BaselineUnresolvedError).reason).toBe('git-unavailable');
      }
    }
  });

  it('ensureGitAvailable resolves with the real git and caches the result', async () => {
    resetGitCheckForTests();
    await expect(ensureGitAvailable(os.tmpdir())).resolves.toBeUndefined();
    await expect(ensureGitAvailable(os.tmpdir())).resolves.toBeUndefined();
  });

  it('ensureGitAvailable reports git-unavailable when git cannot run', async () => {
    resetGitCheckForTests();
    const missing = path.join(os.tmpdir(), 'no-such-dir-' + Date.now());
    await expect(ensureGitAvailable(missing)).rejects.toMatchObject({ reason: 'git-unavailable' });
  });
});

