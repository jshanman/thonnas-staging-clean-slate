/**
 * Test workspace helper for git-isolated test environments
 *
 * This helper creates isolated test directories that are invisible to the parent
 * monorepo's git, allowing tests to simulate both "git exists" and "no git" scenarios.
 */

import * as fs from 'fs-extra';
import * as path from 'path';
import { tmpdir } from 'os';

// Empty git template so git init does not copy hooks (avoids Operation not permitted in sandbox/CI)
let emptyGitTemplateDir: string | null = null;

async function getEmptyGitTemplateDir(): Promise<string> {
  if (!emptyGitTemplateDir) {
    emptyGitTemplateDir = await fs.mkdtemp(path.join(tmpdir(), 'thonnas-git-template-'));
  }
  return emptyGitTemplateDir;
}

/** For use in tests that run git init directly (e.g. module-list, component-list). */
export async function getTestEmptyGitTemplateDir(): Promise<string> {
  return getEmptyGitTemplateDir();
}

export interface TestWorkspaceOptions {
  /**
   * Create a git repository in the test workspace
   * @default false
   */
  withGit?: boolean;

  /**
   * Prefix for the temporary directory name
   * @default 'thonnas-test'
   */
  prefix?: string;

  /**
   * Use the in-project test-workspace/ directory instead of system temp
   * Useful for debugging (can inspect files after test)
   * @default false
   */
  useProjectWorkspace?: boolean;

  /**
   * Optional gitignore entries to seed in the workspace when withGit=true
   * @default ['.thonnas/', 'thonnas-package.json']
   */
  gitIgnoreEntries?: string[];
}

export class TestWorkspace {
  public readonly path: string;
  private readonly originalCwd: string;
  private readonly originalGitCeiling: string | undefined;

  constructor(testPath: string, private options: TestWorkspaceOptions = {}) {
    this.path = testPath;
    this.originalCwd = process.cwd();
    this.originalGitCeiling = process.env.GIT_CEILING_DIRECTORIES;
  }

  /**
   * Create and setup the test workspace
   */
  async setup(): Promise<void> {
    // Create directory
    await fs.mkdirp(this.path);

    // Set git ceiling to prevent parent repo detection
    // This makes the test directory "invisible" to parent git
    const ceiling = path.dirname(this.path);
    process.env.GIT_CEILING_DIRECTORIES = ceiling;

    // Change to test directory
    process.chdir(this.path);

    // Initialize git if requested (empty template avoids .git/hooks copy and Operation not permitted)
    if (this.options.withGit) {
      const { execSync } = require('child_process');
      const gitTemplateDir = await getEmptyGitTemplateDir();
      const env = { ...process.env, GIT_TEMPLATE_DIR: gitTemplateDir };
      execSync('git init', { cwd: this.path, stdio: 'pipe', env });
      execSync('git config user.email "test@example.com"', { cwd: this.path, stdio: 'pipe', env });
      execSync('git config user.name "Test User"', { cwd: this.path, stdio: 'pipe', env });

      const gitignoreEntries =
        this.options.gitIgnoreEntries && this.options.gitIgnoreEntries.length > 0
          ? this.options.gitIgnoreEntries
          : ['.thonnas/', '.thonnas/packages/', '.thonnas/workspace/', '.thonnas/cache/', '.thonnas/.lock'];
      const gitignorePath = path.join(this.path, '.gitignore');
      await fs.writeFile(gitignorePath, `${gitignoreEntries.join('\n')}\n`, 'utf-8');

      execSync('git add .gitignore', { cwd: this.path, stdio: 'pipe' });
      execSync('git commit -m "Initial test workspace commit"', { cwd: this.path, stdio: 'pipe' });
    }
  }

  /**
   * Cleanup and remove the test workspace
   */
  async cleanup(): Promise<void> {
    // Force remove any lock files first
    const lockFile = path.join(this.path, '.thonnas/.lock');
    try {
      await fs.remove(lockFile);
    } catch {
      // Ignore if lock doesn't exist
    }

    // Restore original directory
    process.chdir(this.originalCwd);

    // Restore original git ceiling
    if (this.originalGitCeiling !== undefined) {
      process.env.GIT_CEILING_DIRECTORIES = this.originalGitCeiling;
    } else {
      delete process.env.GIT_CEILING_DIRECTORIES;
    }

    // Remove test directory
    try {
      await fs.remove(this.path);
    } catch (error) {
      // On Windows, files may be locked - retry after a delay
      if (process.platform === 'win32') {
        await new Promise(resolve => setTimeout(resolve, 100));
        try {
          await fs.remove(this.path);
        } catch (retryError) {
          // If still fails, just log and continue - don't break tests
          console.warn(`Warning: Could not remove test directory ${this.path}`);
        }
      } else {
        throw error;
      }
    }
  }

  /**
   * Create a test workspace (factory method)
   */
  static async create(options: TestWorkspaceOptions = {}): Promise<TestWorkspace> {
    const prefix = options.prefix || 'thonnas-test';
    let testPath: string;

    if (options.useProjectWorkspace) {
      // Use in-project test-workspace/ (ignored by git)
      const workspaceRoot = path.join(__dirname, '../../test-workspace');
      testPath = path.join(workspaceRoot, `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
    } else {
      // Use system temp directory
      testPath = path.join(tmpdir(), `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
    }

    const workspace = new TestWorkspace(testPath, options);
    await workspace.setup();
    return workspace;
  }
}

/**
 * Helper for beforeEach/afterEach in tests
 * 
 * @example
 * ```typescript
 * describe('My Test', () => {
 *   let workspace: TestWorkspace;
 * 
 *   beforeEach(async () => {
 *     workspace = await TestWorkspace.create({ withGit: true });
 *   });
 * 
 *   afterEach(async () => {
 *     await workspace.cleanup();
 *   });
 * 
 *   it('should work', async () => {
 *     // Tests run in workspace.path
 *     // Git commands only see the test repo, not the parent monorepo
 *   });
 * });
 * ```
 */


