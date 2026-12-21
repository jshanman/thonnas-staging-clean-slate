/**
 * Unit tests for FileOperations
 */

import * as fs from 'fs-extra';
import * as path from 'path';
import * as os from 'os';
import { FileOperations } from '../file-operations';
import { restoreProcessCwd } from './helpers/restore-cwd';

describe('FileOperations', () => {
  let tempDir: string;
  let fileOps: FileOperations;
  let originalCwd: string;

  beforeEach(async () => {
    originalCwd = process.cwd();
    // Create a unique temp directory for each test
    tempDir = path.join(os.tmpdir(), `fileops-test-${Date.now()}`);
    await fs.ensureDir(tempDir);

    // Change to temp directory for tests
    process.chdir(tempDir);

    // Create FileOperations instance
    fileOps = new FileOperations();
  });

  afterEach(async () => {
    restoreProcessCwd(originalCwd);
    // Clean up temp directory (with retry for Windows file locking)
    if (await fs.pathExists(tempDir)) {
      let retries = 3;
      while (retries > 0) {
        try {
          await fs.remove(tempDir);
          break;
        } catch (error) {
          // Windows may lock files briefly, retry after a delay
          if (retries > 1) {
            await new Promise((resolve) => setTimeout(resolve, 100));
          }
          retries--;
        }
      }
    }
  });

  describe('writeFile()', () => {
    it('should create a new file', async () => {
      const filePath = path.join(tempDir, 'test.txt');
      const content = 'Hello, World!';

      await fileOps.writeFile(filePath, content, 'create');

      expect(await fs.pathExists(filePath)).toBe(true);
      const written = await fs.readFile(filePath, 'utf-8');
      expect(written).toBe(content);
    });

    it('should create parent directories if they do not exist', async () => {
      const filePath = path.join(tempDir, 'nested', 'deep', 'test.txt');
      const content = 'Nested file';

      await fileOps.writeFile(filePath, content, 'create');

      expect(await fs.pathExists(filePath)).toBe(true);
      const written = await fs.readFile(filePath, 'utf-8');
      expect(written).toBe(content);
    });

    it('should modify an existing file', async () => {
      const filePath = path.join(tempDir, 'existing.txt');
      await fs.writeFile(filePath, 'Original content', 'utf-8');

      const newContent = 'Modified content';
      await fileOps.writeFile(filePath, newContent, 'modify');

      const written = await fs.readFile(filePath, 'utf-8');
      expect(written).toBe(newContent);
    });

    it('should create a backup when modifying existing file', async () => {
      const filePath = path.join(tempDir, 'backup-test.txt');
      const originalContent = 'Original';
      await fs.writeFile(filePath, originalContent, 'utf-8');

      await fileOps.writeFile(filePath, 'Modified', 'modify');

      const backups = fileOps.getBackups();
      expect(backups.length).toBe(1);
      expect(backups[0].originalPath).toBe(filePath);
      expect(backups[0].operation).toBe('modify');
      expect(backups[0].originalContent).toBe(originalContent);
    });

    it('should handle errors gracefully', async () => {
      // Try to write to an invalid path
      const invalidPath = path.join(tempDir, '\0invalid');

      await expect(
        fileOps.writeFile(invalidPath, 'content', 'create')
      ).rejects.toThrow();
    });
  });

  describe('deleteFile()', () => {
    it('should delete an existing file', async () => {
      const filePath = path.join(tempDir, 'to-delete.txt');
      await fs.writeFile(filePath, 'Delete me', 'utf-8');

      await fileOps.deleteFile(filePath);

      expect(await fs.pathExists(filePath)).toBe(false);
    });

    it('should create a backup when deleting', async () => {
      const filePath = path.join(tempDir, 'backup-delete.txt');
      const content = 'Will be deleted';
      await fs.writeFile(filePath, content, 'utf-8');

      await fileOps.deleteFile(filePath);

      const backups = fileOps.getBackups();
      expect(backups.length).toBe(1);
      expect(backups[0].originalPath).toBe(filePath);
      expect(backups[0].operation).toBe('delete');
      expect(backups[0].originalContent).toBe(content);
    });

    it('should not throw error if file does not exist', async () => {
      const nonExistent = path.join(tempDir, 'non-existent.txt');

      await expect(fileOps.deleteFile(nonExistent)).resolves.not.toThrow();
    });
  });

  describe('ensureDirectory()', () => {
    it('should create a directory', async () => {
      const dirPath = path.join(tempDir, 'new-dir');

      await fileOps.ensureDirectory(dirPath);

      expect(await fs.pathExists(dirPath)).toBe(true);
      const stats = await fs.stat(dirPath);
      expect(stats.isDirectory()).toBe(true);
    });

    it('should create nested directories', async () => {
      const dirPath = path.join(tempDir, 'level1', 'level2', 'level3');

      await fileOps.ensureDirectory(dirPath);

      expect(await fs.pathExists(dirPath)).toBe(true);
    });

    it('should not throw if directory already exists', async () => {
      const dirPath = path.join(tempDir, 'existing-dir');
      await fs.ensureDir(dirPath);

      await expect(fileOps.ensureDirectory(dirPath)).resolves.not.toThrow();
    });
  });

  describe('fileExists()', () => {
    it('should return true for existing file', async () => {
      const filePath = path.join(tempDir, 'exists.txt');
      await fs.writeFile(filePath, 'I exist', 'utf-8');

      const exists = await fileOps.fileExists(filePath);

      expect(exists).toBe(true);
    });

    it('should return false for non-existent file', async () => {
      const filePath = path.join(tempDir, 'does-not-exist.txt');

      const exists = await fileOps.fileExists(filePath);

      expect(exists).toBe(false);
    });

    it('should return true for directory', async () => {
      const dirPath = path.join(tempDir, 'dir-check');
      await fs.ensureDir(dirPath);

      const exists = await fileOps.fileExists(dirPath);

      expect(exists).toBe(true);
    });
  });

  describe('readFile()', () => {
    it('should read file content', async () => {
      const filePath = path.join(tempDir, 'read-me.txt');
      const content = 'Read this content';
      await fs.writeFile(filePath, content, 'utf-8');

      const read = await fileOps.readFile(filePath);

      expect(read).toBe(content);
    });

    it('should throw error for non-existent file', async () => {
      const filePath = path.join(tempDir, 'not-found.txt');

      await expect(fileOps.readFile(filePath)).rejects.toThrow();
    });
  });

  describe('rollback()', () => {
    it('should restore a modified file', async () => {
      const filePath = path.join(tempDir, 'rollback-modify.txt');
      const originalContent = 'Original';
      await fs.writeFile(filePath, originalContent, 'utf-8');

      // Modify file
      await fileOps.writeFile(filePath, 'Modified', 'modify');

      // Rollback
      await fileOps.rollback();

      // File should be restored to original
      const restored = await fs.readFile(filePath, 'utf-8');
      expect(restored).toBe(originalContent);
    });

    it('should not rollback create operation on non-existent file', async () => {
      const filePath = path.join(tempDir, 'rollback-create.txt');

      // Create file (no backup since file doesn't exist)
      await fileOps.writeFile(filePath, 'New file', 'create');
      expect(await fs.pathExists(filePath)).toBe(true);
      expect(fileOps.getBackups().length).toBe(0); // No backup for create on non-existent

      // Rollback (should do nothing since no backups)
      await fileOps.rollback();

      // File should still exist (no rollback occurred)
      expect(await fs.pathExists(filePath)).toBe(true);
      const content = await fs.readFile(filePath, 'utf-8');
      expect(content).toBe('New file');
    });

    it('should restore a deleted file', async () => {
      const filePath = path.join(tempDir, 'rollback-delete.txt');
      const originalContent = 'Will be restored';
      await fs.writeFile(filePath, originalContent, 'utf-8');

      // Delete file
      await fileOps.deleteFile(filePath);
      expect(await fs.pathExists(filePath)).toBe(false);

      // Rollback
      await fileOps.rollback();

      // File should be restored
      expect(await fs.pathExists(filePath)).toBe(true);
      const restored = await fs.readFile(filePath, 'utf-8');
      expect(restored).toBe(originalContent);
    });

    it('should handle multiple operations in reverse order', async () => {
      const file1 = path.join(tempDir, 'file1.txt');
      const file2 = path.join(tempDir, 'file2.txt');
      const file3 = path.join(tempDir, 'file3.txt');

      // Pre-create files so 'modify' operations create backups
      await fs.writeFile(file1, 'Original 1', 'utf-8');
      await fs.writeFile(file2, 'Original 2', 'utf-8');
      await fs.writeFile(file3, 'Original 3', 'utf-8');

      // Operation 1: Modify file1
      await fileOps.writeFile(file1, 'Modified 1', 'modify');

      // Operation 2: Modify file2
      await fileOps.writeFile(file2, 'Modified 2', 'modify');

      // Operation 3: Modify file3
      await fileOps.writeFile(file3, 'Modified 3', 'modify');

      expect(await fs.readFile(file1, 'utf-8')).toBe('Modified 1');
      expect(await fs.readFile(file2, 'utf-8')).toBe('Modified 2');
      expect(await fs.readFile(file3, 'utf-8')).toBe('Modified 3');

      // Rollback (should restore in reverse order: file3, file2, file1)
      await fileOps.rollback();

      expect(await fs.readFile(file1, 'utf-8')).toBe('Original 1');
      expect(await fs.readFile(file2, 'utf-8')).toBe('Original 2');
      expect(await fs.readFile(file3, 'utf-8')).toBe('Original 3');
    });

    it('should not throw if backup file is missing', async () => {
      const filePath = path.join(tempDir, 'missing-backup.txt');
      await fs.writeFile(filePath, 'Original', 'utf-8');

      // Modify file
      await fileOps.writeFile(filePath, 'Modified', 'modify');

      // Manually delete backup
      const backups = fileOps.getBackups();
      if (backups[0].backupPath) {
        await fs.remove(backups[0].backupPath);
      }

      // Rollback should still work (uses originalContent from memory)
      await expect(fileOps.rollback()).resolves.not.toThrow();

      // File should be restored from memory
      const restored = await fs.readFile(filePath, 'utf-8');
      expect(restored).toBe('Original');
    });
  });

  describe('commit()', () => {
    it('should clear backups after commit', async () => {
      const filePath = path.join(tempDir, 'commit-test.txt');

      // Pre-create file so 'modify' creates a backup
      await fs.writeFile(filePath, 'Original', 'utf-8');

      await fileOps.writeFile(filePath, 'Content', 'modify');

      expect(fileOps.getBackups().length).toBeGreaterThan(0);

      await fileOps.commit();

      expect(fileOps.getBackups().length).toBe(0);
    });

    it('should not affect files after commit', async () => {
      const filePath = path.join(tempDir, 'commit-file.txt');
      const content = 'Committed content';

      await fileOps.writeFile(filePath, content, 'create');
      await fileOps.commit();

      // File should still exist and have correct content
      expect(await fs.pathExists(filePath)).toBe(true);
      const read = await fs.readFile(filePath, 'utf-8');
      expect(read).toBe(content);
    });
  });

  describe('cleanupBackups()', () => {
    it('should remove backup directory', async () => {
      const filePath = path.join(tempDir, 'cleanup-test.txt');
      await fs.writeFile(filePath, 'Original', 'utf-8');

      await fileOps.writeFile(filePath, 'Modified', 'modify');

      const backups = fileOps.getBackups();
      const backupDir = path.dirname(backups[0].backupPath!);

      // Backup directory should exist
      expect(await fs.pathExists(backupDir)).toBe(true);

      await fileOps.cleanupBackups();

      // Backup directory should be removed
      expect(await fs.pathExists(backupDir)).toBe(false);
    });

    it('should not throw if backup directory does not exist', async () => {
      await expect(fileOps.cleanupBackups()).resolves.not.toThrow();
    });
  });

  describe('getBackups()', () => {
    it('should return empty array initially', () => {
      const backups = fileOps.getBackups();

      expect(backups).toEqual([]);
    });

    it('should return list of all backups', async () => {
      const file1 = path.join(tempDir, 'backup1.txt');
      const file2 = path.join(tempDir, 'backup2.txt');

      await fileOps.writeFile(file1, 'File 1', 'create');
      await fileOps.writeFile(file2, 'File 2', 'create');

      const backups = fileOps.getBackups();

      // Note: 'create' operations on non-existent files don't create backups
      // Let's modify to create backups
      await fs.writeFile(file1, 'Original 1', 'utf-8');
      await fs.writeFile(file2, 'Original 2', 'utf-8');

      const fileOps2 = new FileOperations();
      await fileOps2.writeFile(file1, 'Modified 1', 'modify');
      await fileOps2.writeFile(file2, 'Modified 2', 'modify');

      const backups2 = fileOps2.getBackups();
      expect(backups2.length).toBe(2);
      expect(backups2[0].originalPath).toBe(file1);
      expect(backups2[1].originalPath).toBe(file2);
    });

    it('should return copy of backups array', async () => {
      const filePath = path.join(tempDir, 'copy-test.txt');
      await fs.writeFile(filePath, 'Original', 'utf-8');
      await fileOps.writeFile(filePath, 'Modified', 'modify');

      const backups1 = fileOps.getBackups();
      const backups2 = fileOps.getBackups();

      // Should be different array instances
      expect(backups1).not.toBe(backups2);
      // But with same content
      expect(backups1).toEqual(backups2);
    });
  });

  describe('Complex scenarios', () => {
    it('should handle create → modify → rollback sequence', async () => {
      const filePath = path.join(tempDir, 'complex1.txt');

      // Create
      await fileOps.writeFile(filePath, 'Version 1', 'create');
      expect(await fs.readFile(filePath, 'utf-8')).toBe('Version 1');

      // Modify (creates a backup of Version 1)
      await fileOps.writeFile(filePath, 'Version 2', 'modify');
      expect(await fs.readFile(filePath, 'utf-8')).toBe('Version 2');

      // Rollback (should restore Version 1)
      // Note: 'create' on non-existent file doesn't create backup, so rollback only restores the modify
      await fileOps.rollback();

      // File should be restored to Version 1 (from modify backup)
      const content = await fs.readFile(filePath, 'utf-8');
      expect(content).toBe('Version 1');
    });

    it('should handle commit → new operations → rollback', async () => {
      const file1 = path.join(tempDir, 'commit-rollback-1.txt');
      const file2 = path.join(tempDir, 'commit-rollback-2.txt');

      // Operation 1: modify existing file (creates backup)
      await fs.writeFile(file1, 'Original', 'utf-8');
      await fileOps.writeFile(file1, 'File 1', 'modify');

      // Commit (clears backups)
      await fileOps.commit();

      // Operation 2 (after commit): modify existing file
      await fs.writeFile(file2, 'Original 2', 'utf-8');
      await fileOps.writeFile(file2, 'File 2', 'modify');

      // Rollback (should only affect file2, not file1)
      await fileOps.rollback();

      expect(await fs.pathExists(file1)).toBe(true); // Committed, not rolled back
      const content1 = await fs.readFile(file1, 'utf-8');
      expect(content1).toBe('File 1');

      expect(await fs.pathExists(file2)).toBe(true); // Exists, but rolled back to original
      const content2 = await fs.readFile(file2, 'utf-8');
      expect(content2).toBe('Original 2'); // Restored to original
    });
  });

  describe('mirrored backups (FEAT-017)', () => {
    let root: string;
    let backupDir: string;

    beforeEach(async () => {
      root = path.join(tempDir, 'home');
      backupDir = path.join(tempDir, 'backups', 'run-1');
      await fs.outputFile(path.join(root, '.claude', 'skills', 'a', 'SKILL.md'), 'skill A');
      await fs.outputFile(path.join(root, '.cursor', 'skills', 'b', 'SKILL.md'), 'skill B');
    });

    it('backs up two files with the same basename without collision', async () => {
      const ops = new FileOperations(backupDir);
      const a = await ops.backupMirrored(path.join(root, '.claude', 'skills', 'a', 'SKILL.md'), root);
      const b = await ops.backupMirrored(path.join(root, '.cursor', 'skills', 'b', 'SKILL.md'), root);

      expect(a).not.toBe(b);
      expect(await fs.readFile(a, 'utf8')).toBe('skill A');
      expect(await fs.readFile(b, 'utf8')).toBe('skill B');
      expect(path.relative(backupDir, a).replace(/\\/g, '/')).toBe('.claude/skills/a/SKILL.md');
    });

    it('restores the prior bytes after the originals changed', async () => {
      const ops = new FileOperations(backupDir);
      const original = path.join(root, '.claude', 'skills', 'a', 'SKILL.md');
      await ops.backupMirrored(original, root);
      await fs.writeFile(original, 'overwritten by sync');

      const restored = await ops.restoreMirrored(root);

      expect(restored).toEqual([original]);
      expect(await fs.readFile(original, 'utf8')).toBe('skill A');
    });

    it('creates the backup directory with mode 0700 on POSIX', async () => {
      if (process.platform === 'win32') return;
      const ops = new FileOperations(backupDir);
      await ops.backupMirrored(path.join(root, '.claude', 'skills', 'a', 'SKILL.md'), root);
      expect((await fs.stat(backupDir)).mode & 0o777).toBe(0o700);
    });

    it('refuses to back up a file outside the root and writes nothing', async () => {
      const ops = new FileOperations(backupDir);
      const outside = path.join(tempDir, 'outside.txt');
      await fs.writeFile(outside, 'x');
      await expect(ops.backupMirrored(outside, root)).rejects.toThrow(/outside/);
      expect(await fs.pathExists(backupDir)).toBe(false);
    });

    it('restore on a missing backup dir is a no-op', async () => {
      expect(await new FileOperations(path.join(tempDir, 'nope')).restoreMirrored(root)).toEqual([]);
    });
  });
});

