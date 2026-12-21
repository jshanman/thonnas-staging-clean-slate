/**
 * Tests for custom error types
 */

import {
  ThonnasError,
  NotAGitRepositoryError,
  DirtyWorkingDirectoryError,
  LockExistsError,
  UnsupportedNodeVersionError,
  RollbackFailureError,
  RollbackAbortedError,
  NotInProjectRootError,
  NotInitializedError,
  BaselineUnresolvedError,
  BASELINE_UNRESOLVED_EXIT_CODE,
} from '../errors';

describe('Errors', () => {
  describe('ThonnasError', () => {
    it('should create error with default exit code', () => {
      const error = new ThonnasError('Test error');
      
      expect(error).toBeInstanceOf(Error);
      expect(error).toBeInstanceOf(ThonnasError);
      expect(error.message).toBe('Test error');
      expect(error.exitCode).toBe(1);
      expect(error.name).toBe('ThonnasError');
    });

    it('should create error with custom exit code', () => {
      const error = new ThonnasError('Test error', 42);
      
      expect(error.exitCode).toBe(42);
    });

    it('should have stack trace', () => {
      const error = new ThonnasError('Test error');
      
      expect(error.stack).toBeDefined();
      expect(error.stack).toContain('ThonnasError');
    });
  });

  describe('NotAGitRepositoryError', () => {
    it('should create error with directory path', () => {
      const error = new NotAGitRepositoryError('/path/to/dir');
      
      expect(error).toBeInstanceOf(ThonnasError);
      expect(error.message).toContain('Not a git repository: /path/to/dir');
      expect(error.message).toContain('git init');
      expect(error.exitCode).toBe(1);
    });

    it('should create error without directory path', () => {
      const error = new NotAGitRepositoryError();
      
      expect(error.message).toContain('Not a git repository');
      expect(error.message).toContain('git init');
    });

    it('should provide actionable guidance', () => {
      const error = new NotAGitRepositoryError();
      
      expect(error.message).toContain('Initialize one with: git init');
    });
  });

  describe('DirtyWorkingDirectoryError', () => {
    it('should list uncommitted files', () => {
      const files = ['file1.ts', 'file2.ts', 'file3.ts'];
      const error = new DirtyWorkingDirectoryError(files);
      
      expect(error).toBeInstanceOf(ThonnasError);
      expect(error.message).toContain('Working directory has uncommitted changes');
      expect(error.message).toContain('file1.ts');
      expect(error.message).toContain('file2.ts');
      expect(error.message).toContain('file3.ts');
      expect(error.uncommittedFiles).toEqual(files);
    });

    it('should truncate long file lists', () => {
      const files = Array.from({ length: 20 }, (_, i) => `file${i}.ts`);
      const error = new DirtyWorkingDirectoryError(files);
      
      expect(error.message).toContain('and 10 more files');
      expect(error.uncommittedFiles).toHaveLength(20);
    });

    it('should provide actionable guidance', () => {
      const error = new DirtyWorkingDirectoryError(['file.ts']);
      
      expect(error.message).toContain('git add -A && git commit');
      expect(error.message).toContain('git stash');
    });
  });

  describe('LockExistsError', () => {
    it('should include lock information', () => {
      const lockInfo = {
        pid: 12345,
        command: 'module install',
        started_at: '2025-01-01T00:00:00.000Z',
      };
      const error = new LockExistsError(lockInfo);
      
      expect(error).toBeInstanceOf(ThonnasError);
      expect(error.message).toContain('Another thonnas operation is already in progress');
      expect(error.message).toContain('12345');
      expect(error.message).toContain('module install');
      expect(error.lockInfo).toEqual(lockInfo);
    });

    it('should provide actionable guidance', () => {
      const lockInfo = {
        pid: 12345,
        command: 'test',
        started_at: '2025-01-01T00:00:00.000Z',
      };
      const error = new LockExistsError(lockInfo);
      
      expect(error.message).toContain('kill 12345');
      expect(error.message).toContain('taskkill /PID 12345');
      expect(error.message).toContain('rm .thonnas/.lock');
    });
  });

  describe('UnsupportedNodeVersionError', () => {
    it('should include version information', () => {
      const error = new UnsupportedNodeVersionError('v16.0.0', '>= 18.0.0');
      
      expect(error).toBeInstanceOf(ThonnasError);
      expect(error.message).toContain('Unsupported Node.js version: v16.0.0');
      expect(error.message).toContain('>= 18.0.0');
    });

    it('should provide actionable guidance', () => {
      const error = new UnsupportedNodeVersionError('v16.0.0', '>= 18.0.0');
      
      expect(error.message).toContain('Please upgrade Node.js');
      expect(error.message).toContain('https://nodejs.org/');
    });
  });

  describe('RollbackFailureError', () => {
    it('should include reason', () => {
      const error = new RollbackFailureError('Disk full');
      
      expect(error).toBeInstanceOf(ThonnasError);
      expect(error.message).toContain('Failed to rollback changes: Disk full');
    });

    it('should include original error if provided', () => {
      const originalError = new Error('Original failure');
      const error = new RollbackFailureError('Rollback failed', originalError);
      
      expect(error.message).toContain('Original error: Original failure');
    });

    it('should provide actionable guidance', () => {
      const error = new RollbackFailureError('Test reason');
      
      expect(error.message).toContain('git status');
      expect(error.message).toContain('git diff');
    });
  });

  describe('RollbackAbortedError', () => {
    it('should create appropriate error message', () => {
      const error = new RollbackAbortedError();
      
      expect(error).toBeInstanceOf(ThonnasError);
      expect(error.message).toContain('Rollback aborted by user');
    });

    it('should provide actionable guidance', () => {
      const error = new RollbackAbortedError();
      
      expect(error.message).toContain('git status');
      expect(error.message).toContain('git diff');
    });
  });

  describe('NotInProjectRootError', () => {
    it('should create appropriate error message', () => {
      const error = new NotInProjectRootError();
      
      expect(error).toBeInstanceOf(ThonnasError);
      expect(error.message).toContain('Not in project root directory');
      expect(error.message).toContain('thonnas-package.json');
    });
  });

  describe('NotInitializedError', () => {
    it('should create appropriate error message', () => {
      const error = new NotInitializedError();
      
      expect(error).toBeInstanceOf(ThonnasError);
      expect(error.message).toContain('Project not initialized');
      expect(error.message).toContain('thonnas init');
    });
  });

  describe('BaselineUnresolvedError', () => {
    const cases: Array<[string, BaselineUnresolvedError, string]> = [
      ['git-unavailable', BaselineUnresolvedError.gitUnavailable('git not found'), 'git 2.24'],
      ['not-git', BaselineUnresolvedError.notGit('/x'), 'not inside a git repository'],
      ['shallow', BaselineUnresolvedError.shallow('/x'), 'git fetch --unshallow --tags'],
      ['invalid-version', BaselineUnresolvedError.invalidVersion('abc'), 'not valid semver'],
      ['no-previous-tag', BaselineUnresolvedError.noPreviousTag('1.2.3'), 'git fetch --tags'],
      ['tag-unreachable', BaselineUnresolvedError.tagUnreachable('1.0.0', 'a'.repeat(40)), 'not reachable from HEAD'],
      ['version-mismatch', BaselineUnresolvedError.versionMismatch('1.0.0', '1.0.0', '0.9.0'), '0.9.0'],
      ['ref-no-version', BaselineUnresolvedError.refNoVersion('main', 'a'.repeat(40), '(missing)'), '(missing)'],
      ['ref-not-found', BaselineUnresolvedError.refNotFound('9.9.9', ['tag tm-x-9.9.9']), 'tag tm-x-9.9.9'],
    ];

    it('uses exit code 3, distinct from ModeError (2) and generic failures (1)', () => {
      expect(BASELINE_UNRESOLVED_EXIT_CODE).toBe(3);
      for (const [, err] of cases) {
        expect(err).toBeInstanceOf(ThonnasError);
        expect(err.exitCode).toBe(3);
      }
    });

    it.each(cases)('%s: states the cause and a fix', (reason, err, expected) => {
      expect(err.reason).toBe(reason);
      expect(err.message).toContain(expected);
      expect(err.message).toContain('--no-update-set');
      expect(err.message).toContain('--prev-version');
      expect(err.message).toContain('--prev-ref');
    });

    it('no-previous-tag mentions both first release and missing tags', () => {
      const msg = BaselineUnresolvedError.noPreviousTag('1.2.3').message;
      expect(msg).toContain('first release');
      expect(msg).toContain('1.2.3');
    });

    it('ref-not-found names the value and every lookup tried', () => {
      const msg = BaselineUnresolvedError.refNotFound('1.2.3', ['tag tm-user-1.2.3', 'git ref 1.2.3']).message;
      expect(msg).toContain('"1.2.3"');
      expect(msg).toContain('tag tm-user-1.2.3');
      expect(msg).toContain('git ref 1.2.3');
      expect(msg).toContain('git fetch --tags');
    });

    it('tag-unreachable hints at a diverged local branch', () => {
      expect(BaselineUnresolvedError.tagUnreachable('1.0.0', 'a'.repeat(40)).message).toContain('diverged');
    });

    it('version-mismatch names the tag and both versions', () => {
      const msg = BaselineUnresolvedError.versionMismatch('v2.0.0', '2.0.0', '1.9.0').message;
      expect(msg).toContain('v2.0.0');
      expect(msg).toContain('2.0.0');
      expect(msg).toContain('1.9.0');
    });
  });

  describe('packageNotAtBaseline', () => {
    const err = BaselineUnresolvedError.packageNotAtBaseline('Ref "HEAD~3"', 'f69fd1fe12ba8444', 'libs/sdk-x');
    it('names the label, short commit and folder, exits 3 and lists the alternatives', () => {
      expect(err.reason).toBe('package-not-at-baseline');
      expect(err.exitCode).toBe(3);
      expect(err.message).toContain('Ref "HEAD~3" (f69fd1fe12ba)');
      expect(err.message).toContain('"libs/sdk-x"');
      expect(err.message).toContain('--prev-ref');
      expect(err.message).toContain('--no-update-set');
      expect(err.message).toContain('--prev-version');
    });
  });
});


