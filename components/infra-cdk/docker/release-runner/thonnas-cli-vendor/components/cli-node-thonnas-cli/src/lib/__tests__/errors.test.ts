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
});


