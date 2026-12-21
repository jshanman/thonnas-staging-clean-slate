/**
 * Lock file management to prevent concurrent CLI operations
 */

import * as fs from 'fs-extra';
import * as path from 'path';
import { LockExistsError, InstanceLockError, InstanceRegistryError } from './errors';
import { Logger } from './logger';
import { isProcessAlive } from './process-alive';
import { findThonnasProjectRoot } from './thonnas-project-root';

/** Options for an explicit-root lock (global scope). */
export interface AcquireLockOptions {
  /** Directory whose `.thonnas/.lock` is used instead of the cwd project's lock. */
  root?: string;
  /** Poll for a held lock up to this many ms before failing (explicit root only). */
  waitMs?: number;
}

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
  /** Path of the lock this process holds when acquired with an explicit root; null = derive from cwd. */
  private activeLockPath: string | null = null;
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
    // @intent Share one liveness check with the baseline sweep
    return isProcessAlive(pid);
  }

  /**
   * Check if lock file exists and is active
   * @returns LockInfo if active lock exists, null otherwise
   */
  async getActiveLock(lockPath: string = this.getLockFilePath()): Promise<LockInfo | null> {
    try {
      if (!(await fs.pathExists(lockPath))) {
        return null;
      }

      const lockData = await fs.readJson(lockPath);
      const lockInfo: LockInfo = lockData;

      // Check if process is still running
      if (this.isProcessRunning(lockInfo.pid)) {
        return lockInfo;
      }

      // Lock is stale, clean it up
      Logger.debug(`Stale lock detected for PID ${lockInfo.pid}, cleaning up`);
      await fs.remove(lockPath);
      return null;
    } catch (error) {
      // If we can't read the lock file, assume it's corrupt and remove it
      Logger.warn(`Corrupt lock file detected, removing: ${(error as Error).message}`);
      await fs.remove(lockPath).catch(() => {});
      return null;
    }
  }

  /**
   * Acquire lock for current operation
   * @param command Command being executed
   * @param transactionId Optional transaction ID
   * @throws {LockExistsError} if lock already exists
   */
  async acquireLock(command: string, transactionId?: string, options: AcquireLockOptions = {}): Promise<void> {
    if (options.root) {
      await this.acquireExplicitRootLock(command, transactionId, options.root, options.waitMs ?? 0);
      return;
    }
    this.activeLockPath = null;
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

  // @intent Take <root>/.thonnas/.lock atomically so global installs never depend on cwd
  private async acquireExplicitRootLock(
    command: string,
    transactionId: string | undefined,
    root: string,
    waitMs: number,
  ): Promise<void> {
    const lockPath = path.join(root, '.thonnas', '.lock');
    await fs.ensureDir(path.dirname(lockPath));
    const info: LockInfo = {
      pid: process.pid,
      command,
      started_at: new Date().toISOString(),
      cursor_trace_id: process.env.CURSOR_TRACE_ID,
      transaction_id: transactionId,
    };
    const deadline = Date.now() + waitMs;
    let staleRetries = 0;
    for (;;) {
      try {
        // Exclusive create: of two racing processes only one succeeds
        await fs.writeFile(lockPath, JSON.stringify(info, null, 2), { flag: 'wx' });
        break;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      }
      const holder = await this.getActiveLock(lockPath);
      if (!holder) {
        // Stale or corrupt lock was removed; retry the exclusive create. Bounded so a lock file
        // that cannot be removed (permissions, antivirus hold) fails instead of spinning.
        if (++staleRetries > 20) {
          throw new Error(`Cannot take the lock at ${lockPath}: an unreadable lock file could not be removed.`);
        }
        await new Promise((resolve) => setTimeout(resolve, 50));
        continue;
      }
      if (Date.now() >= deadline) {
        throw new LockExistsError({
          pid: holder.pid,
          command: holder.command,
          started_at: holder.started_at,
        });
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    this.currentLock = info;
    this.activeLockPath = lockPath;
    Logger.debug(`Lock acquired at ${lockPath}: PID ${info.pid}, command: ${command}`);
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
      const lockPath = this.activeLockPath ?? this.getLockFilePath();
      if (await fs.pathExists(lockPath)) {
        await fs.remove(lockPath);
        Logger.debug(`Lock released: PID ${this.currentLock.pid}`);
      }
      this.currentLock = null;
      this.activeLockPath = null;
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
      const lockPath = this.activeLockPath ?? this.getLockFilePath();
      if (fs.pathExistsSync(lockPath)) {
        fs.removeSync(lockPath);
        Logger.debug(`Lock released (sync): PID ${this.currentLock.pid}`);
      }
      this.currentLock = null;
      this.activeLockPath = null;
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


export interface MachineLockOptions {
  /** How long to wait for a live holder before giving up (default 10 s). */
  waitMs?: number;
  /** An unreadable lock file older than this is treated as abandoned (default 30 s). */
  staleMs?: number;
  /** Retry interval while waiting (default 50 ms). */
  pollMs?: number;
}

interface MachineLockHolder {
  pid: number;
  started_at?: string;
}

async function readMachineLockHolder(lockPath: string): Promise<MachineLockHolder | null> {
  try {
    const parsed = await fs.readJson(lockPath);
    return typeof parsed?.pid === 'number' ? { pid: parsed.pid, started_at: parsed.started_at } : null;
  } catch {
    return null;
  }
}

/**
 * Remove a lock judged abandoned. Several waiters usually notice at once, and "re-read then remove" is not
 * enough: one removes it and takes the lock, another (still holding the old reading) then removes the NEW
 * lock. A guard directory (mkdir is atomic) lets one waiter at a time re-check and break; a waiter that
 * arrives later sees a different holder and leaves it alone. Returns false when another waiter is breaking.
 */
async function breakAbandonedLock(
  lockPath: string,
  holder: MachineLockHolder | null,
  staleMs: number,
): Promise<boolean> {
  const guard = `${lockPath}.breaking`;
  try {
    await fs.mkdir(guard);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    // A breaker that died inside the guard must not block everyone forever
    const stat = await fs.stat(guard).catch(() => null);
    if (stat && Date.now() - stat.mtimeMs > staleMs) await fs.remove(guard).catch(() => undefined);
    return false;
  }
  try {
    const latest = await readMachineLockHolder(lockPath);
    const unchanged = holder
      ? !!latest && latest.pid === holder.pid && latest.started_at === holder.started_at
      : latest === null;
    if (unchanged) {
      Logger.warn(`Breaking abandoned lock ${lockPath}${holder ? ` (PID ${holder.pid} is not running)` : ''}`);
      await fs.remove(lockPath).catch(() => undefined);
    }
  } finally {
    await fs.remove(guard).catch(() => undefined);
  }
  return true;
}

/**
 * Run `fn` while holding a machine-wide lock file (outside any project, unlike LockManager).
 * A lock whose owner process is dead, or an unreadable one older than `staleMs`, is broken. Waiting
 * on a live holder gives up after `waitMs` with InstanceLockError. The lock is released in `finally`
 * and only if it is still ours.
 *
 * @usecase LocalInstanceIsolation
 */
// @intent Serialize read-modify-write of machine-wide state across processes, composing the shared pid liveness check
export async function withMachineLock<T>(
  lockPath: string,
  fn: () => Promise<T>,
  options: MachineLockOptions = {},
): Promise<T> {
  const waitMs = options.waitMs ?? 10_000;
  const staleMs = options.staleMs ?? 30_000;
  const pollMs = options.pollMs ?? 50;
  const deadline = Date.now() + waitMs;
  const mine: MachineLockHolder = { pid: process.pid, started_at: new Date().toISOString() };

  // An unusable directory (read-only home, permissions, a file in the way) is reported as a registry problem,
  // so callers that must keep working can treat it like an unreadable registry instead of a crash
  const couldNotLock = (error: unknown) =>
    new InstanceRegistryError(lockPath, `could not be locked (${(error as NodeJS.ErrnoException).code ?? (error as Error).message})`);
  try {
    await fs.ensureDir(path.dirname(lockPath));
  } catch (error) {
    throw couldNotLock(error);
  }
  for (;;) {
    try {
      await fs.writeFile(lockPath, JSON.stringify(mine), { flag: 'wx' });
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw couldNotLock(error);
    }

    const holder = await readMachineLockHolder(lockPath);
    let abandoned = false;
    if (holder) {
      abandoned = !isProcessAlive(holder.pid);
    } else {
      // Unreadable: either being written right now or left behind; only the age tells them apart
      try {
        abandoned = Date.now() - (await fs.stat(lockPath)).mtimeMs > staleMs;
      } catch {
        continue; // vanished between checks: retry immediately
      }
    }
    if (abandoned && (await breakAbandonedLock(lockPath, holder, staleMs))) {
      continue;
    }
    if (Date.now() >= deadline) {
      throw new InstanceLockError(lockPath, holder ?? undefined);
    }
    await new Promise((resolve) => setTimeout(resolve, pollMs));
  }

  try {
    return await fn();
  } finally {
    const current = await readMachineLockHolder(lockPath);
    if (current && current.pid === mine.pid && current.started_at === mine.started_at) {
      await fs.remove(lockPath).catch(() => undefined);
    }
  }
}

