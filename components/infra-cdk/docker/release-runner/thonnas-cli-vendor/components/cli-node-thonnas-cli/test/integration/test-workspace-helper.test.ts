/**
 * Tests for TestWorkspace helper to verify git isolation
 */

import { TestWorkspace } from '../helpers/test-workspace';
import { execSync } from 'child_process';
import * as path from 'path';

describe('TestWorkspace Helper', () => {
  describe('Git isolation', () => {
    let workspace: TestWorkspace;

    afterEach(async () => {
      if (workspace) {
        await workspace.cleanup();
      }
    });

    it('should create workspace without git when withGit=false', async () => {
      workspace = await TestWorkspace.create({ withGit: false });

      // Verify we're in the test workspace (normalize so /var vs /private/var on macOS compare equal)
      const norm = (p: string) => path.resolve(p).replace(/^\/private/, '');
      expect(norm(process.cwd())).toBe(norm(workspace.path));

      // Verify git does NOT see a repository
      expect(() => {
        execSync('git rev-parse --is-inside-work-tree', { 
          cwd: workspace.path, 
          stdio: 'pipe' 
        });
      }).toThrow(/not a git repository/);
    });

    it('should create workspace with git when withGit=true', async () => {
      workspace = await TestWorkspace.create({ withGit: true });

      // Verify we're in the test workspace (normalize so /var vs /private/var on macOS compare equal)
      const norm = (p: string) => path.resolve(p).replace(/^\/private/, '');
      expect(norm(process.cwd())).toBe(norm(workspace.path));

      // Verify git DOES see a repository
      const result = execSync('git rev-parse --is-inside-work-tree', {
        cwd: workspace.path,
        encoding: 'utf-8',
        stdio: 'pipe',
      });
      expect(result.trim()).toBe('true');

      // Verify the git root is the test workspace (not parent monorepo)
      const gitRoot = execSync('git rev-parse --show-toplevel', {
        cwd: workspace.path,
        encoding: 'utf-8',
        stdio: 'pipe',
      }).trim();

      expect(norm(gitRoot)).toBe(norm(workspace.path));
    });

    it('should restore original directory and git ceiling after cleanup', async () => {
      const originalCwd = process.cwd();
      const originalGitCeiling = process.env.GIT_CEILING_DIRECTORIES;

      workspace = await TestWorkspace.create({ withGit: true });
      
      // We're now in test workspace
      expect(process.cwd()).not.toBe(originalCwd);
      expect(process.env.GIT_CEILING_DIRECTORIES).toBeDefined();

      await workspace.cleanup();

      // After cleanup, we're back to original
      expect(process.cwd()).toBe(originalCwd);
      expect(process.env.GIT_CEILING_DIRECTORIES).toBe(originalGitCeiling);
    });

    it('should create different workspaces with unique paths', async () => {
      const originalCwd = process.cwd();
      
      // Create first workspace
      const workspace1 = await TestWorkspace.create();
      const path1 = workspace1.path;
      await workspace1.cleanup();
      
      // Back to original directory
      process.chdir(originalCwd);
      
      // Create second workspace
      const workspace2 = await TestWorkspace.create();
      const path2 = workspace2.path;
      await workspace2.cleanup();
      
      // Verify they had different paths
      expect(path1).not.toBe(path2);
      
      // Restore to original directory
      process.chdir(originalCwd);
    });
  });

  describe('Project workspace option', () => {
    let workspace: TestWorkspace;

    afterEach(async () => {
      if (workspace) {
        await workspace.cleanup();
      }
    });

    it('should create workspace in project test-workspace/ when useProjectWorkspace=true', async () => {
      workspace = await TestWorkspace.create({ 
        useProjectWorkspace: true,
        withGit: false 
      });

      // Should be in components/cli-node-thonnas-cli/test-workspace/
      expect(workspace.path).toContain('test-workspace');
      expect(workspace.path).toContain('thonnas-test');
    });

    it('should create workspace in system temp when useProjectWorkspace=false', async () => {
      workspace = await TestWorkspace.create({ 
        useProjectWorkspace: false,
        withGit: false 
      });

      // Should be in system temp directory
      const { tmpdir } = require('os');
      expect(workspace.path.startsWith(tmpdir())).toBe(true);
    });
  });
});


