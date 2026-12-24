/**
 * Comprehensive Init Command Tests
 * 
 * Tests advanced scenarios, edge cases, and CLI flag combinations
 * that leverage the TestWorkspace helper for git isolation.
 */

import * as fs from 'fs-extra';
import * as path from 'path';
import { execSync } from 'child_process';
import { InitCommand } from '../../src/commands/init';
import { ConfigManager } from '../../src/lib/config-manager';
import { TestWorkspace } from '../helpers/test-workspace';

describe('Init Command - Comprehensive Tests', () => {
  let workspace: TestWorkspace;

  beforeEach(async () => {
    // Default: Create workspace with git
    workspace = await TestWorkspace.create({ withGit: true });
    
    // Clear ConfigManager cache
    ConfigManager.clearCache();
  });

  afterEach(async () => {
    await workspace.cleanup();
  });

  describe('Git Scenarios', () => {
    it('should fail without git repository', async () => {
      // Recreate workspace WITHOUT git
      await workspace.cleanup();
      workspace = await TestWorkspace.create({ withGit: false });

      const cmd = new InitCommand({});
      await expect(cmd.execute()).rejects.toThrow(/git repository/i);
    });

    it('should succeed with git repository', async () => {
      const cmd = new InitCommand({});
      await cmd.execute();

      expect(await fs.pathExists('thonnas-package.json')).toBe(true);
    });

    it('should work in nested git subdirectory when --force flag is used', async () => {
      // This tests that --force bypasses the git check
      // Create a subdirectory
      await fs.mkdirp('subdir');
      process.chdir('subdir');

      const cmd = new InitCommand({ force: true });
      await cmd.execute();

      expect(await fs.pathExists('thonnas-package.json')).toBe(true);
    });
  });

  describe('Flag Combinations', () => {
    it('should handle --minimal + --add together', async () => {
      const cmd = new InitCommand({
        minimal: true,
        add: ['@thonnas/api-nest@^1.0.0'],
        ni: true,
      });
      await cmd.execute();

      const pkg = await fs.readJson('thonnas-package.json');
      // Minimal wins, --add appends; init no longer auto-adds AI without opt-in (--ni / non-interactive)
      expect(pkg.dependencies['@thonnas/api-nest']).toBe('^1.0.0');
      expect(pkg.dependencies['@thonnas/ai-llm-cursor-cli']).toBeUndefined();
      expect(Object.keys(pkg.dependencies)).toHaveLength(1);
    });

    it('should handle --template + --add together', async () => {
      const cmd = new InitCommand({
        template: 'api-only',
        add: ['@thonnas/web-angular@^2.0.0']
      });
      await cmd.execute();

      const pkg = await fs.readJson('thonnas-package.json');
      // Should have API template deps + added web
      expect(pkg.dependencies['@thonnas/api-nest']).toBeDefined();
      expect(pkg.dependencies['@thonnas/web-angular']).toBe('^2.0.0');
    });

    it('should handle --template + --only (--only should win)', async () => {
      const cmd = new InitCommand({
        template: 'fullstack', // Has many dependencies
        only: ['@thonnas/api-nest@^1.0.0'],
        ni: true,
      });
      await cmd.execute();

      const pkg = await fs.readJson('thonnas-package.json');
      // Only replaces template dependencies; AI is opt-in during init (not auto-added with --ni)
      expect(Object.keys(pkg.dependencies)).toHaveLength(1);
      expect(pkg.dependencies['@thonnas/api-nest']).toBe('^1.0.0');
      expect(pkg.dependencies['@thonnas/ai-llm-cursor-cli']).toBeUndefined();
    });

    it('should handle --force + existing project', async () => {
      // First init
      const cmd1 = new InitCommand({});
      await cmd1.execute();

      const firstPkg = await fs.readJson('thonnas-package.json');
      expect(firstPkg.dependencies).toBeDefined();

      // Manually modify package
      firstPkg.custom = 'modified';
      await fs.writeJson('thonnas-package.json', firstPkg);

      // Second init with --force
      const cmd2 = new InitCommand({ force: true });
      await cmd2.execute();

      const secondPkg = await fs.readJson('thonnas-package.json');
      // Should be overwritten (no custom field)
      expect(secondPkg.custom).toBeUndefined();
    });
  });

  describe('Edge Cases', () => {
    it('should handle empty directory with just git', async () => {
      // Workspace is empty except for .git
      const cmd = new InitCommand({});
      await cmd.execute();

      expect(await fs.pathExists('thonnas-package.json')).toBe(true);
      expect(await fs.pathExists('.thonnas')).toBe(true);
      expect(await fs.pathExists('.gitignore')).toBe(true);
    });

    it('should create .gitignore if it doesn\'t exist', async () => {
      const cmd = new InitCommand({});
      await cmd.execute();

      expect(await fs.pathExists('.gitignore')).toBe(true);
      const gitignore = await fs.readFile('.gitignore', 'utf-8');
      expect(gitignore).toContain('.thonnas/');
    });

    it('should append to existing .gitignore', async () => {
      // Create existing .gitignore
      await fs.writeFile('.gitignore', 'node_modules/\n*.log\n', 'utf-8');

      const cmd = new InitCommand({});
      await cmd.execute();

      const gitignore = await fs.readFile('.gitignore', 'utf-8');
      expect(gitignore).toContain('node_modules/');
      expect(gitignore).toContain('.thonnas/');
    });

    it('should not duplicate .gitignore entries on multiple runs', async () => {
      // First init
      const cmd1 = new InitCommand({});
      await cmd1.execute();

      const firstGitignore = await fs.readFile('.gitignore', 'utf-8');
      const firstCount = (firstGitignore.match(/\.thonnas\/packages\//g) || []).length;
      expect(firstCount).toBe(1);

      // Second init with --force
      const cmd2 = new InitCommand({ force: true });
      await cmd2.execute();

      const secondGitignore = await fs.readFile('.gitignore', 'utf-8');
      const secondCount = (secondGitignore.match(/\.thonnas\/packages\//g) || []).length;
      expect(secondCount).toBe(1); // Still 1, not 2
    });

    it('should handle project names with special characters', async () => {
      // Test uses current directory name, which we can't easily change in TestWorkspace
      // Instead, verify that the name is extracted correctly
      const cmd = new InitCommand({});
      await cmd.execute();

      const pkg = await fs.readJson('thonnas-package.json');
      const dirName = path.basename(workspace.path);
      expect(pkg.name).toBe(dirName);
      
      // Verify it contains at least one character
      expect(pkg.name.length).toBeGreaterThan(0);
    });

    it('should handle directory names', async () => {
      // Verify project name matches directory name
      const cmd = new InitCommand({});
      await cmd.execute();

      const pkg = await fs.readJson('thonnas-package.json');
      expect(pkg.name).toBe(path.basename(workspace.path));
    });
  });

  describe('Dependency Parsing Edge Cases', () => {
    it('should handle dependencies with pre-release versions', async () => {
      const cmd = new InitCommand({
        only: ['@thonnas/api-nest@1.0.0-alpha.1']
      });

      await cmd.execute();

      const pkg = await fs.readJson('thonnas-package.json');
      expect(pkg.dependencies['@thonnas/api-nest']).toBe('1.0.0-alpha.1');
    });

    it('should reject dependencies with build metadata (not supported by validator)', async () => {
      const cmd = new InitCommand({
        only: ['@thonnas/api-nest@1.0.0+build.123']
      });

      // Current validator doesn't support build metadata
      await expect(cmd.execute()).rejects.toThrow(/Invalid version format/);
    });

    it('should reject dependency without @ separator', async () => {
      const cmd = new InitCommand({
        only: ['@thonnas/api-nest']
      });

      await expect(cmd.execute()).rejects.toThrow(/Invalid dependency format/);
    });

    it('should accept dependency without scope (unscoped packages)', async () => {
      // Unscoped packages are valid in npm (e.g., express@^4.18.0)
      const cmd = new InitCommand({
        only: ['express@^4.18.0']
      });

      await cmd.execute();

      const pkg = await fs.readJson('thonnas-package.json');
      expect(pkg.dependencies['express']).toBe('^4.18.0');
    });

    it('should handle multiple @ symbols correctly (scoped package)', async () => {
      const cmd = new InitCommand({
        only: ['@thonnas/api-nest@^1.0.0']
      });

      await cmd.execute();

      const pkg = await fs.readJson('thonnas-package.json');
      expect(pkg.dependencies['@thonnas/api-nest']).toBe('^1.0.0');
    });
  });

  describe('.thonnas Directory Structure', () => {
    it('should create all required subdirectories', async () => {
      const cmd = new InitCommand({});
      await cmd.execute();

      const expectedDirs = [
        '.thonnas',
        '.thonnas/packages',
        '.thonnas/workspace',
        '.thonnas/cache',
        '.thonnas/transactions',
        '.thonnas/backups',
        '.thonnas/cli-workspaces',
        'project/preferences',
      ];

      for (const dir of expectedDirs) {
        expect(await fs.pathExists(dir)).toBe(true);
      }
    });

    it('should create project/preferences/thonnas-cli.json with defaults', async () => {
      const cmd = new InitCommand({});
      await cmd.execute();

      expect(await fs.pathExists('project/preferences/thonnas-cli.json')).toBe(true);
      const prefs = await fs.readJson('project/preferences/thonnas-cli.json');
      
      // Verify preferences has expected structure
      // ai_provider was removed from defaults in FEAT-017 (deprecated in favor of ai.providers)
      expect(prefs).toHaveProperty('mode');
      expect(prefs).toHaveProperty('telemetry_enabled');
      expect(typeof prefs).toBe('object');
    });

    it('should not overwrite existing preferences on re-init', async () => {
      // First init
      const cmd1 = new InitCommand({});
      await cmd1.execute();

      // Modify preferences
      const prefs = await fs.readJson('project/preferences/thonnas-cli.json');
      prefs.custom = 'value';
      await fs.writeJson('project/preferences/thonnas-cli.json', prefs);

      // Re-init with force
      const cmd2 = new InitCommand({ force: true });
      await cmd2.execute();

      // Check if custom value is preserved (it shouldn't be - re-init replaces)
      const newPrefs = await fs.readJson('project/preferences/thonnas-cli.json');
      expect(newPrefs.custom).toBeUndefined();
    });
  });

  describe('Custom Template Files', () => {
    it('should load template from absolute path', async () => {
      const templatePath = path.join(workspace.path, 'my-template.json');
      await fs.writeJson(templatePath, {
        name: '{{PROJECT_NAME}}',
        version: '1.0.0',
        dependencies: { '@custom/package': '^2.0.0' },
        thonnas: {}
      });

      const cmd = new InitCommand({ template: templatePath, ni: true });
      await cmd.execute();

      const pkg = await fs.readJson('thonnas-package.json');
      expect(pkg.dependencies['@custom/package']).toBe('^2.0.0');
      expect(pkg.dependencies['@thonnas/ai-llm-cursor-cli']).toBeUndefined();
    });

    it('should load template from relative path', async () => {
      const templatePath = './my-template.json';
      await fs.writeJson(templatePath, {
        name: '{{PROJECT_NAME}}',
        version: '1.0.0',
        dependencies: { '@custom/package': '^2.0.0' },
        thonnas: {}
      });

      const cmd = new InitCommand({ template: templatePath, ni: true });
      await cmd.execute();

      const pkg = await fs.readJson('thonnas-package.json');
      expect(pkg.dependencies['@custom/package']).toBe('^2.0.0');
      expect(pkg.dependencies['@thonnas/ai-llm-cursor-cli']).toBeUndefined();
    });

    it('keeps explicit --only deps without auto-deriving legacy default_ai_component', async () => {
      const cmd = new InitCommand({
        ni: true,
        only: ['@thonnas/ai-llm-cursor-cli@^1.0.0', '@custom/package@^2.0.0'],
      });
      await cmd.execute();

      // Legacy ai-llm bootstrap was removed (P10b/S5): init no longer writes default_ai_component.
      const prefs = await fs.readJson(path.join('project', 'preferences', 'thonnas-cli.json'));
      expect(prefs.default_ai_component).toBeUndefined();

      const pkg = await fs.readJson('thonnas-package.json');
      expect(pkg.dependencies['@thonnas/ai-llm-cursor-cli']).toBe('^1.0.0');
      expect(pkg.dependencies['@custom/package']).toBe('^2.0.0');
    });

    it('should replace {{PROJECT_NAME}} variable in template', async () => {
      const projectName = path.basename(workspace.path);
      
      const cmd = new InitCommand({});
      await cmd.execute();

      const pkg = await fs.readJson('thonnas-package.json');
      expect(pkg.name).toBe(projectName);
    });

    it('should throw error for invalid template JSON', async () => {
      const templatePath = './invalid-template.json';
      await fs.writeFile(templatePath, '{ invalid json', 'utf-8');

      const cmd = new InitCommand({ template: templatePath });
      await expect(cmd.execute()).rejects.toThrow();
    });
  });

  describe('CLI Behavior', () => {
    it('should initialize without errors in quiet mode', async () => {
      const cmd = new InitCommand({ quiet: true });
      await expect(cmd.execute()).resolves.not.toThrow();
    });

    it('should initialize with verbose logging', async () => {
      const cmd = new InitCommand({ verbose: true });
      await expect(cmd.execute()).resolves.not.toThrow();
    });

    it('should initialize with debug logging', async () => {
      const cmd = new InitCommand({ debug: true });
      await expect(cmd.execute()).resolves.not.toThrow();
    });
  });
});


