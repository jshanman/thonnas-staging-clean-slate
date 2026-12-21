/**
 * Tests for smart init location validation
 * 
 * This tests the layered security approach:
 * 1. If in git repo → must be at root
 * 2. If NOT in git repo BUT gitignored → allowed (test dirs)
 * 3. If NOT in git repo AND NOT gitignored → fail
 */

import * as fs from 'fs-extra';
import * as path from 'path';
import { execSync } from 'child_process';
import { GitValidator } from '../../src/lib/git-validator';
import { TestWorkspace } from '../helpers/test-workspace';

describe('GitValidator - Smart Init Location Validation', () => {
  let workspace: TestWorkspace;

  afterEach(async () => {
    if (workspace) {
      await workspace.cleanup();
    }
  });

  describe('ensureValidInitLocation()', () => {
    describe('Case 1: In git repo', () => {
      it('should pass when at git root', async () => {
        workspace = await TestWorkspace.create({ withGit: true });

        expect(() => GitValidator.ensureValidInitLocation()).not.toThrow();
      });

      it('should fail when in git subdirectory', async () => {
        workspace = await TestWorkspace.create({ withGit: true });

        // Create and navigate to subdirectory
        await fs.mkdirp('src/components');
        process.chdir('src/components');

        expect(() => GitValidator.ensureValidInitLocation()).toThrow(/Cannot initialize in git subdirectory/);
      });

      it('should provide helpful error with options', async () => {
        workspace = await TestWorkspace.create({ withGit: true });

        await fs.mkdirp('src/components');
        process.chdir('src/components');

        try {
          GitValidator.ensureValidInitLocation();
          fail('Should have thrown');
        } catch (error: any) {
          expect(error.message).toContain('Cannot initialize in git subdirectory');
          expect(error.message).toContain('Current directory:');
          expect(error.message).toContain('Git root:');
          expect(error.message).toContain('Options:');
          expect(error.message).toContain('cd ');
        }
      });

      it('should detect gitignored folder and require git init', async () => {
        // Simulate real-world scenario: gitignored folder WITHOUT GIT_CEILING_DIRECTORIES
        const tmpDir = require('os').tmpdir();
        const parentDir = path.join(tmpDir, `test-monorepo-${Date.now()}`);
        await fs.mkdirp(parentDir);
        
        const originalCwd = process.cwd();
        
        try {
          // Initialize git in parent (monorepo)
          execSync('git init', { cwd: parentDir, stdio: 'pipe' });
          execSync('git config user.email "test@test.com"', { cwd: parentDir, stdio: 'pipe' });
          execSync('git config user.name "Test"', { cwd: parentDir, stdio: 'pipe' });
          
          // Create .gitignore that ignores test-workspace/
          await fs.writeFile(path.join(parentDir, '.gitignore'), 'test-workspace/\n');
          execSync('git add .gitignore', { cwd: parentDir, stdio: 'pipe' });
          execSync('git commit -m "add gitignore"', { cwd: parentDir, stdio: 'pipe' });
          
          // Create gitignored subdirectory WITHOUT its own git
          const ignoredDir = path.join(parentDir, 'test-workspace', 'test-1');
          await fs.mkdirp(ignoredDir);
          
          // Navigate to ignored directory (WITHOUT setting GIT_CEILING_DIRECTORIES)
          process.chdir(ignoredDir);
          
          // This should FAIL with specific gitignored folder error
          try {
            GitValidator.ensureValidInitLocation();
            fail('Should have thrown');
          } catch (error: any) {
            // Should detect gitignored folder and provide specific guidance
            expect(error.message).toContain('Gitignored folder requires separate git repository');
            expect(error.message).toContain('ignored by the parent repository');
            expect(error.message).toContain('git init');
            expect(error.message).toContain('git add .');
            expect(error.message).toContain('git commit');
            expect(error.message).not.toContain('Options:'); // Different error from normal subdirectory
          }
        } finally {
          process.chdir(originalCwd);
          await fs.remove(parentDir);
        }
      });
    });

    describe('Case 2: Gitignored folders', () => {
      it('should PASS when gitignored folder has its own git (at root)', async () => {
        // This simulates the real-world test-workspace/ scenario AFTER running git init
        // Create parent git repo
        const tmpDir = require('os').tmpdir();
        const parentDir = path.join(tmpDir, `test-parent-${Date.now()}`);
        await fs.mkdirp(parentDir);
        
        const originalCwd = process.cwd();
        const originalCeiling = process.env.GIT_CEILING_DIRECTORIES;
        
        try {
          // Initialize git in parent
          execSync('git init', { cwd: parentDir, stdio: 'pipe' });
          execSync('git config user.email "test@test.com"', { cwd: parentDir, stdio: 'pipe' });
          execSync('git config user.name "Test"', { cwd: parentDir, stdio: 'pipe' });
          
          // Create .gitignore that ignores test-dir/
          await fs.writeFile(path.join(parentDir, '.gitignore'), 'test-dir/\n');
          execSync('git add .gitignore', { cwd: parentDir, stdio: 'pipe' });
          execSync('git commit -m "add gitignore"', { cwd: parentDir, stdio: 'pipe' });
          
          // Create ignored subdirectory WITH its own git
          const ignoredDir = path.join(parentDir, 'test-dir');
          await fs.mkdirp(ignoredDir);
          process.chdir(ignoredDir);
          
          // Initialize git in ignored directory (makes it a separate repo)
          execSync('git init', { cwd: ignoredDir, stdio: 'pipe' });
          execSync('git config user.email "test@test.com"', { cwd: ignoredDir, stdio: 'pipe' });
          execSync('git config user.name "Test"', { cwd: ignoredDir, stdio: 'pipe' });
          
          // Now we're in git root of ignored directory
          // This should PASS because we're at git root
          expect(() => GitValidator.ensureValidInitLocation()).not.toThrow();
        } finally {
          // Cleanup
          process.chdir(originalCwd);
          if (originalCeiling) {
            process.env.GIT_CEILING_DIRECTORIES = originalCeiling;
          } else {
            delete process.env.GIT_CEILING_DIRECTORIES;
          }
          await fs.remove(parentDir);
        }
      });
      
      it('should FAIL when gitignored folder has NO git', async () => {
        // This is the user's scenario - gitignored folder WITHOUT git
        const tmpDir = require('os').tmpdir();
        const parentDir = path.join(tmpDir, `test-parent-${Date.now()}`);
        await fs.mkdirp(parentDir);
        
        const originalCwd = process.cwd();
        const originalCeiling = process.env.GIT_CEILING_DIRECTORIES;
        
        try {
          // Initialize git in parent
          execSync('git init', { cwd: parentDir, stdio: 'pipe' });
          execSync('git config user.email "test@test.com"', { cwd: parentDir, stdio: 'pipe' });
          execSync('git config user.name "Test"', { cwd: parentDir, stdio: 'pipe' });
          
          // Create .gitignore that ignores test-dir/
          await fs.writeFile(path.join(parentDir, '.gitignore'), 'test-dir/\n');
          execSync('git add .gitignore', { cwd: parentDir, stdio: 'pipe' });
          execSync('git commit -m "add gitignore"', { cwd: parentDir, stdio: 'pipe' });
          
          // Create ignored subdirectory WITHOUT git
          const ignoredDir = path.join(parentDir, 'test-dir');
          await fs.mkdirp(ignoredDir);
          process.chdir(ignoredDir);
          
          // This should FAIL with specific guidance about git init
          try {
            GitValidator.ensureValidInitLocation();
            fail('Should have thrown');
          } catch (error: any) {
            expect(error.message).toContain('Gitignored folder requires');
            expect(error.message).toContain('git repository');
            expect(error.message).toContain('ignored by the parent repository');
            expect(error.message).toContain('git init');
          }
        } finally {
          // Cleanup
          process.chdir(originalCwd);
          if (originalCeiling) {
            process.env.GIT_CEILING_DIRECTORIES = originalCeiling;
          } else {
            delete process.env.GIT_CEILING_DIRECTORIES;
          }
          await fs.remove(parentDir);
        }
      });
    });

    describe('Case 3: NOT in git repo AND NOT gitignored', () => {
      it('should fail when no git at all', async () => {
        workspace = await TestWorkspace.create({ withGit: false });

        expect(() => GitValidator.ensureValidInitLocation()).toThrow(/git repository/i);
      });

      it('should fail when in subdirectory of git repo', async () => {
        // Create parent git repo
        const tmpDir = require('os').tmpdir();
        const parentDir = path.join(tmpDir, `test-parent-${Date.now()}`);
        await fs.mkdirp(parentDir);
        
        execSync('git init', { cwd: parentDir, stdio: 'pipe' });
        execSync('git config user.email "test@test.com"', { cwd: parentDir, stdio: 'pipe' });
        execSync('git config user.name "Test"', { cwd: parentDir, stdio: 'pipe' });
        
        // Create NON-IGNORED subdirectory
        const subDir = path.join(parentDir, 'src');
        await fs.mkdirp(subDir);
        
        const originalCwd = process.cwd();
        
        try {
          process.chdir(subDir);
          
          // This should FAIL because we're in a git subdirectory (not at root)
          expect(() => GitValidator.ensureValidInitLocation()).toThrow(/Cannot initialize in git subdirectory/);
        } finally {
          process.chdir(originalCwd);
          await fs.remove(parentDir);
        }
      });
    });
  });

  describe('isInGitIgnoredFolder()', () => {
    it('should return false when not in any git repo', async () => {
      workspace = await TestWorkspace.create({ withGit: false });

      expect(GitValidator.isInGitIgnoredFolder()).toBe(false);
    });

    it('should return false when in git repo at root', async () => {
      workspace = await TestWorkspace.create({ withGit: true });

      expect(GitValidator.isInGitIgnoredFolder()).toBe(false);
    });

    it('should return true when in gitignored directory', async () => {
      // Create parent repo with gitignore
      const tmpDir = require('os').tmpdir();
      const parentDir = path.join(tmpDir, `test-gitignore-${Date.now()}`);
      await fs.mkdirp(parentDir);
      
      execSync('git init', { cwd: parentDir, stdio: 'pipe' });
      execSync('git config user.email "test@test.com"', { cwd: parentDir, stdio: 'pipe' });
      execSync('git config user.name "Test"', { cwd: parentDir, stdio: 'pipe' });
      
      // Gitignore test-dir/
      await fs.writeFile(path.join(parentDir, '.gitignore'), 'test-dir/\n');
      execSync('git add .gitignore', { cwd: parentDir, stdio: 'pipe' });
      execSync('git commit -m "add gitignore"', { cwd: parentDir, stdio: 'pipe' });
      
      // Create ignored directory
      const ignoredDir = path.join(parentDir, 'test-dir');
      await fs.mkdirp(ignoredDir);
      
      const originalCwd = process.cwd();
      const originalCeiling = process.env.GIT_CEILING_DIRECTORIES;
      
      try {
        process.chdir(ignoredDir);
        
        // Even with ceiling, isInGitIgnoredFolder should detect parent
        process.env.GIT_CEILING_DIRECTORIES = parentDir;
        
        expect(GitValidator.isInGitIgnoredFolder()).toBe(true);
      } finally {
        process.chdir(originalCwd);
        if (originalCeiling) {
          process.env.GIT_CEILING_DIRECTORIES = originalCeiling;
        } else {
          delete process.env.GIT_CEILING_DIRECTORIES;
        }
        await fs.remove(parentDir);
      }
    });

    it('should return false when in non-ignored subdirectory', async () => {
      workspace = await TestWorkspace.create({ withGit: true });

      // Create non-ignored subdirectory
      await fs.mkdirp('src');
      process.chdir('src');

      expect(GitValidator.isInGitIgnoredFolder()).toBe(false);
    });
  });
});


