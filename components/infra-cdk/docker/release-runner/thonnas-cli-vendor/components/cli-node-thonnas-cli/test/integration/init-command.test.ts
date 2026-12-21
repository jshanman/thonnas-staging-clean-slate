/**
 * Integration tests for init command
 */

import * as fs from 'fs-extra';
import * as path from 'path';
import { InitCommand } from '../../src/commands/init';
import { Template } from '../../src/lib/types';
import { ConfigManager } from '../../src/lib/config-manager';
import { TestWorkspace } from '../helpers/test-workspace';

describe('Init Command Integration', () => {
  let workspace: TestWorkspace;
  let testDir: string;

  beforeEach(async () => {
    // Create isolated test workspace with git
    workspace = await TestWorkspace.create({ withGit: true });
    testDir = workspace.path;

    // Clear ConfigManager cache to avoid test pollution
    ConfigManager.clearCache();
  });

  afterEach(async () => {
    // Cleanup workspace (restores directory and git ceiling)
    await workspace.cleanup();
  });

  it('should create thonnas-package.json with default dependencies', async () => {
    const cmd = new InitCommand({});
    await cmd.execute();

    expect(await fs.pathExists('thonnas-package.json')).toBe(true);

    const pkg = await fs.readJson('thonnas-package.json');
    expect(pkg.name).toBe(path.basename(testDir));
    expect(pkg.version).toBe('1.0.0');
    expect(pkg.thonnas).toBeDefined();
    expect(pkg.dependencies).toBeDefined();
    expect(typeof pkg.dependencies).toBe('object');
    expect(pkg.dependencies['@thonnas/arch-thonnas']).toBe('^0.3.0-beta.27');
    expect(pkg.dependencies['@thonnas/sdlc-thonnas']).toBe('^0.2.0-beta.3');
  });

  it('writes thonnas.root_domain when --root-domain is provided', async () => {
    const cmd = new InitCommand({ rootDomain: 'example.com', ni: true });
    await cmd.execute();

    const pkg = await fs.readJson('thonnas-package.json');
    expect(pkg.thonnas.root_domain).toBe('example.com');
  });

  it('does not set thonnas.root_domain when --root-domain is omitted', async () => {
    const cmd = new InitCommand({ ni: true });
    await cmd.execute();

    const pkg = await fs.readJson('thonnas-package.json');
    expect(pkg.thonnas.root_domain).toBeUndefined();
  });

  it('should create thonnas-package.json with minimal template', async () => {
    const cmd = new InitCommand({ minimal: true, ni: true });
    await cmd.execute();

    expect(await fs.pathExists('thonnas-package.json')).toBe(true);

    const pkg = await fs.readJson('thonnas-package.json');
    expect(pkg.dependencies).toEqual({});
  });

  it('should use fullstack template', async () => {
    const cmd = new InitCommand({ template: 'fullstack' });
    await cmd.execute();

    expect(await fs.pathExists('thonnas-package.json')).toBe(true);

    const pkg = await fs.readJson('thonnas-package.json');
    expect(Object.keys(pkg.dependencies).length).toBeGreaterThan(5);
    expect(pkg.dependencies['@thonnas/api-nest']).toBe('^0.1.0');
    expect(pkg.dependencies['@thonnas/web-angular']).toBe('^0.1.0');
    expect(pkg.dependencies['@thonnas/mobile-flutter']).toBe('^0.1.0');
    expect(pkg.dependencies['@thonnas/tm-user']).toBe('^0.1.0');
  });

  it('should use fullstack-web template with tm-user and without mobile-flutter', async () => {
    const cmd = new InitCommand({ template: 'fullstack-web' });
    await cmd.execute();

    expect(await fs.pathExists('thonnas-package.json')).toBe(true);

    const pkg = await fs.readJson('thonnas-package.json');
    expect(pkg.dependencies['@thonnas/api-nest']).toBe('^0.1.0');
    expect(pkg.dependencies['@thonnas/web-angular']).toBe('^0.1.0');
    expect(pkg.dependencies['@thonnas/tm-user']).toBe('^0.1.0');
    expect(pkg.dependencies['@thonnas/mobile-flutter']).toBeUndefined();
  });

  it('should use api-only template', async () => {
    const cmd = new InitCommand({ template: 'api-only' });
    await cmd.execute();

    expect(await fs.pathExists('thonnas-package.json')).toBe(true);

    const pkg = await fs.readJson('thonnas-package.json');
    expect(pkg.dependencies['@thonnas/api-nest']).toBe('^0.1.0');
    expect(pkg.dependencies['@thonnas/dbt-mongo']).toBe('^0.1.0');
    expect(pkg.dependencies['@thonnas/web-angular']).toBeUndefined();
    expect(pkg.dependencies['@thonnas/mobile-flutter']).toBeUndefined();
  });

  it('should append dependency with --add flag', async () => {
    const cmd = new InitCommand({
      add: ['@thonnas/api-nest@^1.0.0']
    });
    await cmd.execute();

    expect(await fs.pathExists('thonnas-package.json')).toBe(true);

    const pkg = await fs.readJson('thonnas-package.json');
    expect(pkg.dependencies['@thonnas/arch-thonnas']).toBe('^0.3.0-beta.27');
    expect(pkg.dependencies['@thonnas/sdlc-thonnas']).toBe('^0.2.0-beta.3');
    expect(pkg.dependencies['@thonnas/api-nest']).toBe('^1.0.0');
  });

  it('should support multiple --add flags', async () => {
    const cmd = new InitCommand({
      add: [
        '@thonnas/api-nest@^1.0.0',
        '@thonnas/web-angular@^2.0.0'
      ]
    });
    await cmd.execute();

    expect(await fs.pathExists('thonnas-package.json')).toBe(true);

    const pkg = await fs.readJson('thonnas-package.json');
    expect(pkg.dependencies['@thonnas/api-nest']).toBe('^1.0.0');
    expect(pkg.dependencies['@thonnas/web-angular']).toBe('^2.0.0');
  });

  it('should replace dependencies with --only flag', async () => {
    const cmd = new InitCommand({
      only: ['@thonnas/api-nest@^1.0.0']
    });
    await cmd.execute();

    expect(await fs.pathExists('thonnas-package.json')).toBe(true);

    const pkg = await fs.readJson('thonnas-package.json');
    expect(pkg.dependencies).toEqual({
      '@thonnas/api-nest': '^1.0.0',
    });
  });

  it('should support multiple --only flags', async () => {
    const cmd = new InitCommand({
      only: [
        '@thonnas/api-nest@^1.0.0',
        '@thonnas/dbt-postgres@^1.0.0'
      ]
    });
    await cmd.execute();

    expect(await fs.pathExists('thonnas-package.json')).toBe(true);

    const pkg = await fs.readJson('thonnas-package.json');
    expect(pkg.dependencies).toEqual({
      '@thonnas/api-nest': '^1.0.0',
      '@thonnas/dbt-postgres': '^1.0.0',
    });
  });

  it('should load custom template from file path', async () => {
    // Create custom template file
    const customTemplate: Template = {
      name: '{{PROJECT_NAME}}',
      version: '1.0.0',
      dependencies: { '@custom/pkg': '1.0.0' },
      thonnas: {}
    };
    await fs.writeJson('custom.json', customTemplate);

    const cmd = new InitCommand({ template: 'custom.json' });
    await cmd.execute();

    expect(await fs.pathExists('thonnas-package.json')).toBe(true);

    const pkg = await fs.readJson('thonnas-package.json');
    expect(pkg.dependencies).toEqual({
      '@custom/pkg': '1.0.0',
    });
  });

  it('should reject invalid dependency format', async () => {
    const cmd = new InitCommand({
      add: ['invalid-pkg']
    });

    await expect(cmd.execute()).rejects.toThrow('Invalid dependency format');
  });

  it('should throw error when thonnas-package.json already exists', async () => {
    // Create existing package file
    await fs.writeJson('thonnas-package.json', { name: 'existing' });

    const cmd = new InitCommand({});
    await expect(cmd.execute()).rejects.toThrow();
  });

  it('should allow reinit with --force flag', async () => {
    // Create existing package file
    await fs.writeJson('thonnas-package.json', { name: 'existing' });

    const cmd = new InitCommand({ force: true });
    await cmd.execute();

    // Should succeed and overwrite
    const pkg = await fs.readJson('thonnas-package.json');
    expect(pkg.name).toBe(path.basename(testDir));
  });

  it('should throw error when not in git repository', async () => {
    // Cleanup current workspace and create one WITHOUT git
    await workspace.cleanup();
    workspace = await TestWorkspace.create({ withGit: false });
    testDir = workspace.path;

    const cmd = new InitCommand({});
    await expect(cmd.execute()).rejects.toThrow('Not a git repository');
  });

  it('should create .thonnas/ directory structure', async () => {
    const cmd = new InitCommand({});
    await cmd.execute();

    expect(await fs.pathExists('.thonnas')).toBe(true);
    expect(await fs.pathExists('.thonnas/packages')).toBe(true);
    expect(await fs.pathExists('.thonnas/workspace')).toBe(true);
    expect(await fs.pathExists('.thonnas/cache')).toBe(true);
    expect(await fs.pathExists('.thonnas/transactions')).toBe(true);
    expect(await fs.pathExists('.thonnas/backups')).toBe(true);
    expect(await fs.pathExists('.thonnas/cli-workspaces')).toBe(true);
  });

  it('should create .thonnas/installed-packages.json with empty manifest', async () => {
    const cmd = new InitCommand({});
    await cmd.execute();

    expect(await fs.pathExists('.thonnas/installed-packages.json')).toBe(true);
    const manifest = await fs.readJson('.thonnas/installed-packages.json');
    expect(manifest.version).toBe('1.0');
    expect(manifest.packages).toEqual({});
  });

  it('should create project/preferences/thonnas-cli.json', async () => {
    const cmd = new InitCommand({});
    await cmd.execute();

    expect(await fs.pathExists('project/preferences/thonnas-cli.json')).toBe(true);

    const prefs = await fs.readJson('project/preferences/thonnas-cli.json');
    expect(prefs).toBeDefined();
  });

  it('should update .gitignore with required entries', async () => {
    const cmd = new InitCommand({});
    await cmd.execute();

    expect(await fs.pathExists('.gitignore')).toBe(true);

    const gitignore = await fs.readFile('.gitignore', 'utf-8');
    expect(gitignore).toContain('.thonnas/packages/');
    expect(gitignore).toContain('.thonnas/workspace/');
    expect(gitignore).toContain('.thonnas/cache/');
    expect(gitignore).toContain('.thonnas/libs/');
    expect(gitignore).toContain('**/.thonnas/.lock');
    expect(gitignore).toContain('**/.thonnas/backups/');
    expect(gitignore).toContain('**/.thonnas/transactions/');
    expect(gitignore).toContain('.agents/*');
    expect(await fs.pathExists('.thonnas/libs')).toBe(true);
  });

  it('should not duplicate .gitignore entries on re-init', async () => {
    // First init
    const cmd1 = new InitCommand({});
    await cmd1.execute();

    const gitignoreAfterFirst = await fs.readFile('.gitignore', 'utf-8');
    const firstCount = (gitignoreAfterFirst.match(/\.thonnas\/packages\//g) || []).length;
    expect(firstCount).toBe(1);

    // Force re-init
    const cmd2 = new InitCommand({ force: true });
    await cmd2.execute();

    const gitignoreAfterSecond = await fs.readFile('.gitignore', 'utf-8');
    const secondCount = (gitignoreAfterSecond.match(/\.thonnas\/packages\//g) || []).length;
    expect(secondCount).toBe(1); // Should still be 1, not 2
  });

  it('should NOT install dependencies (installation handled separately)', async () => {
    const cmd = new InitCommand({});
    await cmd.execute();

    // Verify components/ directory doesn't exist (no installation happened)
    expect(await fs.pathExists('components')).toBe(false);

    // Verify no packages in .thonnas/packages/
    const packagesDir = path.join('.thonnas', 'packages');
    const packagesContent = await fs.readdir(packagesDir);
    expect(packagesContent.length).toBe(0);
  });

  it('should handle --minimal flag overriding --template', async () => {
    const cmd = new InitCommand({
      template: 'fullstack',
      minimal: true
    });
    await cmd.execute();

    const pkg = await fs.readJson('thonnas-package.json');
    expect(pkg.dependencies).toEqual({});
  });

  it('should throw error for non-existent template', async () => {
    const cmd = new InitCommand({ template: 'nonexistent' });
    await expect(cmd.execute()).rejects.toThrow('Template not found');
  });

  it('should accept dependencies with different version prefixes', async () => {
    const cmd = new InitCommand({
      only: [
        '@thonnas/api-nest@^1.0.0',
        '@thonnas/web-angular@~2.5.3',
        '@thonnas/mobile-flutter@1.2.3'
      ]
    });

    await cmd.execute();

    const pkg = await fs.readJson('thonnas-package.json');
    expect(pkg.dependencies['@thonnas/api-nest']).toBe('^1.0.0');
    expect(pkg.dependencies['@thonnas/web-angular']).toBe('~2.5.3');
    expect(pkg.dependencies['@thonnas/mobile-flutter']).toBe('1.2.3');
  });

  it('should set project name from directory name', async () => {
    const cmd = new InitCommand({});
    await cmd.execute();

    const pkg = await fs.readJson('thonnas-package.json');
    expect(pkg.name).toBe(path.basename(testDir));
  });

  it('should not add default AI component when init with --ni (non-interactive smoke path)', async () => {
    const cmd = new InitCommand({ ni: true });
    await cmd.execute();

    const prefsPath = path.join('project', 'preferences', 'thonnas-cli.json');
    expect(await fs.pathExists(prefsPath)).toBe(true);
    const prefs = await fs.readJson(prefsPath);
    expect(prefs.default_ai_component).toBeUndefined();

    const pkg = await fs.readJson('thonnas-package.json');
    expect(pkg.dependencies['@thonnas/ai-llm-cursor-cli']).toBeUndefined();
  });

  it('keeps explicit --only deps without auto-deriving legacy default_ai_component', async () => {
    const cmd = new InitCommand({
      ni: true,
      only: ['@thonnas/ai-llm-cursor-cli@^1.0.0'],
    });
    await cmd.execute();

    // Legacy ai-llm bootstrap was removed (P10b/S5): init no longer writes default_ai_component.
    const prefs = await fs.readJson(path.join('project', 'preferences', 'thonnas-cli.json'));
    expect(prefs.default_ai_component).toBeUndefined();

    const pkg = await fs.readJson('thonnas-package.json');
    expect(pkg.dependencies['@thonnas/ai-llm-cursor-cli']).toBe('^1.0.0');
  });
});


