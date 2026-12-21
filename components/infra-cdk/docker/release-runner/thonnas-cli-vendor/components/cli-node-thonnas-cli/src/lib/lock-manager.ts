/**
 * Lock file management to prevent concurrent CLI operations
 */

import * as fs from 'fs-extra';
import * as path from 'path';
import { LockExistsError } from './errors';
import { Logger } from './logger';
import { findThonnasProjectRoot } from './thonnas-project-root';

export interface LockInfo {
  pid: number;
  command: string;
  started_at: string;
  cursor_trace_id?: string;
  transaction_id?: string;
}

class LockManagerClass {
  private lockFilePathOverride: string | null = null;
  private currentLock: LockInfo | null = null;
  private exitHandlersRegistered: boolean = false;

  /**
   * Pin lock file path (useful for testing)
   */
  setLockFilePath(filePath: string): void {
    this.lockFilePathOverride = filePath;
  }

  /**
   * Clear a test pin so the next acquire uses the project-root lock path
   */
  clearLockFilePathOverride(): void {
    this.lockFilePathOverride = null;
  }

  /**
   * Project-scoped lock: one .thonnas/.lock at the Thonnas project root
   */
  getLockFilePath(): string {
    if (this.lockFilePathOverride) {
      return this.lockFilePathOverride;
    }
    // @intent Serialize CLI ops per project, not per accidental cwd
    return path.join(findThonnasProjectRoot(process.cwd()), '.thonnas', '.lock');
  }

  /**
   * Check if a process is running (cross-platform)
   * @param pid Process ID to check
   * @returns true if process is running
   */
  isProcessRunning(pid: number): boolean {
    try {
      // On Unix-like systems, signal 0 checks if process exists without sending a signal
      // On Windows, this also works but may have different behavior
      process.kill(pid, 0);
      return true;
    } catch (error: any) {
      // ESRCH means process doesn't exist
      // EPERM means process exists but we don't have permission (still running)
      if (error.code === 'EPERM') {
        return true;
      }
      return false;
    }
  }

  /**
   * Check if lock file exists and is active
   * @returns LockInfo if active lock exists, null otherwise
   */
  async getActiveLock(): Promise<LockInfo | null> {
    try {
      if (!(await fs.pathExists(this.getLockFilePath()))) {
        return null;
      }

      const lockData = await fs.readJson(this.getLockFilePath());
      const lockInfo: LockInfo = lockData;

      // Check if process is still running
      if (this.isProcessRunning(lockInfo.pid)) {
        return lockInfo;
      }

      // Lock is stale, clean it up
      Logger.debug(`Stale lock detected for PID ${lockInfo.pid}, cleaning up`);
      await fs.remove(this.getLockFilePath());
      return null;
    } catch (error) {
      // If we can't read the lock file, assume it's corrupt and remove it
      Logger.warn(`Corrupt lock file detected, removing: ${(error as Error).message}`);
      await fs.remove(this.getLockFilePath()).catch(() => {});
      return null;
    }
  }

  /**
   * Acquire lock for current operation
   * @param command Command being executed
   * @param transactionId Optional transaction ID
   * @throws {LockExistsError} if lock already exists
   */
  async acquireLock(command: string, transactionId?: string): Promise<void> {
    // Check for existing active lock
    const existingLock = await this.getActiveLock();
    if (existingLock) {
      throw new LockExistsError({
        pid: existingLock.pid,
        command: existingLock.command,
        started_at: existingLock.started_at,
      });
    }

    // Create lock info
    this.currentLock = {
      pid: process.pid,
      command,
      started_at: new Date().toISOString(),
      cursor_trace_id: process.env.CURSOR_TRACE_ID,
      transaction_id: transactionId,
    };

    // Ensure .thonnas directory exists
    await fs.ensureDir(path.dirname(this.getLockFilePath()));

    // Write lock file
    await fs.writeJson(this.getLockFilePath(), this.currentLock, { spaces: 2 });
    Logger.debug(`Lock acquired: PID ${this.currentLock.pid}, command: ${command}`);

    // Register exit handlers to clean up lock
    this.registerExitHandlers();
  }

  /**
   * Release lock (async)
   */
  async releaseLock(): Promise<void> {
    if (!this.currentLock) {
      return;
    }

    try {
      if (await fs.pathExists(this.getLockFilePath())) {
        await fs.remove(this.getLockFilePath());
        Logger.debug(`Lock released: PID ${this.currentLock.pid}`);
      }
      this.currentLock = null;
    } catch (error) {
      Logger.warn(`Failed to release lock: ${(error as Error).message}`);
    }
  }

  /**
   * Release lock (synchronous, for exit handlers)
   */
  releaseLockSync(): void {
    if (!this.currentLock) {
      return;
    }

    try {
      if (fs.pathExistsSync(this.getLockFilePath())) {
        fs.removeSync(this.getLockFilePath());
        Logger.debug(`Lock released (sync): PID ${this.currentLock.pid}`);
      }
      this.currentLock = null;
    } catch (error) {
      // Silent fail in exit handler
    }
  }

  /**
   * Register exit handlers to clean up lock on process exit
   */
  private registerExitHandlers(): void {
    if (this.exitHandlersRegistered) {
      return;
    }

    // Normal exit
    process.on('exit', () => {
      this.releaseLockSync();
    });

    // SIGINT (Ctrl+C)
    process.on('SIGINT', () => {
      this.releaseLockSync();
      process.exit(130); // Standard exit code for SIGINT
    });

    // SIGTERM
    process.on('SIGTERM', () => {
      this.releaseLockSync();
      process.exit(143); // Standard exit code for SIGTERM
    });

    // Uncaught exception
    process.on('uncaughtException', (error) => {
      Logger.error(`Uncaught exception: ${error.message}`);
      if (Logger.getLevel() === 4) {
        console.error(error.stack);
      }
      this.releaseLockSync();
      process.exit(1);
    });

    // Unhandled promise rejection
    process.on('unhandledRejection', (reason, promise) => {
      Logger.error(`Unhandled rejection: ${reason}`);
      this.releaseLockSync();
      process.exit(1);
    });

    this.exitHandlersRegistered = true;
    Logger.debug('Exit handlers registered for lock cleanup');
  }

  /**
   * Check if we currently hold a lock
   */
  hasLock(): boolean {
    return this.currentLock !== null;
  }

  /**
   * Get current lock info
   */
  getCurrentLock(): LockInfo | null {
    return this.currentLock;
  }
}

// Export singleton instance
export const LockManager = new LockManagerClass();


