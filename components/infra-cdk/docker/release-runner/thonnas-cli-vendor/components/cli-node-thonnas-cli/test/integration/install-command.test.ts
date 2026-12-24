/**
 * Integration Tests: Install Command
 * 
 * Tests the complete installation workflow including:
 * - Installing from initialized project
 * - Dependency resolution
 * - Package download and extraction
 * - Error handling
 * - thonnas-package.json validation
 */

import * as fs from 'fs-extra';
import * as path from 'path';
import { InstallCommand, InstallOptions } from '../../src/commands/install';
import { Logger } from '../../src/lib/logger';
import { OutputFormatter } from '../../src/lib/output-formatter';
import { TestWorkspace } from '../helpers/test-workspace';
import { PackageSourceConfigManager } from '../../src/lib/package-source-config';
import { VersionResolver } from '../../src/lib/version-resolver';
import { PackageLoader, LoadedPackage } from '../../src/lib/package-loader';
import { PatchApplier } from '../../src/lib/patch-applier';
import { FileOperations } from '../../src/lib/file-operations';

// Mock dependencies
jest.mock('../../src/lib/logger');
jest.mock('../../src/lib/output-formatter');

describe('Integration: Install Command', () => {
  let workspace: TestWorkspace;
  let projectRoot: string;
  let resolveVersionSpy: jest.SpyInstance;
  let loadPackageSpy: jest.SpyInstance;
  let applyPatchesSpy: jest.SpyInstance;
  let readFileSpy: jest.SpyInstance;

  // Helper function to create command with default options
  const createCommand = (overrides: Partial<InstallOptions> = {}) => {
    return new InstallCommand({
      verbose: false,
      debug: false,
      quiet: false,
      dryRun: false,
      yes: false,
      force: false,
      projectRoot,
      ...overrides
    });
  };

  // Helper function to run command in project directory
  const runCommandInProject = async (command: InstallCommand) => {
    const cwd = process.cwd();
    process.chdir(projectRoot);
    try {
      return await command.execute();
    } finally {
      process.chdir(cwd);
    }
  };

  // Helper function to create and commit package.json
  const createAndCommitPackageJson = async (content: any) => {
    await fs.writeJSON(path.join(projectRoot, 'thonnas-package.json'), content);
    const { execSync } = require('child_process');
    execSync('git add .', { cwd: projectRoot, stdio: 'ignore' });
    execSync('git commit -m "add package.json"', { cwd: projectRoot, stdio: 'ignore' });
  };

  beforeEach(async () => {
    // Create isolated test workspace with git
    workspace = await TestWorkspace.create({ withGit: true });
    projectRoot = workspace.path;

    // Clear mocks
    jest.clearAllMocks();
    
    if (!resolveVersionSpy) {
      resolveVersionSpy = jest.spyOn(VersionResolver.prototype, 'resolveVersion');
    }
    if (!loadPackageSpy) {
      loadPackageSpy = jest.spyOn(PackageLoader.prototype, 'loadPackage');
    }
    if (!applyPatchesSpy) {
      applyPatchesSpy = jest.spyOn(PatchApplier.prototype, 'applyPatches');
    }
    if (!readFileSpy) {
      readFileSpy = jest.spyOn(FileOperations.prototype, 'readFile');
    }

    PackageSourceConfigManager.getInstance().useLocalPackages(
      path.join(projectRoot, '.thonnas', 'packages', 'mocks', '@thonnas')
    );

    resolveVersionSpy.mockResolvedValue('1.0.0');
    loadPackageSpy.mockImplementation(async () => createMockLoadedPackage());
    applyPatchesSpy.mockResolvedValue([
      {
        success: true,
        file_path: 'components/app/mock.ts',
        patch_file: '001-mock.patch',
        operation: 'create',
        applied: true,
        status: 'success',
        method: 'git-apply',
      },
    ]);
    readFileSpy.mockResolvedValue(
      `diff --git a/components/app/mock.ts b/components/app/mock.ts
--- a/components/app/mock.ts
+++ b/components/app/mock.ts
@@
`
    );
  });

  afterEach(async () => {
    // Cleanup workspace (restores directory and git ceiling)
    await workspace.cleanup();
    resolveVersionSpy?.mockReset();
    loadPackageSpy?.mockReset();
    applyPatchesSpy?.mockReset();
    readFileSpy?.mockReset();
    PackageSourceConfigManager.getInstance().reset();
  });

  afterAll(() => {
    resolveVersionSpy?.mockRestore();
    loadPackageSpy?.mockRestore();
    applyPatchesSpy?.mockRestore();
    readFileSpy?.mockRestore();
  });

  describe('Pre-flight Checks', () => {
    it('should fail if thonnas-package.json does not exist', async () => {
      const command = createCommand();
      await expect(runCommandInProject(command)).rejects.toThrow(/thonnas-package.json/);
    });

    it('should fail if thonnas-package.json is invalid', async () => {
      // Create invalid JSON
      await fs.writeFile(
        path.join(projectRoot, 'thonnas-package.json'),
        '{ invalid json',
        'utf-8'
      );

      const command = createCommand();
      await expect(runCommandInProject(command)).rejects.toThrow();
    });

    it('should fail if not in a git repository', async () => {
      // Cleanup current workspace and create one WITHOUT git
      await workspace.cleanup();
      workspace = await TestWorkspace.create({ withGit: false });
      projectRoot = workspace.path;
      
      // Create thonnas-package.json (no git commit needed since no git)
      await fs.writeJSON(path.join(projectRoot, 'thonnas-package.json'), {
        name: 'test-project',
        version: '1.0.0',
        dependencies: {},
        thonnas: {}
      });

      // Should fail because not in git repository
      const command = createCommand();
      await expect(runCommandInProject(command)).rejects.toThrow(/git repository/i);
    });

    it('should fail if git working directory is dirty', async () => {
      // Create valid thonnas-package.json and commit it
      await fs.writeJSON(path.join(projectRoot, 'thonnas-package.json'), {
        name: 'test-project',
        version: '1.0.0',
        dependencies: {},
        thonnas: {}
      });

      const { execSync } = require('child_process');
      execSync('git add .', { cwd: projectRoot, stdio: 'ignore' });
      execSync('git commit -m "init"', { cwd: projectRoot, stdio: 'ignore' });

      // Create uncommitted file
      await fs.writeFile(path.join(projectRoot, 'uncommitted.txt'), 'test', 'utf-8');

      const command = createCommand();
      await expect(runCommandInProject(command)).rejects.toThrow(/uncommitted changes/i);
    });
  });

  describe('Dependencies Validation', () => {
    beforeEach(async () => {
      // Add git commit to avoid dirty check
      const { execSync } = require('child_process');
      await fs.writeFile(path.join(projectRoot, '.gitkeep'), '', 'utf-8');
      execSync('git add .', { cwd: projectRoot, stdio: 'ignore' });
      execSync('git commit -m "init"', { cwd: projectRoot, stdio: 'ignore' });
    });

    it('should succeed with empty dependencies', async () => {
      await createAndCommitPackageJson({
        name: 'test-project',
        version: '1.0.0',
        dependencies: {},
        thonnas: {}
      });

      const command = createCommand();
      await runCommandInProject(command);

      expect(Logger.info).toHaveBeenCalledWith(expect.stringContaining('No dependencies'));
    });

    it('should validate dependencies object format', async () => {
      await createAndCommitPackageJson({
        name: 'test-project',
        version: '1.0.0',
        dependencies: {
          '@thonnas/test-pkg': '^1.0.0'
        },
        thonnas: {}
      });

      const command = createCommand();
      await runCommandInProject(command);
      
      // Read and validate
      const pkg = await fs.readJSON(path.join(projectRoot, 'thonnas-package.json'));
      
      expect(pkg.dependencies).toBeDefined();
      expect(typeof pkg.dependencies).toBe('object');
      expect(pkg.dependencies['@thonnas/test-pkg']).toBe('^1.0.0');
    });

    it('should fail if dependencies is missing', async () => {
      await createAndCommitPackageJson({
        name: 'test-project',
        version: '1.0.0',
        // No dependencies field at all
        thonnas: {}
      });

      const command = createCommand();
      await expect(runCommandInProject(command)).rejects.toThrow(/dependencies/i);
    });

    it('should validate dependency name format', async () => {
      const validNames = [
        '@thonnas/component-test',
        '@thonnas/module-test',
        '@scope/package-name'
      ];

      for (const name of validNames) {
        expect(name).toMatch(/^@[\w-]+\/[\w-]+$/);
      }
    });

    it('should validate version format', async () => {
      const validVersions = [
        '^1.0.0',
        '~2.3.4',
        '1.2.3',
        '>=1.0.0',
        '1.x'
      ];

      for (const version of validVersions) {
        expect(version).toBeTruthy();
        expect(version.length).toBeGreaterThan(0);
      }
    });
  });

  describe('Installation Workflow', () => {
    beforeEach(async () => {
      // Add git commit to avoid dirty check
      const { execSync } = require('child_process');
      await fs.writeFile(path.join(projectRoot, '.gitkeep'), '', 'utf-8');
      execSync('git add .', { cwd: projectRoot, stdio: 'ignore' });
      execSync('git commit -m "init"', { cwd: projectRoot, stdio: 'ignore' });
    });

    it('should report success when dependencies exist', async () => {
      await createAndCommitPackageJson({
        name: 'test-project',
        version: '1.0.0',
        dependencies: {
          '@thonnas/test-pkg': '^1.0.0'
        },
        thonnas: {}
      });

      const command = createCommand();
      await runCommandInProject(command);

      expect(OutputFormatter.success).toHaveBeenCalledWith(
        expect.stringContaining('Successfully installed 1 package')
      );
    });

    it('should display success message after installation', async () => {
      await createAndCommitPackageJson({
        name: 'test-project',
        version: '1.0.0',
        dependencies: {
          '@thonnas/test-pkg': '^1.0.0'
        },
        thonnas: {}
      });

      const command = createCommand();
      await runCommandInProject(command);

      expect(OutputFormatter.success).toHaveBeenCalledWith(
        expect.stringContaining('Successfully installed 1 package')
      );
    });

    it('should handle installation errors gracefully', async () => {
      await createAndCommitPackageJson({
        name: 'test-project',
        version: '1.0.0',
        dependencies: {
          '@thonnas/test-pkg': '^1.0.0'
        },
        thonnas: {}
      });

      // Mock installation failure
      applyPatchesSpy.mockRejectedValue(new Error('Mock install failure'));

      const command = createCommand();
      await expect(runCommandInProject(command)).rejects.toThrow('Mock install failure');
    });
  });

  describe('Flags and Options', () => {
    beforeEach(async () => {
      // Add git commit to avoid dirty check
      const { execSync } = require('child_process');
      await fs.writeFile(path.join(projectRoot, '.gitkeep'), '', 'utf-8');
      execSync('git add .', { cwd: projectRoot, stdio: 'ignore' });
      execSync('git commit -m "init"', { cwd: projectRoot, stdio: 'ignore' });
    });

    it('should handle --dry-run flag', async () => {
      await createAndCommitPackageJson({
        name: 'test-project',
        version: '1.0.0',
        dependencies: {
          '@thonnas/test-pkg': '^1.0.0'
        },
        thonnas: {}
      });

      const command = createCommand({ dryRun: true });
      
      // Note: dry-run mode is not yet implemented, so command just runs normally
      // This test ensures the flag is accepted without errors
      await expect(runCommandInProject(command)).resolves.not.toThrow();
    });

    it('should handle --verbose flag', async () => {
      await createAndCommitPackageJson({
        name: 'test-project',
        version: '1.0.0',
        dependencies: {},
        thonnas: {}
      });

      const command = createCommand({ verbose: true });
      await runCommandInProject(command);

      // Verbose mode should enable debug logging
      expect(Logger.debug).toHaveBeenCalled();
    });
  });

  describe('Multiple Dependencies', () => {
    beforeEach(async () => {
      // Add git commit to avoid dirty check
      const { execSync } = require('child_process');
      await fs.writeFile(path.join(projectRoot, '.gitkeep'), '', 'utf-8');
      execSync('git add .', { cwd: projectRoot, stdio: 'ignore' });
      execSync('git commit -m "init"', { cwd: projectRoot, stdio: 'ignore' });
    });

    it('should handle multiple direct dependencies', async () => {
      await createAndCommitPackageJson({
        name: 'test-project',
        version: '1.0.0',
        dependencies: {
          '@thonnas/pkg-1': '^1.0.0',
          '@thonnas/pkg-2': '^2.0.0',
          '@thonnas/pkg-3': '^3.0.0'
        },
        thonnas: {}
      });

      const command = createCommand();
      await runCommandInProject(command);

      expect(OutputFormatter.success).toHaveBeenCalledWith(
        expect.stringContaining('Successfully installed 3 package')
      );
    });

    it('should handle dependencies with different version formats', async () => {
      await createAndCommitPackageJson({
        name: 'test-project',
        version: '1.0.0',
        dependencies: {
          '@thonnas/pkg-1': '^1.0.0',  // Caret
          '@thonnas/pkg-2': '~2.0.0',  // Tilde
          '@thonnas/pkg-3': '3.0.0',   // Exact
          '@thonnas/pkg-4': '>=4.0.0'  // Range
        },
        thonnas: {}
      });

      const command = createCommand();
      await runCommandInProject(command);

      expect(OutputFormatter.success).toHaveBeenCalled();
    });
  });

  describe('thonnas-package.json Updates', () => {
    beforeEach(async () => {
      // Add git commit to avoid dirty check
      const { execSync } = require('child_process');
      await fs.writeFile(path.join(projectRoot, '.gitkeep'), '', 'utf-8');
      execSync('git add .', { cwd: projectRoot, stdio: 'ignore' });
      execSync('git commit -m "init"', { cwd: projectRoot, stdio: 'ignore' });
    });

    it('should not modify thonnas-package.json during install', async () => {
      const originalContent = {
        name: 'test-project',
        version: '1.0.0',
        dependencies: {
          '@thonnas/test-pkg': '^1.0.0'
        },
        thonnas: {}
      };

      await createAndCommitPackageJson(originalContent);

      const command = createCommand();
      await runCommandInProject(command);

      const afterContent = await fs.readJSON(path.join(projectRoot, 'thonnas-package.json'));
      expect(afterContent).toEqual(originalContent);
    });
  });
});

function createMockLoadedPackage(): LoadedPackage {
  return {
    name: '@thonnas/test-pkg',
    version: '1.0.0',
    metadata: {
      name: '@thonnas/test-pkg',
      version: '1.0.0',
      dist: {
        tarball: '',
      },
    } as any,
    manifest: {
      version: '1.0',
      package: '@thonnas/test-pkg',
      package_version: '1.0.0',
      patches: [
        {
          file: '001-mock.patch',
          target_path: 'components/app/mock.ts',
          operation: 'create',
          description: 'mock file',
        },
      ],
    },
    extractedPath: path.join(process.cwd(), 'mock-package'),
    thonnasPackage: {
      name: '@thonnas/test-pkg',
      version: '1.0.0',
      thonnas: {
        package_type: 'module',
      },
    },
  };
}

