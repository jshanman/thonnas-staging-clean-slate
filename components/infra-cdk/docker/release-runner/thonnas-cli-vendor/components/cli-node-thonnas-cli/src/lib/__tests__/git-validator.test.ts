/**
 * Tests for Git Validator
 */

import { GitValidator } from '../git-validator';
import { NotAGitRepositoryError, DirtyWorkingDirectoryError } from '../errors';
import * as child_process from 'child_process';

// Mock child_process
jest.mock('child_process');

const mockedExecSync = child_process.execSync as jest.MockedFunction<typeof child_process.execSync>;

describe('GitValidator', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('ensureGitRepository', () => {
    it('should pass when in git repository', () => {
      mockedExecSync.mockReturnValueOnce('true' as any);

      expect(() => GitValidator.ensureGitRepository()).not.toThrow();
      expect(mockedExecSync).toHaveBeenCalledWith(
        'git rev-parse --is-inside-work-tree',
        expect.objectContaining({
          encoding: 'utf-8',
        })
      );
    });

    it('should throw NotAGitRepositoryError when not in git repo', () => {
      mockedExecSync.mockImplementation(() => {
        throw new Error('fatal: not a git repository');
      });

      expect(() => GitValidator.ensureGitRepository()).toThrow(NotAGitRepositoryError);
    });

    it('should include current directory in error message', () => {
      mockedExecSync.mockImplementation(() => {
        throw new Error('fatal: not a git repository');
      });

      try {
        GitValidator.ensureGitRepository();
        fail('Should have thrown');
      } catch (error) {
        expect(error).toBeInstanceOf(NotAGitRepositoryError);
        expect((error as NotAGitRepositoryError).message).toContain(process.cwd());
      }
    });
  });

  describe('ensureCleanWorkingDirectory', () => {
    it('should pass when working directory is clean', () => {
      mockedExecSync.mockReturnValueOnce('' as any); // Empty output = clean

      expect(() => GitValidator.ensureCleanWorkingDirectory()).not.toThrow();
      expect(mockedExecSync).toHaveBeenCalledWith(
        'git status --porcelain --untracked-files=all',
        expect.any(Object)
      );
    });

    it('should throw DirtyWorkingDirectoryError when files are modified', () => {
      mockedExecSync.mockReturnValueOnce(' M src/file1.ts\n M src/file2.ts' as any);

      expect(() => GitValidator.ensureCleanWorkingDirectory()).toThrow(DirtyWorkingDirectoryError);
    });

    it('should list uncommitted files in error', () => {
      // Git status --porcelain format: XY filename (2 status chars, then space, then filename)
      mockedExecSync.mockReturnValueOnce(
        ' M src/file1.ts\n M src/file2.ts\n?? src/file3.ts' as any
      );

      try {
        GitValidator.ensureCleanWorkingDirectory();
        fail('Should have thrown');
      } catch (error) {
        expect(error).toBeInstanceOf(DirtyWorkingDirectoryError);
        const dirtyError = error as DirtyWorkingDirectoryError;
        expect(dirtyError.uncommittedFiles).toEqual(['src/file1.ts', 'src/file2.ts', 'src/file3.ts']);
      }
    });

    it('should handle staged files', () => {
      mockedExecSync.mockReturnValueOnce('A  src/new-file.ts' as any);

      expect(() => GitValidator.ensureCleanWorkingDirectory()).toThrow(DirtyWorkingDirectoryError);
    });

    it('should handle deleted files', () => {
      mockedExecSync.mockReturnValueOnce(' D src/deleted.ts' as any);

      expect(() => GitValidator.ensureCleanWorkingDirectory()).toThrow(DirtyWorkingDirectoryError);
    });

    it('should handle untracked files', () => {
      mockedExecSync.mockReturnValueOnce('?? src/untracked.ts' as any);

      expect(() => GitValidator.ensureCleanWorkingDirectory()).toThrow(DirtyWorkingDirectoryError);
    });

    it('should pass when allowInitOnlyDirty and only init-created files are uncommitted', () => {
      mockedExecSync.mockReturnValueOnce(
        [
          '?? thonnas-package.json',
          '?? .gitignore',
          '?? .thonnas/installed-packages.json',
          '?? project/preferences/thonnas-cli.json',
        ].join('\n') as any
      );

      expect(() =>
        GitValidator.ensureCleanWorkingDirectory({ allowInitOnlyDirty: true })
      ).not.toThrow();
    });

    // @intent Reject mixed dirty state even after Git expands untracked directories.
    it('should throw when allowInitOnlyDirty and an expanded project path is unrelated', () => {
      mockedExecSync.mockReturnValueOnce(
        [
          '?? thonnas-package.json',
          '?? project/preferences/thonnas-cli.json',
          '?? project/notes.md',
        ].join('\n') as any
      );

      expect(() =>
        GitValidator.ensureCleanWorkingDirectory({ allowInitOnlyDirty: true })
      ).toThrow(DirtyWorkingDirectoryError);
    });

    it('should throw when allowInitOnlyDirty but non-init file is uncommitted', () => {
      mockedExecSync.mockReturnValueOnce(
        '?? thonnas-package.json\n?? src/other.ts' as any
      );

      expect(() =>
        GitValidator.ensureCleanWorkingDirectory({ allowInitOnlyDirty: true })
      ).toThrow(DirtyWorkingDirectoryError);
    });

    it('should pass when allowInitOnlyDirty and paths have leading space (porcelain edge case)', () => {
      // Some git versions output "??  path" with extra space; we trim paths
      mockedExecSync.mockReturnValueOnce(
        '??  thonnas-package.json\n??  project/preferences/thonnas-cli.json' as any
      );

      expect(() =>
        GitValidator.ensureCleanWorkingDirectory({ allowInitOnlyDirty: true })
      ).not.toThrow();
    });

    it('should pass when allowInitOnlyDirty and path is quoted (e.g. path with spaces)', () => {
      mockedExecSync.mockReturnValueOnce(
        '?? "project/preferences/thonnas-cli.json"' as any
      );

      expect(() =>
        GitValidator.ensureCleanWorkingDirectory({ allowInitOnlyDirty: true })
      ).not.toThrow();
    });
  });

  describe('getCurrentCommit', () => {
    it('should return current commit hash', () => {
      const commitHash = 'abc123def456';
      mockedExecSync.mockReturnValueOnce(commitHash as any);

      const result = GitValidator.getCurrentCommit();

      expect(result).toBe(commitHash);
      expect(mockedExecSync).toHaveBeenCalledWith(
        'git rev-parse HEAD',
        expect.any(Object)
      );
    });

    it('should throw error if git command fails', () => {
      mockedExecSync.mockImplementation(() => {
        throw new Error('Not a git repository');
      });

      expect(() => GitValidator.getCurrentCommit()).toThrow();
    });
  });

  describe('getCurrentBranch', () => {
    it('should return current branch name', () => {
      mockedExecSync.mockReturnValueOnce('main' as any);

      const result = GitValidator.getCurrentBranch();

      expect(result).toBe('main');
      expect(mockedExecSync).toHaveBeenCalledWith(
        'git rev-parse --abbrev-ref HEAD',
        expect.any(Object)
      );
    });

    it('should handle feature branches', () => {
      mockedExecSync.mockReturnValueOnce('feature/test-branch' as any);

      const result = GitValidator.getCurrentBranch();

      expect(result).toBe('feature/test-branch');
    });

    it('should throw error if git command fails', () => {
      mockedExecSync.mockImplementation(() => {
        throw new Error('Not a git repository');
      });

      expect(() => GitValidator.getCurrentBranch()).toThrow();
    });
  });

  describe('getGitRoot', () => {
    it('should return git repository root path', () => {
      const rootPath = '/home/user/project';
      mockedExecSync.mockReturnValueOnce(rootPath as any);

      const result = GitValidator.getGitRoot();

      expect(result).toBe(rootPath);
      expect(mockedExecSync).toHaveBeenCalledWith(
        'git rev-parse --show-toplevel',
        expect.any(Object)
      );
    });

    it('should throw error if git command fails', () => {
      mockedExecSync.mockImplementation(() => {
        throw new Error('Not a git repository');
      });

      expect(() => GitValidator.getGitRoot()).toThrow();
    });
  });

  describe('commitExists', () => {
    it('should return true if commit exists', () => {
      mockedExecSync.mockReturnValueOnce('' as any);

      const result = GitValidator.commitExists('abc123');

      expect(result).toBe(true);
      expect(mockedExecSync).toHaveBeenCalledWith(
        'git cat-file -e abc123',
        expect.any(Object)
      );
    });

    it('should return false if commit does not exist', () => {
      mockedExecSync.mockImplementation(() => {
        throw new Error('Not a valid object name');
      });

      const result = GitValidator.commitExists('invalid');

      expect(result).toBe(false);
    });
  });

  describe('isGitRepository', () => {
    it('should return true when in git repository', () => {
      // Mock both git commands that isGitRepository() calls
      mockedExecSync.mockReturnValueOnce('true' as any); // rev-parse --is-inside-work-tree
      mockedExecSync.mockReturnValueOnce('/fake/git/root' as any); // rev-parse --show-toplevel

      const result = GitValidator.isGitRepository();

      expect(result).toBe(true);
    });

    it('should return false when not in git repository', () => {
      mockedExecSync.mockImplementation(() => {
        throw new Error('fatal: not a git repository');
      });

      const result = GitValidator.isGitRepository();

      expect(result).toBe(false);
    });
  });
});


