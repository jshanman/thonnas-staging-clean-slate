import * as path from 'path';

export interface OperationRecord {
  step: string;
  type: string;
  target: string;
  status: 'pending' | 'completed' | 'failed' | 'skipped';
  timestamp: string;
  rollbackAction?: string;
  backup?: string;
  package?: string;
  files?: string[];
  error?: string;
  dryRun?: boolean;
}

/**
 * Tracks CLI operations and the files they modify so transactions
 * can differentiate between CLI-authored and concurrent changes.
 */
export class OperationTracker {
  private readonly operations: OperationRecord[] = [];
  private readonly cliModifiedFiles: Set<string> = new Set();

  /**
   * Add a recorded operation to the tracker.
   */
  // @intent Normalize file metadata for transaction logging
  addOperation(record: OperationRecord): void {
    this.operations.push(record);

    if (record.files && record.files.length > 0) {
      record.files.forEach((filePath) => {
        const normalized = this.normalizePath(filePath);
        this.cliModifiedFiles.add(normalized);
      });
    }
  }

  /**
   * Merge file hints that were tracked outside of recordOperation.
   */
  // @intent Accept raw paths and store normalized versions for rollback logic
  addCliFiles(paths: string[]): void {
    paths.forEach((filePath) => {
      const normalized = this.normalizePath(filePath);
      if (normalized) {
        this.cliModifiedFiles.add(normalized);
      }
    });
  }

  /**
   * List all recorded operations.
   */
  getOperations(): OperationRecord[] {
    return [...this.operations];
  }

  /**
   * Files that were modified by CLI operations.
   */
  getCliModifiedFiles(): Set<string> {
    return new Set(this.cliModifiedFiles);
  }

  private normalizePath(filePath: string): string {
    if (!filePath) {
      return '';
    }

    const normalized = filePath.replace(/\\/g, '/');
    if (path.isAbsolute(normalized)) {
      const relative = path.relative(process.cwd(), normalized).replace(/\\/g, '/');
      return relative || normalized;
    }

    return normalized;
  }
}



