import { execSync } from 'child_process';
import * as path from 'path';
import { Logger } from './logger';

export interface RollbackResult {
  preservedFiles: string[];
  cliOverlapFiles: string[];
  stashKept: boolean;
  stashRef?: string;
  stashDropped: boolean;
  concurrentRestoreFailures: string[];
}

interface RollbackOptions {
  projectRoot?: string;
  cliModifiedFiles: Set<string>;
}

/**
 * Performs smart rollback using git stash to preserve concurrent user edits
 * while removing CLI-authored changes.
 */
export class RollbackStrategy {
  private readonly projectRoot: string;
  private readonly cliModifiedFiles: Set<string>;

  constructor(options: RollbackOptions) {
    this.projectRoot = options.projectRoot || process.cwd();
    this.cliModifiedFiles = options.cliModifiedFiles;
  }

  /**
   * Execute rollback sequence with selective restoration.
   */
  // @intent Use git stash to revert CLI edits while keeping concurrent files
  async execute(transactionId: string): Promise<RollbackResult> {
    const statusOutput = this.runGit('status --porcelain');
    if (!statusOutput.trim()) {
      Logger.info('No workspace changes detected. Nothing to rollback.');
      return {
        preservedFiles: [],
        cliOverlapFiles: [],
        stashKept: false,
        stashDropped: false,
        concurrentRestoreFailures: [],
      };
    }

    const stagedBefore = this.getStagedFiles();

    if (!this.hasInitialCommit()) {
      Logger.warn('Skipping rollback - repository has no initial commit yet');
      return {
        preservedFiles: [],
        cliOverlapFiles: [],
        stashKept: false,
        stashDropped: false,
        concurrentRestoreFailures: [],
      };
    }

    // Stash all changes, including untracked files, so we can selectively restore.
    const stashMessage = `thonnas-txn-${transactionId}`;
    this.runGit(`stash push --include-untracked -m "${stashMessage}"`);

    const stashFiles = this.getStashFileEntries();
    if (stashFiles.length === 0) {
      Logger.info('Rollback stash was empty. Workspace already clean.');
      return {
        preservedFiles: [],
        cliOverlapFiles: [],
        stashKept: false,
        stashDropped: false,
        concurrentRestoreFailures: [],
      };
    }

    const preservedFiles: string[] = [];
    const restoreFailures: string[] = [];

    for (const file of stashFiles) {
      const normalized = file.path.replace(/\\/g, '/');
      if (this.cliModifiedFiles.has(normalized)) {
        continue;
      }

      try {
        const ref = this.escapeRef(file.ref);
        this.runGit(`checkout ${ref} -- "${file.path}"`);
        preservedFiles.push(normalized);

        if (stagedBefore.has(normalized)) {
          const stagedPath = normalized.replace(/"/g, '\\"');
          this.runGit(`add -- "${stagedPath}"`);
        } else {
          const resetPath = normalized.replace(/"/g, '\\"');
          this.runGit(`reset -- "${resetPath}"`);
        }
      } catch (error) {
        restoreFailures.push(normalized);
        Logger.warn(
          `Failed to restore concurrent change for ${file.path}: ${(error as Error).message}`
        );
      }
    }

    let stashDropped = false;
    if (restoreFailures.length === 0) {
      this.runGit('stash drop stash@{0}');
      stashDropped = true;
    } else {
      Logger.warn('Preserving stash for manual inspection due to overlapping or failed restores.');
    }

    return {
      preservedFiles,
      cliOverlapFiles: [],
      concurrentRestoreFailures: restoreFailures,
      stashKept: !stashDropped,
      stashDropped,
      stashRef: stashDropped ? undefined : `stash@{0} (message: ${stashMessage})`,
    };
  }

  private runGit(command: string): string {
    const fullCmd = `git ${command}`;
    const output = execSync(fullCmd, {
      cwd: this.projectRoot,
      stdio: ['pipe', 'pipe', 'pipe'],
      encoding: 'utf-8',
    });
    return output.trim();
  }

  // @intent Escape ^ only on Windows (cmd.exe); on Unix refs like stash@{0}^3 must stay as-is
  private escapeRef(ref: string): string {
    if (process.platform === 'win32') return ref.replace(/\^/g, '^^');
    return ref;
  }

  private getStashFileEntries(): Array<{ path: string; ref: string }> {
    try {
      const trackedOutput = this.runGit('stash show --name-only stash@{0}');
      const trackedPaths = trackedOutput
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean);

      const tracked = trackedPaths.map((filePath) => ({
        path: path.normalize(filePath),
        ref: 'stash@{0}',
      }));

      let untrackedPaths: string[] = [];

      try {
        const untrackedOutput = this.runGit(
          `ls-tree -r --name-only ${this.escapeRef('stash@{0}^3')}`
        );
        untrackedPaths = untrackedOutput
          .split('\n')
          .map((line) => line.trim())
          .filter(Boolean);
      } catch {
        // Ignore - stash may not contain untracked files
      }

      const trackedSet = new Set(trackedPaths.map((filePath) => path.normalize(filePath)));
      const untracked = untrackedPaths
        .map((filePath) => path.normalize(filePath))
        .filter((filePath) => !trackedSet.has(filePath))
        .map((filePath) => ({
          path: filePath,
          ref: 'stash@{0}^3',
        }));

      const merged = [...tracked, ...untracked];

      // Deduplicate entries by path, preferring tracked ref
      const unique = new Map<string, { path: string; ref: string }>();
      for (const entry of merged) {
        if (!unique.has(entry.path) || entry.ref === 'stash@{0}') {
          unique.set(entry.path, entry);
        }
      }

      return Array.from(unique.values());
    } catch (error) {
      Logger.warn(`Unable to list files from stash: ${(error as Error).message}`);
      return [];
    }
  }

  private getStagedFiles(): Set<string> {
    try {
      const output = this.runGit('diff --cached --name-only');
      if (!output) {
        return new Set();
      }

      const files = output
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
        .map((filePath) => filePath.replace(/\\/g, '/'));

      return new Set(files);
    } catch {
      return new Set();
    }
  }

  private hasInitialCommit(): boolean {
    try {
      execSync('git rev-parse --verify HEAD', {
        cwd: this.projectRoot,
        stdio: ['pipe', 'pipe', 'pipe'],
        encoding: 'utf-8',
      });
      return true;
    } catch {
      return false;
    }
  }
}



