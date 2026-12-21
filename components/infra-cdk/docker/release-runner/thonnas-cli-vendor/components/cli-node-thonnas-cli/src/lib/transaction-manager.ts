import * as fs from 'fs-extra';
import * as path from 'path';
import { execSync, execFileSync } from 'child_process';
import { Logger } from './logger';
import { OperationRecord, OperationTracker } from './operation-tracker';
import { RollbackStrategy } from './rollback-strategy';
import { GitValidator } from './git-validator';
import { LockManager } from './lock-manager';

export interface TransactionLog {
  transaction_id: string;
  command: string;
  started_at: string;
  completed_at?: string;
  status: 'in_progress' | 'completed' | 'rolled_back';
  git_state: {
    initial_commit?: string;
    branch?: string;
    was_clean?: boolean;
  };
  dry_run: boolean;
  operations: OperationRecord[];
  rollback?: {
    error?: string;
    preserved_files?: string[];
    cli_overlap_files?: string[];
    stash_ref?: string;
    stash_kept?: boolean;
    failures?: string[];
  };
}

interface TransactionOptions {
  projectRoot?: string;
  dryRun?: boolean;
  transactionId: string;
  command: string;
}

/**
 * Coordinates CLI transactions by tracking operations, writing logs,
 * and performing git-based rollback when failures occur.
 */
export class TransactionManager {
  private readonly options: TransactionOptions;
  private readonly tracker: OperationTracker;
  private readonly projectRoot: string;
  private readonly logDir: string;
  private readonly logPath: string;
  private started = false;
  /** Precise, human-readable summary for this transaction's git commit; overrides the generic command label. */
  private commitSummary?: string;

  constructor(options: TransactionOptions) {
    this.options = options;
    this.projectRoot = options.projectRoot || process.cwd();
    this.tracker = new OperationTracker();
    this.logDir = path.join(this.projectRoot, '.thonnas', 'transactions');
    this.logPath = path.join(this.logDir, `${options.transactionId}.json`);
  }

  /**
   * Begin transaction by capturing git state and writing initial log.
   */
  // @intent Capture git metadata up-front for auditing and rollback
  async begin(): Promise<void> {
    if (this.started) {
      return;
    }

    await fs.ensureDir(this.logDir);

    const gitState = this.captureGitState();
    const log: TransactionLog = {
      transaction_id: this.options.transactionId,
      command: this.options.command,
      started_at: new Date().toISOString(),
      status: 'in_progress',
      git_state: gitState,
      dry_run: Boolean(this.options.dryRun),
      operations: [],
    };

    await fs.writeJson(this.logPath, log, { spaces: 2 });
    this.started = true;

    if (this.options.dryRun) {
      Logger.warn('🟡 DRY RUN: No changes will be committed. Recording operations only.');
    }
  }

  /**
   * Record an operation. Executes handler unless dry run mode is active.
   */
  // @intent Centralize operation execution to enforce dry-run semantics
  async recordOperation<T>(
    operation: Omit<OperationRecord, 'status' | 'timestamp'>,
    handler?: () => Promise<T>
  ): Promise<T | undefined> {
    const entry: OperationRecord = {
      ...operation,
      status: this.options.dryRun ? 'skipped' : 'pending',
      timestamp: new Date().toISOString(),
      dryRun: Boolean(this.options.dryRun),
    };

    this.tracker.addOperation(entry);
    await this.persistLog();

    if (this.options.dryRun || !handler) {
      return undefined;
    }

    try {
      const result = await handler();
      entry.status = 'completed';
      await this.persistLog();
      return result;
    } catch (error) {
      entry.status = 'failed';
      entry.error = (error as Error).message;
      await this.persistLog();
      throw error;
    }
  }

  /**
   * Supply a precise summary of what this transaction actually did (e.g. the exact
   * package@version installed), used as the git commit headline instead of the generic
   * command-name label. Call once the real outcome is known, before commit() runs -- harmless to
   * call even when nothing ends up installed, since commit() skips creating a commit entirely when
   * there's nothing staged.
   */
  setCommitSummary(summary: string): void {
    this.commitSummary = summary;
  }

  /**
   * Manually track CLI-modified files when operations cannot pass file lists.
   */
  // @intent Allow modules to provide additional file hints for stash comparison
  trackCliFiles(files: string[]): void {
    this.tracker.addCliFiles(files);
  }

  /**
   * Commit transaction and optionally create a git commit in non dry-run mode.
   */
  // @intent Finalize transaction log and ensure backup cleanup is scheduled
  async commit(): Promise<void> {
    const log = await this.readLog();
    log.status = 'completed';
    log.completed_at = new Date().toISOString();
    log.operations = this.tracker.getOperations();
    await fs.writeJson(this.logPath, log, { spaces: 2 });

    if (!this.options.dryRun) {
      this.gitCommit(log.command, this.tracker.getCliModifiedFiles());
      this.scheduleBackupCleanup();
    } else {
      Logger.info('Dry run completed. No git commit created.');
    }

    await LockManager.releaseLock();
  }

  /**
   * Rollback transaction using smart stash strategy.
   */
  // @intent Use RollbackStrategy to keep user edits while removing CLI changes
  async rollback(error: Error): Promise<void> {
    Logger.error(`Transaction ${this.options.transactionId} failed: ${error.message}`);

    const strategy = new RollbackStrategy({
      projectRoot: this.projectRoot,
      cliModifiedFiles: this.tracker.getCliModifiedFiles(),
    });

    const result = await strategy.execute(this.options.transactionId);
    const log = await this.readLog();
    log.status = 'rolled_back';
    log.completed_at = new Date().toISOString();
    log.operations = this.tracker.getOperations();
    log.rollback = {
      error: error.message,
      preserved_files: result.preservedFiles,
      cli_overlap_files: result.cliOverlapFiles,
      stash_ref: result.stashRef,
      stash_kept: result.stashKept,
      failures: result.concurrentRestoreFailures,
    };

    await fs.writeJson(this.logPath, log, { spaces: 2 });
    await LockManager.releaseLock();
  }

  private captureGitState() {
    try {
      const gitState = {
        initial_commit: GitValidator.getCurrentCommit(),
        branch: GitValidator.getCurrentBranch(),
        was_clean: true,
      };

      const status = execSync('git status --porcelain', {
        cwd: this.projectRoot,
        encoding: 'utf-8',
        stdio: ['pipe', 'pipe', 'pipe'],
      });

      gitState.was_clean = status.trim().length === 0;
      return gitState;
    } catch (error) {
      Logger.warn(`Unable to capture full git state: ${(error as Error).message}`);
      return {
        was_clean: false,
      };
    }
  }

  // @intent Only commit when the transaction actually changed something -- e.g. `component
  // install` on an already-installed package returns early with nothing touched, and previously
  // still produced an empty, pointless commit every time it re-ran. Also use execFileSync (argv
  // array, no shell) rather than an interpolated shell string for the commit itself: commitSummary
  // can carry a package name from the registry, which must never be interpreted as shell syntax.
  //
  // Stage exactly this transaction's own tracked files (never `git add -A`): a blanket add also
  // stages *any* unrelated dirty state already sitting in the working tree -- another process's
  // in-progress edits, a concurrent session in a shared worktree, an unrelated file someone was
  // mid-editing -- and commits it under this transaction's message, misattributing it entirely.
  // (Caught this happening for real: a concurrent `component install` in a shared worktree swept
  // up unrelated uncommitted source changes into its own commit.) cliModifiedFiles is the same
  // list RollbackStrategy already trusts to distinguish CLI-authored changes from concurrent
  // ones; an empty list means we truly don't know what changed, so skip rather than guess with -A.
  private gitCommit(command: string, cliModifiedFiles: Set<string>) {
    try {
      const files = [...cliModifiedFiles].filter(Boolean);
      if (files.length === 0) {
        Logger.verbose(
          `Transaction ${this.options.transactionId} recorded no file paths; skipping git commit ` +
            '(refusing to fall back to a blanket "git add -A").',
        );
        return;
      }

      execFileSync('git', ['add', '--', ...files], { cwd: this.projectRoot, stdio: 'ignore' });

      const staged = execSync('git diff --cached --name-only', {
        cwd: this.projectRoot,
        encoding: 'utf-8',
        stdio: ['pipe', 'pipe', 'pipe'],
      }).trim();
      if (!staged) {
        Logger.verbose(`Transaction ${this.options.transactionId} made no changes; skipping git commit.`);
        return;
      }

      const summary = this.commitSummary ?? command;
      execFileSync(
        'git',
        ['commit', '-m', `thonnas: ${summary}\n\nTransaction: ${this.options.transactionId}`],
        { cwd: this.projectRoot, stdio: 'ignore' },
      );
      Logger.success(`Git commit created for transaction ${this.options.transactionId}`);
    } catch (error) {
      Logger.warn(`Failed to create git commit: ${(error as Error).message}`);
    }
  }

  private async persistLog(): Promise<void> {
    if (!(await fs.pathExists(this.logPath))) {
      return;
    }

    const log = await this.readLog();
    log.operations = this.tracker.getOperations();
    await fs.writeJson(this.logPath, log, { spaces: 2 });
  }

  private async readLog(): Promise<TransactionLog> {
    if (!(await fs.pathExists(this.logPath))) {
      throw new Error(`Transaction log missing at ${this.logPath}`);
    }
    return fs.readJson(this.logPath);
  }

  private scheduleBackupCleanup(): void {
    const cleanupMarker = path.join(
      this.projectRoot,
      '.thonnas',
      'backups',
      'cleanup-queue.json'
    );

    // @intent Track backup directories for external cleanup cron (24h retention)
    try {
      const existing = fs.pathExistsSync(cleanupMarker)
        ? fs.readJsonSync(cleanupMarker)
        : [];
      existing.push({
        transactionId: this.options.transactionId,
        scheduled_at: new Date().toISOString(),
        expires_in_hours: 24,
      });
      fs.ensureDirSync(path.dirname(cleanupMarker));
      fs.writeJsonSync(cleanupMarker, existing, { spaces: 2 });
    } catch (error) {
      Logger.debug(`Unable to schedule backup cleanup: ${(error as Error).message}`);
    }
  }
}



