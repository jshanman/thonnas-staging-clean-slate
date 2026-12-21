/**
 * Git repository validation and state checking
 */

import { execSync } from 'child_process';
import { NotAGitRepositoryError, DirtyWorkingDirectoryError } from './errors';
import { Logger } from './logger';

class GitValidatorClass {
  /**
   * Execute git command and return output
   */
  private execGit(command: string, cwd?: string): string {
    try {
      const result = execSync(`git ${command}`, {
        encoding: 'utf-8',
        stdio: ['pipe', 'pipe', 'pipe'],
        cwd: cwd || process.cwd(),
      });
      return result.trim();
    } catch (error: any) {
      throw new Error(`Git command failed: ${error.message}`);
    }
  }

  /**
   * Check if current directory is inside a git repository
   * @throws {NotAGitRepositoryError} if not in a git repository
   */
  ensureGitRepository(): void {
    try {
      this.execGit('rev-parse --is-inside-work-tree');
      Logger.debug('Git repository check: PASSED');
    } catch (error) {
      Logger.debug('Git repository check: FAILED');
      throw new NotAGitRepositoryError(process.cwd());
    }
  }

  /**
   * Normalize a path from git status --porcelain for comparison (trim, strip quotes, forward slashes).
   */
  private static normalizePorcelainPath(raw: string): string {
    let s = raw.replace(/\\/g, '/').trim();
    if (s.length >= 2 && s.startsWith('"') && s.endsWith('"')) {
      s = s.slice(1, -1);
    }
    return s;
  }

  /**
   * Check if a single uncommitted path is allowed under "init-only" dirty (option a).
   * Matches init.ts output: thonnas-package.json, .gitignore, .thonnas/, project/preferences/ and contents.
   * Normalizes path separators and quoted paths for cross-platform comparison.
   * Handles rename/copy lines ("from -> to") by requiring both sides to be init-only.
   */
  private static isInitOnlyPath(gitRelativePath: string): boolean {
    const normalized = GitValidatorClass.normalizePorcelainPath(gitRelativePath);
    if (normalized.includes(' -> ')) {
      const [from, to] = normalized.split(' -> ').map((p) => p.trim());
      return from.length > 0 && to.length > 0 && this.isInitOnlyPath(from) && this.isInitOnlyPath(to);
    }
    if (normalized === 'thonnas-package.json' || normalized === '.gitignore' || normalized === '.thonnas') {
      return true;
    }
    if (normalized.startsWith('.thonnas/')) return true;
    if (normalized.startsWith('project/preferences/')) return true;
    return false;
  }

  /**
   * Check if working directory is clean at the given path (for target module repo).
   * @param targetDir Directory that must be a git repo with a clean working tree
   * @throws {NotAGitRepositoryError} if targetDir is not a git repository
   * @throws {DirtyWorkingDirectoryError} if working tree has uncommitted or untracked changes
   */
  ensureCleanWorkingDirectoryAt(targetDir: string): void {
    try {
      execSync('git rev-parse --is-inside-work-tree', {
        encoding: 'utf-8',
        stdio: ['pipe', 'pipe', 'pipe'],
        cwd: targetDir,
      });
    } catch {
      throw new NotAGitRepositoryError(targetDir);
    }
    const result = execSync('git status --porcelain', {
      encoding: 'utf-8',
      stdio: ['pipe', 'pipe', 'pipe'],
      cwd: targetDir,
    });
    const status = result.toString();
    if (status.length > 0) {
      const lines = status.split('\n').filter((line) => line.length > 0);
      const uncommittedFiles = lines.map((line) => line.substring(3).trim());
      throw new DirtyWorkingDirectoryError(uncommittedFiles);
    }
  }

  /**
   * Check if working directory is clean (no uncommitted changes)
   * @param options.allowInitOnlyDirty If true, allow uncommitted changes that are only init-created files (thonnas-package.json, .gitignore, .thonnas/)
   * @throws {DirtyWorkingDirectoryError} if working directory has uncommitted changes (or non-init files when allowInitOnlyDirty)
   */
  ensureCleanWorkingDirectory(options?: { allowInitOnlyDirty?: boolean }): void {
    try {
      // DON'T use execGit() here because it trims the output, which breaks porcelain format
      const result = execSync('git status --porcelain --untracked-files=all', {
        encoding: 'utf-8',
        stdio: ['pipe', 'pipe', 'pipe'],
        cwd: process.cwd(),
      });
      const status = result.toString();

      if (status.length > 0) {
        const lines = status.split('\n').filter((line) => line.length > 0);
        // @intent Extract path from "XY path" (and "XY path1 -> path2" for renames); trim and strip quotes for robustness
        const uncommittedFiles = lines.map((line) => {
          const pathPart = line.substring(3).trim();
          return pathPart;
        });

        if (options?.allowInitOnlyDirty) {
          const disallowed = uncommittedFiles.filter((f) => !GitValidatorClass.isInitOnlyPath(f));
          if (disallowed.length > 0) {
            Logger.debug(
              `Git working directory check: FAILED (${uncommittedFiles.length} uncommitted files; ${disallowed.length} outside init allowlist)`
            );
            throw new DirtyWorkingDirectoryError(uncommittedFiles);
          }
          Logger.debug(`Git working directory check: PASSED (init-only dirty allowed, ${uncommittedFiles.length} files)`);
          return;
        }

        Logger.debug(
          `Git working directory check: FAILED (${uncommittedFiles.length} uncommitted files)`
        );
        throw new DirtyWorkingDirectoryError(uncommittedFiles);
      }

      Logger.debug('Git working directory check: PASSED');
    } catch (error) {
      if (error instanceof DirtyWorkingDirectoryError) {
        throw error;
      }
      throw new Error(`Failed to check git status: ${(error as Error).message}`);
    }
  }

  /**
   * Get current commit hash
   * @returns The current commit SHA
   */
  getCurrentCommit(): string {
    try {
      return this.execGit('rev-parse HEAD');
    } catch (error) {
      throw new Error(`Failed to get current commit: ${(error as Error).message}`);
    }
  }

  /**
   * Get current branch name
   * @returns The current branch name
   */
  getCurrentBranch(): string {
    try {
      return this.execGit('rev-parse --abbrev-ref HEAD');
    } catch (error) {
      throw new Error(`Failed to get current branch: ${(error as Error).message}`);
    }
  }

  /**
   * Get git repository root directory
   * @returns Absolute path to git repository root
   */
  getGitRoot(): string {
    try {
      return this.execGit('rev-parse --show-toplevel');
    } catch (error) {
      throw new Error(`Failed to get git root: ${(error as Error).message}`);
    }
  }

  /**
   * Check if a specific commit exists
   * @param commitHash The commit hash to check
   * @returns true if commit exists
   */
  commitExists(commitHash: string): boolean {
    try {
      this.execGit(`cat-file -e ${commitHash}`);
      return true;
    } catch (error) {
      return false;
    }
  }

  /**
   * Check if current directory is in git repository (without throwing)
   * Respects GIT_CEILING_DIRECTORIES
   * @returns true if in git repository
   */
  isGitRepository(): boolean {
    try {
      // This respects GIT_CEILING_DIRECTORIES environment variable
      this.execGit('rev-parse --is-inside-work-tree');
      
      // Additionally verify we can get a git root
      // (Some edge cases might pass the first check but fail this)
      this.execGit('rev-parse --show-toplevel');
      
      return true;
    } catch (error) {
      return false;
    }
  }

  /**
   * Check if current directory is ignored by a parent git repository
   * This is useful to detect if we're in a gitignored test directory
   * @returns true if parent repo ignores current directory
   */
  isInGitIgnoredFolder(): boolean {
    try {
      // First check if there's a parent git repo (with ceiling disabled temporarily)
      const originalCeiling = process.env.GIT_CEILING_DIRECTORIES;
      delete process.env.GIT_CEILING_DIRECTORIES;
      
      try {
        // Try to find parent git repo
        const parentGitRoot = this.execGit('rev-parse --show-toplevel');
        const cwd = process.cwd();
        
        // Restore ceiling
        if (originalCeiling) {
          process.env.GIT_CEILING_DIRECTORIES = originalCeiling;
        }
        
        // Check if current directory is ignored by parent repo
        // git check-ignore returns exit code 0 if path is ignored
        const result = execSync(`git -C "${parentGitRoot}" check-ignore "${cwd}"`, {
          encoding: 'utf-8',
          stdio: 'pipe',
        });
        
        // If we get here, the path is ignored
        return true;
      } catch (checkError) {
        // Restore ceiling on error
        if (originalCeiling) {
          process.env.GIT_CEILING_DIRECTORIES = originalCeiling;
        }
        
        // Path is not ignored or no parent repo
        return false;
      }
    } catch (error) {
      // No parent git repo found
      return false;
    }
  }

  /**
   * Check if current working directory is the git repository root
   * @returns true if current directory is git root, false otherwise
   */
  isAtGitRoot(): boolean {
    try {
      const gitRoot = this.getGitRoot();
      const cwd = process.cwd();
      
      // Normalize paths for cross-platform comparison
      // This handles Windows backslashes vs Unix forward slashes
      const normalizedGitRoot = gitRoot.replace(/\\/g, '/').toLowerCase();
      const normalizedCwd = cwd.replace(/\\/g, '/').toLowerCase();
      
      return normalizedGitRoot === normalizedCwd;
    } catch (error) {
      // Not in a git repository or error getting root
      return false;
    }
  }

  /**
   * Ensure current directory is the git repository root
   * @throws {Error} if not at git root
   */
  ensureAtGitRoot(): void {
    if (!this.isAtGitRoot()) {
      const gitRoot = this.getGitRoot();
      const cwd = process.cwd();
      throw new Error(
        `Must run from git repository root\n\n` +
        `Current directory: ${cwd}\n` +
        `Git root: ${gitRoot}\n\n` +
        `Change to git root: cd ${gitRoot}`
      );
    }
    Logger.debug('Git root check: PASSED (at git root)');
  }

  /**
   * Smart validation for init command and similar operations
   * 
   * Logic:
   * 1. If in a git repo → must be at root (prevents subdirectory init)
   *    - Special case: If in gitignored folder → require running git init first
   * 2. If NOT in git repo → FAIL (always need git, even if gitignored)
   *    - If gitignored by parent → show helpful message about running git init
   * 
   * @throws {Error} if validation fails
   */
  ensureValidInitLocation(): void {
    const inGitRepo = this.isGitRepository();
    
    if (inGitRepo) {
      // Case 1: In a git repo - must be at root
      if (!this.isAtGitRoot()) {
        const gitRoot = this.getGitRoot();
        const cwd = process.cwd();
        
        // Check if we're in a gitignored folder
        const isIgnored = this.isInGitIgnoredFolder();
        
        if (isIgnored) {
          // Special case: Gitignored subdirectory requires its own git repo
          throw new Error(
            `Gitignored folder requires separate git repository\n\n` +
            `Current directory: ${cwd}\n` +
            `Parent git root: ${gitRoot}\n\n` +
            `This directory is ignored by the parent repository.\n` +
            `Initialize a new git repository here:\n\n` +
            `  git init\n` +
            `  git add .\n` +
            `  git commit -m "Initial commit"\n\n` +
            `Then run 'thonnas init' again.`
          );
        } else {
          // Normal subdirectory error
          throw new Error(
            `Cannot initialize in git subdirectory\n\n` +
            `Current directory: ${cwd}\n` +
            `Git root: ${gitRoot}\n\n` +
            `Options:\n` +
            `  1. Run from git root: cd ${gitRoot}\n` +
            `  2. Create isolated git repo: git init (in this directory)\n` +
            `  3. Use --force to bypass this check (not recommended)`
          );
        }
      }
      Logger.debug('Init location check: PASSED (at git root)');
    } else {
      // Case 2: Not in git repo - ALWAYS FAIL
      const isIgnored = this.isInGitIgnoredFolder();
      const cwd = process.cwd();
      
      if (isIgnored) {
        // Gitignored folder WITHOUT git - provide specific guidance
        throw new Error(
          `Gitignored folder requires its own git repository\n\n` +
          `Current directory: ${cwd}\n\n` +
          `This directory is ignored by the parent repository.\n` +
          `Initialize a new git repository here:\n\n` +
          `  git init\n` +
          `  git add .\n` +
          `  git commit -m "Initial commit"\n\n` +
          `Then run 'thonnas init' again.`
        );
      } else {
        // Not in git repo at all
        throw new NotAGitRepositoryError(cwd);
      }
    }
  }
}

// Export singleton instance
export const GitValidator = new GitValidatorClass();


