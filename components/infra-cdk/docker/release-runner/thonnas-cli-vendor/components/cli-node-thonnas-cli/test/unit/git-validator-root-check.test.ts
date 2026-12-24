/**
 * Unit tests for GitValidator root directory checking
 */

import { GitValidator } from '../../src/lib/git-validator';
import { TestWorkspace } from '../helpers/test-workspace';

describe('GitValidator - Root Directory Checking', () => {
  let workspace: TestWorkspace;

  beforeEach(async () => {
    workspace = await TestWorkspace.create({ withGit: true });
  });

  afterEach(async () => {
    await workspace.cleanup();
  });

  describe('isAtGitRoot()', () => {
    it('should return true when at git root', () => {
      // We're in the test workspace root (which has .git)
      expect(GitValidator.isAtGitRoot()).toBe(true);
    });

    it('should return false when in a subdirectory', async () => {
      // Create and navigate to subdirectory
      const fs = require('fs-extra');
      const subdir = 'src/components';
      await fs.mkdirp(subdir);
      process.chdir(subdir);

      expect(GitValidator.isAtGitRoot()).toBe(false);
    });

    it('should return false when not in a git repository', async () => {
      // Recreate workspace WITHOUT git
      await workspace.cleanup();
      workspace = await TestWorkspace.create({ withGit: false });

      expect(GitValidator.isAtGitRoot()).toBe(false);
    });
  });

  describe('ensureAtGitRoot()', () => {
    it('should not throw when at git root', () => {
      expect(() => GitValidator.ensureAtGitRoot()).not.toThrow();
    });

    it('should throw when in a subdirectory', async () => {
      // Create and navigate to subdirectory
      const fs = require('fs-extra');
      const subdir = 'src/components';
      await fs.mkdirp(subdir);
      process.chdir(subdir);

      expect(() => GitValidator.ensureAtGitRoot()).toThrow(/Must run from git repository root/);
    });

    it('should throw when not in a git repository', async () => {
      // Recreate workspace WITHOUT git
      await workspace.cleanup();
      workspace = await TestWorkspace.create({ withGit: false });

      expect(() => GitValidator.ensureAtGitRoot()).toThrow();
    });

    it('should provide helpful error message with paths', async () => {
      // Create and navigate to subdirectory
      const fs = require('fs-extra');
      const path = require('path');
      const subdir = 'src/components';
      await fs.mkdirp(subdir);
      process.chdir(subdir);

      try {
        GitValidator.ensureAtGitRoot();
        fail('Should have thrown');
      } catch (error: any) {
        expect(error.message).toContain('Must run from git repository root');
        expect(error.message).toContain('Current directory:');
        expect(error.message).toContain('Git root:');
        expect(error.message).toContain('cd ');
      }
    });
  });

  describe('getGitRoot()', () => {
    it('should return the same path when at root', () => {
      const gitRoot = GitValidator.getGitRoot();
      const cwd = process.cwd();
      
      // Normalize for comparison
      const normalizedRoot = gitRoot.replace(/\\/g, '/').toLowerCase();
      const normalizedCwd = cwd.replace(/\\/g, '/').toLowerCase();
      
      expect(normalizedRoot).toBe(normalizedCwd);
    });

    it('should return parent path when in subdirectory', async () => {
      const fs = require('fs-extra');
      const path = require('path');
      
      const originalRoot = GitValidator.getGitRoot();
      
      // Navigate to subdirectory
      const subdir = 'src/components';
      await fs.mkdirp(subdir);
      process.chdir(subdir);

      const rootFromSubdir = GitValidator.getGitRoot();
      
      // Git root should still be the same
      expect(rootFromSubdir.replace(/\\/g, '/').toLowerCase())
        .toBe(originalRoot.replace(/\\/g, '/').toLowerCase());
      
      // Current directory should be different
      expect(process.cwd()).not.toBe(rootFromSubdir);
    });
  });
});


