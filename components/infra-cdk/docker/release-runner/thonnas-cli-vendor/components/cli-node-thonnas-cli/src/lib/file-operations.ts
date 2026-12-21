/**
 * File Operations Utility
 * 
 * Provides safe file system operations with backup/restore capabilities
 * for the installation and patch application process.
 */

import * as fs from 'fs-extra';
import * as path from 'path';
import { Logger } from './logger';

export interface BackupEntry {
  originalPath: string;
  backupPath: string;
  operation: 'create' | 'modify' | 'delete';
  originalContent?: string;
}

export class FileOperations {
  private backups: BackupEntry[] = [];
  private backupDir: string;

  constructor(backupDir?: string) {
    this.backupDir = backupDir || path.join(process.cwd(), '.thonnas', 'backups', Date.now().toString());
  }

  /**
   * Ensures backup directory exists
   */
  private async ensureBackupDir(): Promise<void> {
    await fs.ensureDir(this.backupDir);
  }

  /**
   * Creates a backup of a file before modification
   * @param filePath - Path to file to backup
   * @param operation - Operation being performed
   */
  private async backupFile(filePath: string, operation: 'create' | 'modify' | 'delete'): Promise<void> {
    await this.ensureBackupDir();

    const backupPath = path.join(
      this.backupDir,
      path.basename(filePath) + `.${Date.now()}.bak`
    );

    const entry: BackupEntry = {
      originalPath: filePath,
      backupPath,
      operation,
    };

    // For modify and delete operations, backup existing content
    if (operation === 'modify' || operation === 'delete') {
      if (await fs.pathExists(filePath)) {
        entry.originalContent = await fs.readFile(filePath, 'utf-8');
        await fs.copy(filePath, backupPath);
        Logger.debug(`Backed up ${filePath} to ${backupPath}`);
      }
    }

    this.backups.push(entry);
  }

  /**
   * Safely writes content to a file with backup
   * @param filePath - Target file path
   * @param content - Content to write
   * @param operation - Operation type (create or modify)
   */
  async writeFile(
    filePath: string,
    content: string,
    operation: 'create' | 'modify' = 'create'
  ): Promise<void> {
    try {
      // Backup if file exists
      if (await fs.pathExists(filePath)) {
        await this.backupFile(filePath, operation);
      }

      // Ensure parent directory exists
      await fs.ensureDir(path.dirname(filePath));

      // Write file
      await fs.writeFile(filePath, content, 'utf-8');
      Logger.debug(`Wrote ${operation === 'create' ? 'new' : 'modified'} file: ${filePath}`);
    } catch (error) {
      Logger.error(`Failed to write file ${filePath}: ${error}`);
      throw error;
    }
  }

  /**
   * Safely deletes a file with backup
   * @param filePath - File to delete
   */
  async deleteFile(filePath: string): Promise<void> {
    try {
      if (await fs.pathExists(filePath)) {
        await this.backupFile(filePath, 'delete');
        await fs.remove(filePath);
        Logger.debug(`Deleted file: ${filePath}`);
      } else {
        Logger.warn(`File does not exist, skipping delete: ${filePath}`);
      }
    } catch (error) {
      Logger.error(`Failed to delete file ${filePath}: ${error}`);
      throw error;
    }
  }

  /**
   * Creates a directory with parents
   * @param dirPath - Directory path to create
   */
  async ensureDirectory(dirPath: string): Promise<void> {
    try {
      await fs.ensureDir(dirPath);
      Logger.debug(`Ensured directory exists: ${dirPath}`);
    } catch (error) {
      Logger.error(`Failed to create directory ${dirPath}: ${error}`);
      throw error;
    }
  }

  /**
   * Checks if a file exists
   * @param filePath - File path to check
   */
  async fileExists(filePath: string): Promise<boolean> {
    return await fs.pathExists(filePath);
  }

  /**
   * Reads file content
   * @param filePath - File to read
   */
  async readFile(filePath: string): Promise<string> {
    try {
      return await fs.readFile(filePath, 'utf-8');
    } catch (error) {
      Logger.error(`Failed to read file ${filePath}: ${error}`);
      throw error;
    }
  }

  /**
   * Restores all backed up files (rollback)
   */
  async rollback(): Promise<void> {
    Logger.warn('Rolling back file operations...');

    // Process backups in reverse order
    for (let i = this.backups.length - 1; i >= 0; i--) {
      const backup = this.backups[i];

      try {
        if (backup.operation === 'create') {
          // Remove created file
          if (await fs.pathExists(backup.originalPath)) {
            await fs.remove(backup.originalPath);
            Logger.debug(`Rolled back (removed): ${backup.originalPath}`);
          }
        } else if (backup.operation === 'modify' || backup.operation === 'delete') {
          // Restore original file
          if (await fs.pathExists(backup.backupPath)) {
            await fs.copy(backup.backupPath, backup.originalPath);
            Logger.debug(`Rolled back (restored): ${backup.originalPath}`);
          } else if (backup.originalContent) {
            await fs.writeFile(backup.originalPath, backup.originalContent, 'utf-8');
            Logger.debug(`Rolled back (from memory): ${backup.originalPath}`);
          }
        }
      } catch (error) {
        Logger.error(`Failed to rollback ${backup.originalPath}: ${error}`);
      }
    }

    Logger.info('Rollback complete');
  }

  /**
   * Commits the operation by clearing backups
   */
  async commit(): Promise<void> {
    this.backups = [];
    Logger.debug('File operations committed');
  }

  /**
   * Cleans up backup directory
   */
  async cleanupBackups(): Promise<void> {
    try {
      if (await fs.pathExists(this.backupDir)) {
        await fs.remove(this.backupDir);
        Logger.debug(`Cleaned up backup directory: ${this.backupDir}`);
      }
    } catch (error) {
      Logger.warn(`Failed to cleanup backup directory: ${error}`);
    }
  }

  /**
   * Gets the list of all backup entries
   */
  getBackups(): BackupEntry[] {
    return [...this.backups];
  }
}


