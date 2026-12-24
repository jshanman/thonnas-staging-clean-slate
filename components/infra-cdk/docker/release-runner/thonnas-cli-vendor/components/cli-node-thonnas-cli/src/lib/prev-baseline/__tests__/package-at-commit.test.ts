/**
 * assertPackageAtCommit: error mapping with a fake runGit (real-git behavior is covered by the resolver tests).
 */

jest.mock('../git-exec', () => {
  const actual = jest.requireActual<typeof import('../git-exec')>('../git-exec');
  return { ...actual, runGit: jest.fn() };
});

import { BaselineUnresolvedError } from '../../errors';
import { GitCommandError, runGit } from '../git-exec';
import { assertPackageAtCommit } from '../package-at-commit';

const mockedRunGit = runGit as jest.MockedFunction<typeof runGit>;

describe('assertPackageAtCommit', () => {
  beforeEach(() => mockedRunGit.mockReset());

  it('does nothing and runs no git for a repo-root package (empty subpath)', async () => {
    await expect(assertPackageAtCommit('/repo', 'abc', '', 'Ref "x"')).resolves.toBeUndefined();
    expect(mockedRunGit).not.toHaveBeenCalled();
  });

  it('checks <commit>:<subpath> as an object name', async () => {
    mockedRunGit.mockResolvedValue('');
    await assertPackageAtCommit('/repo/libs/a', 'abc123', 'libs/a', 'Ref "x"');
    expect(mockedRunGit).toHaveBeenCalledWith(['cat-file', '-e', 'abc123:libs/a'], { cwd: '/repo/libs/a' });
  });

  it('maps a git failure to the exit-3 package-not-at-baseline error', async () => {
    mockedRunGit.mockRejectedValue(new GitCommandError('git cat-file failed', 128, 'fatal: path does not exist', ['cat-file']));
    const err = await assertPackageAtCommit('/repo', 'abc123456789', 'libs/a', 'Ref "x"').then(() => null, (e) => e);
    expect(err).toBeInstanceOf(BaselineUnresolvedError);
    expect(err).toMatchObject({ reason: 'package-not-at-baseline', exitCode: 3 });
  });

  it('rethrows anything that is not a git command failure (for example git cannot start)', async () => {
    mockedRunGit.mockRejectedValue(new Error('spawn git ENOENT'));
    await expect(assertPackageAtCommit('/repo', 'abc', 'libs/a', 'Ref "x"')).rejects.toThrow('spawn git ENOENT');
  });
});

