/**
 * Base class for all CLI commands with pre-flight checks
 */

import { GitValidator } from './git-validator';
import { LockManager } from './lock-manager';
import { Logger } from './logger';
import { UnsupportedNodeVersionError, AiNotReadyError } from './errors';
import { GlobalOptions } from './types';
import { TransactionManager } from './transaction-manager';
import {
  applyGlobalLogLevel,
  applyGlobalOutputOptions,
  resetDidEmitJson,
} from './cli-output-options';
import { MIN_NODE_VERSION } from './min-node-version';
import { isAiReady } from './ai-provider-host/ai-ready';

export interface PreflightOptions {
  requiresGitRepo?: boolean; // Default true - check if in git repository
  requiresCleanGit: boolean;
  /** When true, allow uncommitted changes that are only init-created files (option a: init-only dirty) */
  allowInitOnlyDirty?: boolean;
  requiresLock: boolean;
  checkNodeVersion: boolean;
  /**
   * When true, require a bootstrapped AI provider (.thonnas/ai-ready.json).
   * Opt-in (default false): the sentinel is produced by `thonnas init` (Phase 4),
   * so enabling by default would block non-init commands before init can run.
   */
  requiresAiReady?: boolean;
  /** Take the lock at `<lockRoot>/.thonnas/.lock` instead of the cwd project lock (global scope). */
  lockRoot?: string;
  /** With `lockRoot`: wait up to this many ms for a held lock before failing. */
  lockWaitMs?: number;
}

export abstract class CommandBase {
  protected options: GlobalOptions;
  /** True only when this instance acquired the process lock (nested commands must not release a parent lock). */
  private acquiredProcessLock = false;

  constructor(options: GlobalOptions) {
    this.options = options ?? {};
    resetDidEmitJson();
    // @intent Apply log level before command work (parse() post-hook is too late)
    applyGlobalLogLevel({
      debug: this.options.debug,
      verbose: this.options.verbose,
      quiet: this.options.quiet,
    });
    applyGlobalOutputOptions({ json: this.options.json, quiet: this.options.quiet });
  }

  /**
   * Get the command name (for logging and lock management)
   */
  abstract getCommandName(): string;

  /**
   * Get transaction ID for this command execution
   */
  abstract getTransactionId(): string;

  /**
   * Execute the command (implemented by subclasses)
   */
  abstract execute(...args: any[]): Promise<void>;

  /**
   * Run pre-flight checks before command execution
   * @param options Pre-flight check options
   */
  protected async runPreflightChecks(options: Partial<PreflightOptions> = {}): Promise<void> {
    const {
      requiresGitRepo = true, // Default true for backward compatibility
      requiresCleanGit = true,
      allowInitOnlyDirty = false,
      requiresLock = true,
      checkNodeVersion = true,
      requiresAiReady = false, // Opt-in; sentinel is produced by `thonnas init`
      lockRoot,
      lockWaitMs,
    } = options;

    Logger.verbose('Running pre-flight checks...');

    // Check 1: Acquire lock FIRST (if required)
    // This prevents concurrent operations from interfering with each other
    // and ensures the second process fails immediately with "lock held" error
    // rather than failing later with "dirty git" error after files are modified
    if (requiresLock && !this.options.force) {
      // @intent Global-scope commands lock under the global root, never the cwd project
      if (lockRoot) {
        await LockManager.acquireLock(this.getCommandName(), this.getTransactionId(), {
          root: lockRoot,
          waitMs: lockWaitMs,
        });
      } else {
        await LockManager.acquireLock(this.getCommandName(), this.getTransactionId());
      }
      this.acquiredProcessLock = true;
      Logger.verbose('✓ Lock acquired');
    }

    // Check 2: Node.js version
    if (checkNodeVersion && !this.options.force) {
      this.checkNodeVersion();
      Logger.verbose('✓ Node.js version check passed');
    }

    // Check 3: Git repository (if required and not forced)
    // Note: Some commands (like init) skip this and do custom git validation
    if (requiresGitRepo && !this.options.force) {
      GitValidator.ensureGitRepository();
      Logger.verbose('✓ Git repository check passed');
    }

    // Check 4: Clean working directory (if required)
    if (requiresCleanGit && !this.options.force) {
      GitValidator.ensureCleanWorkingDirectory({ allowInitOnlyDirty });
      Logger.verbose('✓ Clean working directory check passed');
    }

    // Check 5: AI provider readiness (opt-in)
    // Non-init commands that need AI must declare requiresAiReady. The sentinel is
    // written by `thonnas init`, which is exempt (it does not opt in).
    // @intent Block opted-in commands when no bootstrapped AI provider is ready
    if (requiresAiReady && !this.options.force) {
      if (!isAiReady(process.cwd())) {
        throw new AiNotReadyError();
      }
      Logger.verbose('✓ AI provider readiness check passed');
    }

    if (this.options.force) {
      Logger.warn('⚠️  Safety checks bypassed with --force flag');
    }

    Logger.verbose('All pre-flight checks passed\n');
  }

  /**
   * Check if Node.js version meets minimum requirement
   * @throws {UnsupportedNodeVersionError} if version is too old
   */
  protected checkNodeVersion(): void {
    const currentVersion = process.version; // e.g., "v22.12.0"
    if (!this.isNodeVersionSupported(currentVersion, MIN_NODE_VERSION)) {
      throw new UnsupportedNodeVersionError(currentVersion, `>= ${MIN_NODE_VERSION}`);
    }
  }

  /**
   * Compare Node.js versions
   * @param current Current version (e.g., "v22.12.0")
   * @param required Required version (e.g., "22.0.0")
   * @returns true if current version meets requirement
   */
  protected isNodeVersionSupported(current: string, required: string): boolean {
    // Remove 'v' prefix if present
    const currentClean = current.startsWith('v') ? current.substring(1) : current;
    const requiredClean = required.startsWith('v') ? required.substring(1) : required;

    const currentParts = currentClean.split('.').map(Number);
    const requiredParts = requiredClean.split('.').map(Number);

    // Compare major version
    if (currentParts[0] > requiredParts[0]) return true;
    if (currentParts[0] < requiredParts[0]) return false;

    // Compare minor version
    if (currentParts[1] > requiredParts[1]) return true;
    if (currentParts[1] < requiredParts[1]) return false;

    // Compare patch version
    if (currentParts[2] >= requiredParts[2]) return true;

    return false;
  }

  /**
   * Clean up resources (release lock, etc.)
   */
  protected async cleanup(): Promise<void> {
    if (this.acquiredProcessLock) {
      await LockManager.releaseLock();
      this.acquiredProcessLock = false;
      Logger.debug('Lock released during cleanup');
    }
  }

  /**
   * Helper to wrap command logic inside a transaction.
   */
  // @intent Centralize transaction lifecycle (begin → handler → commit/rollback)
  protected async runWithTransaction<T>(
    handler: (transaction: TransactionManager) => Promise<T>
  ): Promise<T> {
    const transaction = new TransactionManager({
      transactionId: this.getTransactionId(),
      command: this.getCommandName(),
      projectRoot: process.cwd(),
      dryRun: Boolean(this.options.dryRun),
    });

    await transaction.begin();

    try {
      const result = await handler(transaction);
      await transaction.commit();
      return result;
    } catch (error) {
      await transaction.rollback(error as Error);
      throw error;
    }
  }
}


