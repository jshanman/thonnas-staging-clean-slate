/**
 * Tests for Lock Manager
 */

import { LockManager, LockInfo } from '../lock-manager';
import { LockExistsError } from '../errors';
import * as fs from 'fs-extra';
import * as path from 'path';

// Mock fs-extra
jest.mock('fs-extra');

const mockedFs = fs as jest.Mocked<typeof fs> & {
  pathExists: jest.MockedFunction<(path: string) => Promise<boolean>>;
  readJson: jest.MockedFunction<(file: string) => Promise<any>>;
  remove: jest.MockedFunction<(path: string) => Promise<void>>;
  ensureDir: jest.MockedFunction<(path: string) => Promise<void>>;
  writeJson: jest.MockedFunction<(file: string, object: any, options?: any) => Promise<void>>;
  pathExistsSync: jest.MockedFunction<(path: string) => boolean>;
  removeSync: jest.MockedFunction<(path: string) => void>;
};

describe('LockManager', () => {
  const testLockPath = path.join(process.cwd(), '.thonnas', '.lock');

  beforeEach(() => {
    jest.clearAllMocks();
    LockManager.setLockFilePath(testLockPath);
    // Reset lock state
    (LockManager as any).currentLock = null;
  });

  describe('isProcessRunning', () => {
    it('should return true for running process', () => {
      const isRunning = LockManager.isProcessRunning(process.pid);
      
      expect(isRunning).toBe(true);
    });

    it('should return false for non-existent process', () => {
      // Use a very high PID that likely doesn't exist
      const isRunning = LockManager.isProcessRunning(9999999);
      
      expect(isRunning).toBe(false);
    });

    it('should return true when process exists but no permission', () => {
      const killSpy = jest.spyOn(process, 'kill').mockImplementation(() => {
        const error: any = new Error('EPERM');
        error.code = 'EPERM';
        throw error;
      });

      const isRunning = LockManager.isProcessRunning(12345);
      
      expect(isRunning).toBe(true);
      
      killSpy.mockRestore();
    });
  });

  describe('getActiveLock', () => {
    it('should return null when no lock file exists', async () => {
      mockedFs.pathExists.mockResolvedValueOnce(false);

      const lock = await LockManager.getActiveLock();

      expect(lock).toBeNull();
    });

    it('should return lock info when active lock exists', async () => {
      const lockInfo: LockInfo = {
        pid: process.pid,
        command: 'test',
        started_at: new Date().toISOString(),
      };

      mockedFs.pathExists.mockResolvedValueOnce(true);
      mockedFs.readJson.mockResolvedValueOnce(lockInfo);

      const lock = await LockManager.getActiveLock();

      expect(lock).toEqual(lockInfo);
    });

    it('should clean up stale lock', async () => {
      const staleLock: LockInfo = {
        pid: 9999999, // Non-existent process
        command: 'test',
        started_at: new Date().toISOString(),
      };

      mockedFs.pathExists.mockResolvedValueOnce(true);
      mockedFs.readJson.mockResolvedValueOnce(staleLock);
      mockedFs.remove.mockResolvedValueOnce(undefined);

      const lock = await LockManager.getActiveLock();

      expect(lock).toBeNull();
      expect(mockedFs.remove).toHaveBeenCalledWith(testLockPath);
    });

    it('should handle corrupt lock file', async () => {
      mockedFs.pathExists.mockResolvedValueOnce(true);
      mockedFs.readJson.mockRejectedValueOnce(new Error('Invalid JSON'));
      mockedFs.remove.mockResolvedValueOnce(undefined);

      const lock = await LockManager.getActiveLock();

      expect(lock).toBeNull();
      expect(mockedFs.remove).toHaveBeenCalledWith(testLockPath);
    });
  });

  describe('acquireLock', () => {
    it('should create lock file with process info', async () => {
      mockedFs.pathExists.mockResolvedValueOnce(false); // No existing lock
      mockedFs.ensureDir.mockResolvedValueOnce(undefined);
      mockedFs.writeJson.mockResolvedValueOnce(undefined);

      await LockManager.acquireLock('test-command');

      expect(mockedFs.ensureDir).toHaveBeenCalled();
      expect(mockedFs.writeJson).toHaveBeenCalledWith(
        testLockPath,
        expect.objectContaining({
          pid: process.pid,
          command: 'test-command',
        }),
        { spaces: 2 }
      );
    });

    it('should include transaction ID when provided', async () => {
      mockedFs.pathExists.mockResolvedValueOnce(false);
      mockedFs.ensureDir.mockResolvedValueOnce(undefined);
      mockedFs.writeJson.mockResolvedValueOnce(undefined);

      await LockManager.acquireLock('test', 'txn-123');

      expect(mockedFs.writeJson).toHaveBeenCalledWith(
        testLockPath,
        expect.objectContaining({
          transaction_id: 'txn-123',
        }),
        { spaces: 2 }
      );
    });

    it('should include CURSOR_TRACE_ID when available', async () => {
      process.env.CURSOR_TRACE_ID = 'cursor-trace-123';
      
      mockedFs.pathExists.mockResolvedValueOnce(false);
      mockedFs.ensureDir.mockResolvedValueOnce(undefined);
      mockedFs.writeJson.mockResolvedValueOnce(undefined);

      await LockManager.acquireLock('test');

      expect(mockedFs.writeJson).toHaveBeenCalledWith(
        testLockPath,
        expect.objectContaining({
          cursor_trace_id: 'cursor-trace-123',
        }),
        { spaces: 2 }
      );

      delete process.env.CURSOR_TRACE_ID;
    });

    it('should throw LockExistsError when active lock exists', async () => {
      const existingLock: LockInfo = {
        pid: process.pid,
        command: 'existing-command',
        started_at: new Date().toISOString(),
      };

      mockedFs.pathExists.mockResolvedValueOnce(true);
      mockedFs.readJson.mockResolvedValueOnce(existingLock);

      await expect(LockManager.acquireLock('new-command')).rejects.toThrow(LockExistsError);
    });

    it('should acquire lock after cleaning up stale lock', async () => {
      const staleLock: LockInfo = {
        pid: 9999999,
        command: 'stale',
        started_at: new Date().toISOString(),
      };

      // First call for getActiveLock
      mockedFs.pathExists.mockResolvedValueOnce(true);
      mockedFs.readJson.mockResolvedValueOnce(staleLock);
      mockedFs.remove.mockResolvedValueOnce(undefined);

      // Second call for acquireLock
      mockedFs.ensureDir.mockResolvedValueOnce(undefined);
      mockedFs.writeJson.mockResolvedValueOnce(undefined);

      await LockManager.acquireLock('new-command');

      expect(mockedFs.writeJson).toHaveBeenCalled();
    });
  });

  describe('releaseLock', () => {
    it('should remove lock file', async () => {
      // Set up lock first
      (LockManager as any).currentLock = {
        pid: process.pid,
        command: 'test',
        started_at: new Date().toISOString(),
      };

      mockedFs.pathExists.mockResolvedValueOnce(true);
      mockedFs.remove.mockResolvedValueOnce(undefined);

      await LockManager.releaseLock();

      expect(mockedFs.remove).toHaveBeenCalledWith(testLockPath);
      expect(LockManager.hasLock()).toBe(false);
    });

    it('should do nothing if no lock held', async () => {
      await LockManager.releaseLock();

      expect(mockedFs.remove).not.toHaveBeenCalled();
    });

    it('should handle lock file removal failure gracefully', async () => {
      (LockManager as any).currentLock = {
        pid: process.pid,
        command: 'test',
        started_at: new Date().toISOString(),
      };

      mockedFs.pathExists.mockResolvedValueOnce(true);
      mockedFs.remove.mockRejectedValueOnce(new Error('Permission denied'));

      // Should not throw
      await expect(LockManager.releaseLock()).resolves.toBeUndefined();
    });
  });

  describe('releaseLockSync', () => {
    it('should remove lock file synchronously', () => {
      (LockManager as any).currentLock = {
        pid: process.pid,
        command: 'test',
        started_at: new Date().toISOString(),
      };

      mockedFs.pathExistsSync.mockReturnValueOnce(true);
      mockedFs.removeSync.mockReturnValueOnce(undefined);

      LockManager.releaseLockSync();

      expect(mockedFs.removeSync).toHaveBeenCalledWith(testLockPath);
      expect(LockManager.hasLock()).toBe(false);
    });

    it('should do nothing if no lock held', () => {
      LockManager.releaseLockSync();

      expect(mockedFs.removeSync).not.toHaveBeenCalled();
    });

    it('should not throw on failure', () => {
      (LockManager as any).currentLock = {
        pid: process.pid,
        command: 'test',
        started_at: new Date().toISOString(),
      };

      mockedFs.pathExistsSync.mockReturnValueOnce(true);
      mockedFs.removeSync.mockImplementation(() => {
        throw new Error('Permission denied');
      });

      // Should not throw
      expect(() => LockManager.releaseLockSync()).not.toThrow();
    });
  });

  describe('hasLock', () => {
    it('should return false initially', () => {
      expect(LockManager.hasLock()).toBe(false);
    });

    it('should return true after acquiring lock', async () => {
      mockedFs.pathExists.mockResolvedValueOnce(false);
      mockedFs.ensureDir.mockResolvedValueOnce(undefined);
      mockedFs.writeJson.mockResolvedValueOnce(undefined);

      await LockManager.acquireLock('test');

      expect(LockManager.hasLock()).toBe(true);
    });

    it('should return false after releasing lock', async () => {
      (LockManager as any).currentLock = {
        pid: process.pid,
        command: 'test',
        started_at: new Date().toISOString(),
      };

      mockedFs.pathExists.mockResolvedValueOnce(true);
      mockedFs.remove.mockResolvedValueOnce(undefined);

      await LockManager.releaseLock();

      expect(LockManager.hasLock()).toBe(false);
    });
  });

  describe('getCurrentLock', () => {
    it('should return null when no lock held', () => {
      expect(LockManager.getCurrentLock()).toBeNull();
    });

    it('should return lock info when lock is held', async () => {
      mockedFs.pathExists.mockResolvedValueOnce(false);
      mockedFs.ensureDir.mockResolvedValueOnce(undefined);
      mockedFs.writeJson.mockResolvedValueOnce(undefined);

      await LockManager.acquireLock('test-command', 'txn-123');

      const lockInfo = LockManager.getCurrentLock();

      expect(lockInfo).toMatchObject({
        pid: process.pid,
        command: 'test-command',
        transaction_id: 'txn-123',
      });
    });
  });

  describe('getLockFilePath', () => {
    it('should return lock file path', () => {
      const lockPath = LockManager.getLockFilePath();
      
      expect(lockPath).toBe(testLockPath);
    });
  });
});


