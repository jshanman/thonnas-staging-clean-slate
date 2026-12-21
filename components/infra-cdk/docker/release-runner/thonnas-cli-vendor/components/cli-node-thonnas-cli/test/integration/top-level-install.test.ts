/**
 * Integration Tests: Top-Level Install Command
 * 
 * Tests the `thonnas install` command which:
 * 1. Reads dependencies from root thonnas-package.json
 * 2. Builds complete dependency graph for ALL packages
 * 3. Resolves one-of dependencies
 * 4. Installs packages in topological order
 * 
 * This is the PRIMARY command users run to set up a Thonnas project.
 */

import * as fs from 'fs-extra';
import * as path from 'path';
import { InstallCommand, InstallOptions } from '../../src/commands/install';
import { InstallationTracker, InstalledPackage } from '../../src/lib/installation-tracker';
import { PackageLoader } from '../../src/lib/package-loader';
import { Logger } from '../../src/lib/logger';
import { TestWorkspace } from '../helpers/test-workspace';
import { PackageSourceConfigManager } from '../../src/lib/package-source-config';
import { VersionResolver } from '../../src/lib/version-resolver';

// Mock PackageLoader for testing
jest.mock('../../src/lib/package-loader');
const MockPackageLoader = PackageLoader as jest.MockedClass<typeof PackageLoader>;

describe('Integration: Top-Level Install Command', () => {
  let workspace: TestWorkspace;
  let projectRoot: string;
  let tracker: InstallationTracker;
  let resolveVersionSpy: jest.SpyInstance;

  const sanitizeName = (name: string): string => name.replace(/[\\/]/g, '__');

  const createExtractedPackage = async (
    name: string,
    version: string,
    thonnasPackageOverride?: any
  ) => {
    const extractedPath = path.join(
      projectRoot,
      '.thonnas',
      '.cache',
      'extracted',
      `${sanitizeName(name)}-${version}`
    );
    await fs.ensureDir(path.join(extractedPath, 'patches', 'initial'));
    await fs.writeFile(path.join(extractedPath, 'patches', 'intent.md'), '# Mock intent\n', 'utf-8');

    const thonnasPackage =
      thonnasPackageOverride || {
        name,
        version,
        dependencies: {},
      };
    await fs.writeJSON(path.join(extractedPath, 'thonnas-package.json'), thonnasPackage, { spaces: 2 });
    await fs.writeFile(path.join(extractedPath, 'README.md'), `# ${name}\n`, 'utf-8');

    return {
      name,
      version,
      extractedPath,
      thonnasPackage,
      manifest: {
        version: '1.0.0',
        patches: [],
      },
    };
  };

  const createCommand = (overrides: Partial<InstallOptions> = {}): InstallCommand => {
    return new InstallCommand({
      verbose: false,
      debug: false,
      quiet: false,
      yes: true, // Auto-answer prompts
      projectRoot,
      ...overrides,
    });
  };

  const runCommand = async (command: InstallCommand): Promise<void> => {
    const cwd = process.cwd();
    process.chdir(projectRoot);
    try {
      await command.execute();
    } finally {
      process.chdir(cwd);
    }
  };

  const writeAndCommitPackageJson = async (content: any, message = 'update thonnas-package.json') => {
    await fs.writeJSON(path.join(projectRoot, 'thonnas-package.json'), content);
    const { execSync } = require('child_process');
    execSync('git add thonnas-package.json', { cwd: projectRoot, stdio: 'ignore' });
    execSync(`git commit -m "${message}"`, { cwd: projectRoot, stdio: 'ignore' });
  };

  beforeEach(async () => {
    // @intent Force local package mode for tests
    PackageSourceConfigManager.getInstance().useLocalPackages();
    
    // @intent Suppress logger output for cleaner test results
    jest.spyOn(Logger, 'info').mockImplementation();
    jest.spyOn(Logger, 'debug').mockImplementation();
    jest.spyOn(Logger, 'error').mockImplementation();
    jest.spyOn(Logger, 'warn').mockImplementation();

    // @intent Create isolated test workspace with git
    workspace = await TestWorkspace.create({ withGit: true });
    projectRoot = workspace.path;
    tracker = new InstallationTracker(projectRoot);

    // @intent Mock PackageLoader to avoid actual tarball extraction
    MockPackageLoader.mockClear();
    MockPackageLoader.prototype.loadPackage = jest
      .fn()
      .mockImplementation((name: string, version: string) => createExtractedPackage(name, version));

    resolveVersionSpy = jest
      .spyOn(VersionResolver.prototype, 'resolveVersion')
      .mockImplementation(async (_name: string, versionRange: string) => {
        if (versionRange === 'latest') {
          return '1.0.0';
        }
        return versionRange;
      });
  });

  afterEach(async () => {
    await workspace.cleanup();
    jest.restoreAllMocks();
    resolveVersionSpy?.mockRestore();
  });

  describe('Test 1: Read Root thonnas-package.json', () => {
    it('should read dependencies from root thonnas-package.json', async () => {
      // @intent Verify command reads root package file correctly
      const rootPackage = {
        name: 'test-project',
        version: '1.0.0',
        dependencies: {
          '@thonnas/test-package-A': '1.0.0',
          '@thonnas/test-package-B': '1.0.0',
        },
      };

      await writeAndCommitPackageJson(rootPackage);

      // @intent Create mock packages directory
      const mockPackagesDir = path.join(projectRoot, '.thonnas', 'packages', 'mocks', '@thonnas');
      await fs.ensureDir(mockPackagesDir);

      // @intent Create mock package metadata files
      for (const pkgName of ['test-package-A', 'test-package-B']) {
        const pkgDir = path.join(mockPackagesDir, pkgName);
        await fs.ensureDir(pkgDir);
        await fs.writeJSON(path.join(pkgDir, `${pkgName}-1.0.0.meta.json`), {
          name: `@thonnas/${pkgName}`,
          version: '1.0.0',
          checksums: {
            'sha512': 'mock-checksum',
          },
        });
        await fs.writeJSON(path.join(pkgDir, `${pkgName}-1.0.0.thonnas-package.json`), {
          name: `@thonnas/${pkgName}`,
          version: '1.0.0',
          dependencies: {},
        });
      }

      // @intent Mock loadPackage to simulate successful package loading
      MockPackageLoader.prototype.loadPackage = jest
        .fn()
        .mockImplementation((name: string, version: string) =>
          createExtractedPackage(name, version, {
            name,
            version,
            dependencies: {},
          })
        );

      const command = createCommand();

      // @intent Execute install command
      await runCommand(command);

      // @intent Verify both packages were processed
      expect(MockPackageLoader.prototype.loadPackage).toHaveBeenCalledWith(
        '@thonnas/test-package-A',
        '1.0.0'
      );
      expect(MockPackageLoader.prototype.loadPackage).toHaveBeenCalledWith(
        '@thonnas/test-package-B',
        '1.0.0'
      );
    });

    it('should fail gracefully if thonnas-package.json missing', async () => {
      // @intent Verify error handling when root package file missing
      const command = createCommand();

      // @intent Expect error about missing thonnas-package.json
      await expect(runCommand(command)).rejects.toThrow(/thonnas-package.json/i);
      await expect(runCommand(command)).rejects.toThrow(/No thonnas-package\.json found/i);
    });

    it('should fail if dependencies field is missing or invalid', async () => {
      // @intent Verify validation of dependencies field structure
      const invalidPackage = {
        name: 'test-project',
        version: '1.0.0',
        // Missing dependencies field
      };

      await writeAndCommitPackageJson(invalidPackage);

      const command = createCommand();

      // @intent Expect error about missing dependencies field
      await expect(runCommand(command)).rejects.toThrow(/dependencies/i);
    });

    it('should fail if dependencies field is not an object', async () => {
      // @intent Verify type validation for dependencies field
      const invalidPackage = {
        name: 'test-project',
        version: '1.0.0',
        dependencies: 'invalid', // Should be object
      };

      await writeAndCommitPackageJson(invalidPackage);

      const command = createCommand();

      // @intent Expect error about invalid dependencies format
      await expect(runCommand(command)).rejects.toThrow(/dependencies/i);
    });
  });

  describe('Test 2: Combine Multiple Root Dependencies', () => {
    it('should install multiple root dependencies', async () => {
      // @intent Test installation of multiple packages from root
      const rootPackage = {
        name: 'test-project',
        version: '1.0.0',
        dependencies: {
          '@thonnas/api-nest': '1.0.0',
          '@thonnas/web-angular': '1.0.0',
          '@thonnas/mobile-flutter': '1.0.0',
        },
      };

      await writeAndCommitPackageJson(rootPackage);

      // @intent Setup mock packages
      const mockPackagesDir = path.join(projectRoot, '.thonnas', 'packages', 'mocks', '@thonnas');
      await fs.ensureDir(mockPackagesDir);

      for (const pkgName of ['api-nest', 'web-angular', 'mobile-flutter']) {
        const pkgDir = path.join(mockPackagesDir, pkgName);
        await fs.ensureDir(pkgDir);
        await fs.writeJSON(path.join(pkgDir, `${pkgName}-1.0.0.meta.json`), {
          name: `@thonnas/${pkgName}`,
          version: '1.0.0',
          checksums: { sha512: 'mock' },
        });
        await fs.writeJSON(path.join(pkgDir, `${pkgName}-1.0.0.thonnas-package.json`), {
          name: `@thonnas/${pkgName}`,
          version: '1.0.0',
          dependencies: {},
        });
      }

      MockPackageLoader.prototype.loadPackage = jest
        .fn()
        .mockImplementation((name: string, version: string) =>
          createExtractedPackage(name, version, {
            name,
            version,
            dependencies: {},
          })
        );

      const command = createCommand();
      await runCommand(command);

      // @intent Verify all three packages were loaded
      expect(MockPackageLoader.prototype.loadPackage).toHaveBeenCalledWith('@thonnas/api-nest', '1.0.0');
      expect(MockPackageLoader.prototype.loadPackage).toHaveBeenCalledWith('@thonnas/web-angular', '1.0.0');
      expect(MockPackageLoader.prototype.loadPackage).toHaveBeenCalledWith('@thonnas/mobile-flutter', '1.0.0');
    });

    it('should merge shared dependencies (postgres used by multiple components)', async () => {
      // @intent Test deduplication of shared dependencies
      // Scenario: Both api-nest and worker depend on dbt-postgres
      // Expected: dbt-postgres installed only ONCE

      const rootPackage = {
        name: 'test-project',
        version: '1.0.0',
        dependencies: {
          '@thonnas/api-nest': '1.0.0',
          '@thonnas/worker-manager-temporal': '1.0.0',
        },
      };

      await writeAndCommitPackageJson(rootPackage);

      // @intent Setup mock packages with shared dependency
      const mockPackagesDir = path.join(projectRoot, '.thonnas', 'packages', 'mocks', '@thonnas');
      await fs.ensureDir(mockPackagesDir);

      const mockPackages = {
        'api-nest': {
          name: '@thonnas/api-nest',
          version: '1.0.0',
          dependencies: {
            '@thonnas/dbt-postgres': '1.0.0',
          },
        },
        'worker-manager-temporal': {
          name: '@thonnas/worker-manager-temporal',
          version: '1.0.0',
          dependencies: {
            '@thonnas/dbt-postgres': '1.0.0',
          },
        },
        'dbt-postgres': {
          name: '@thonnas/dbt-postgres',
          version: '1.0.0',
          dependencies: {},
        },
      };

      for (const [key, data] of Object.entries(mockPackages)) {
        const pkgDir = path.join(mockPackagesDir, key);
        await fs.ensureDir(pkgDir);
        await fs.writeJSON(path.join(pkgDir, `${key}-1.0.0.meta.json`), {
          name: data.name,
          version: data.version,
          checksums: { sha512: 'mock' },
        });
        await fs.writeJSON(path.join(pkgDir, `${key}-1.0.0.thonnas-package.json`), data);
      }

      // @intent Mock loadPackage to return package metadata
      MockPackageLoader.prototype.loadPackage = jest.fn().mockImplementation(
        async (name: string, version: string) => {
          const key = name.replace('@thonnas/', '');
          const data = mockPackages[key as keyof typeof mockPackages];
          return createExtractedPackage(name, version, data);
        }
      );

      const recordSpy = jest.spyOn(InstallationTracker.prototype, 'recordInstallation');

      const command = createCommand();
      await runCommand(command);

      // @intent Verify dbt-postgres installed only ONCE
      const postgresInstalls = recordSpy.mock.calls.filter(
        ([pkg]) => pkg.name === '@thonnas/dbt-postgres'
      );
      expect(postgresInstalls).toHaveLength(1);

      const installedNames = recordSpy.mock.calls.map(([pkg]) => pkg.name);
      expect(installedNames).toEqual(
        expect.arrayContaining([
          '@thonnas/api-nest',
          '@thonnas/worker-manager-temporal',
          '@thonnas/dbt-postgres',
        ])
      );

      recordSpy.mockRestore();
    });

    it('should install lib dependencies under .thonnas/libs and follow non-lib deps declared by libs', async () => {
      const rootPackage = {
        name: 'test-project',
        version: '1.0.0',
        dependencies: {
          '@thonnas/sdk-thonnas': '^1.0.0',
        },
      };

      await writeAndCommitPackageJson(rootPackage);

      const mockPackages = {
        'sdk-thonnas': {
          name: '@thonnas/sdk-thonnas',
          version: '1.0.0',
          dependencies: {
            '@thonnas/lib-helper': '^1.0.0',
            '@thonnas/api-nest': '^1.0.0',
          },
          thonnas: {
            package_type: 'lib',
            key: 'sdk-thonnas',
            lib_type: 'sdk',
          },
        },
        'lib-helper': {
          name: '@thonnas/lib-helper',
          version: '1.0.0',
          dependencies: {},
          thonnas: {
            package_type: 'lib',
            key: 'lib-helper',
            lib_type: 'ai-workflow-pack',
          },
        },
        'api-nest': {
          name: '@thonnas/api-nest',
          version: '1.0.0',
          dependencies: {},
          thonnas: {
            package_type: 'component',
            key: 'api-nest',
          },
        },
      };

      MockPackageLoader.prototype.loadPackage = jest.fn().mockImplementation(
        async (name: string, version: string) => {
          const key = name.replace('@thonnas/', '');
          const data = mockPackages[key as keyof typeof mockPackages];
          return createExtractedPackage(name, version, data);
        }
      );

      const recordSpy = jest.spyOn(InstallationTracker.prototype, 'recordInstallation');
      const command = createCommand();
      await runCommand(command);

      expect(await fs.pathExists(path.join(projectRoot, '.thonnas', 'libs', 'sdk-thonnas', 'thonnas-package.json'))).toBe(true);
      expect(await fs.pathExists(path.join(projectRoot, '.thonnas', 'libs', 'lib-helper', 'thonnas-package.json'))).toBe(true);

      const installedNames = recordSpy.mock.calls.map(([pkg]) => pkg.name);
      expect(installedNames).toEqual(
        expect.arrayContaining(['@thonnas/lib-helper', '@thonnas/sdk-thonnas', '@thonnas/api-nest']),
      );
      recordSpy.mockRestore();
    });
  });

  describe('Test 3: Verify Topological Order', () => {
    it('should install dependencies before dependents', async () => {
      // @intent Verify packages install in correct topological order
      const rootPackage = {
        name: 'test-project',
        version: '1.0.0',
        dependencies: {
          '@thonnas/api-nest': '1.0.0',
        },
      };

      await writeAndCommitPackageJson(rootPackage);

      // @intent Setup packages with dependency chain
      const mockPackagesDir = path.join(projectRoot, '.thonnas', 'packages', 'mocks', '@thonnas');
      await fs.ensureDir(mockPackagesDir);

      const mockPackages = {
        'api-nest': {
          name: '@thonnas/api-nest',
          version: '1.0.0',
          dependencies: {
            '@thonnas/infra-docker': '1.0.0',
          },
        },
        'infra-docker': {
          name: '@thonnas/infra-docker',
          version: '1.0.0',
          dependencies: {},
        },
      };

      for (const [key, data] of Object.entries(mockPackages)) {
        const pkgDir = path.join(mockPackagesDir, key);
        await fs.ensureDir(pkgDir);
        await fs.writeJSON(path.join(pkgDir, `${key}-1.0.0.meta.json`), {
          name: data.name,
          version: data.version,
          checksums: { sha512: 'mock' },
        });
        await fs.writeJSON(path.join(pkgDir, `${key}-1.0.0.thonnas-package.json`), data);
      }

      // @intent Track installation order
      const installationOrder: string[] = [];
      MockPackageLoader.prototype.loadPackage = jest.fn().mockImplementation(
        async (name: string, version: string) => {
          const key = name.replace('@thonnas/', '');
          const data = mockPackages[key as keyof typeof mockPackages];

          return createExtractedPackage(name, version, data);
        }
      );

      const originalRecordInstallation = InstallationTracker.prototype.recordInstallation;
      const recordSpy = jest
        .spyOn(InstallationTracker.prototype, 'recordInstallation')
        .mockImplementation(async function (this: InstallationTracker, pkg: InstalledPackage) {
          installationOrder.push(pkg.name);
          return originalRecordInstallation.call(this, pkg);
        });

      const command = createCommand();
      await runCommand(command);
      recordSpy.mockRestore();

      // @intent Verify installation order: infra-docker before api-nest
      expect(installationOrder).toHaveLength(2);
      expect(installationOrder[0]).toBe('@thonnas/infra-docker');
      expect(installationOrder[1]).toBe('@thonnas/api-nest');

      const composeIdx = installationOrder.indexOf('@thonnas/infra-docker');
      const apiIdx = installationOrder.indexOf('@thonnas/api-nest');
      expect(composeIdx).toBeLessThan(apiIdx);
    });
  });

  describe('Test 3b: Dependencies and dependencies-one-of from root only', () => {
    it('should read dependencies only from thonnas-package.json root (ignore thonnas.dependencies)', async () => {
      const rootPackage = {
        name: 'test-project',
        version: '1.0.0',
        dependencies: { '@thonnas/root-only-pkg': '1.0.0' },
      };
      await writeAndCommitPackageJson(rootPackage);

      const mockPackagesDir = path.join(projectRoot, '.thonnas', 'packages', 'mocks', '@thonnas');
      await fs.ensureDir(mockPackagesDir);

      // Package has transitive dep only under thonnas.dependencies (not at root) — must be ignored
      const mockPackages = {
        'root-only-pkg': {
          name: '@thonnas/root-only-pkg',
          version: '1.0.0',
          dependencies: {}, // root: no deps
          thonnas: {
            dependencies: { '@thonnas/ignored-transitive': '1.0.0' }, // must be ignored
          },
        },
      };

      for (const [key, data] of Object.entries(mockPackages)) {
        const pkgDir = path.join(mockPackagesDir, key);
        await fs.ensureDir(pkgDir);
        await fs.writeJSON(path.join(pkgDir, `${key}-1.0.0.meta.json`), {
          name: data.name,
          version: data.version,
          checksums: { sha512: 'mock' },
        });
        await fs.writeJSON(path.join(pkgDir, `${key}-1.0.0.thonnas-package.json`), data);
      }

      MockPackageLoader.prototype.loadPackage = jest.fn().mockImplementation(
        async (name: string, version: string) => {
          const key = name.replace('@thonnas/', '');
          const data = mockPackages[key as keyof typeof mockPackages];
          return createExtractedPackage(name, version, data);
        }
      );

      const recordSpy = jest.spyOn(InstallationTracker.prototype, 'recordInstallation');
      const command = createCommand();
      await runCommand(command);

      // Only root-only-pkg installed; thonnas.dependencies must be ignored so ignored-transitive never loaded
      expect(MockPackageLoader.prototype.loadPackage).not.toHaveBeenCalledWith(
        '@thonnas/ignored-transitive',
        expect.any(String)
      );
      expect(recordSpy).toHaveBeenCalledTimes(1);
      expect(recordSpy.mock.calls[0][0].name).toBe('@thonnas/root-only-pkg');
      recordSpy.mockRestore();
    });

    it('should read dependencies-one-of only from root (ignore thonnas.dependencies-one-of)', async () => {
      const rootPackage = {
        name: 'test-project',
        version: '1.0.0',
        dependencies: { '@thonnas/oneof-root-pkg': '1.0.0' },
      };
      await writeAndCommitPackageJson(rootPackage);

      const mockPackagesDir = path.join(projectRoot, '.thonnas', 'packages', 'mocks', '@thonnas');
      await fs.ensureDir(mockPackagesDir);

      // One-of only under thonnas — must be ignored; root has no dependencies-one-of
      const mockPackages = {
        'oneof-root-pkg': {
          name: '@thonnas/oneof-root-pkg',
          version: '1.0.0',
          dependencies: {},
          thonnas: {
            'dependencies-one-of': { storage: ['@thonnas/storage-a', '@thonnas/storage-b'] },
          },
        },
      };

      for (const [key, data] of Object.entries(mockPackages)) {
        const pkgDir = path.join(mockPackagesDir, key);
        await fs.ensureDir(pkgDir);
        await fs.writeJSON(path.join(pkgDir, `${key}-1.0.0.meta.json`), {
          name: data.name,
          version: data.version,
          checksums: { sha512: 'mock' },
        });
        await fs.writeJSON(path.join(pkgDir, `${key}-1.0.0.thonnas-package.json`), data);
      }

      MockPackageLoader.prototype.loadPackage = jest.fn().mockImplementation(
        async (name: string, version: string) => {
          const key = name.replace('@thonnas/', '');
          const data = mockPackages[key as keyof typeof mockPackages];
          return createExtractedPackage(name, version, data);
        }
      );

      const recordSpy = jest.spyOn(InstallationTracker.prototype, 'recordInstallation');
      const command = createCommand();
      await runCommand(command);

      // Only oneof-root-pkg installed; thonnas.dependencies-one-of must be ignored so no storage-* loaded
      expect(MockPackageLoader.prototype.loadPackage).not.toHaveBeenCalledWith(
        '@thonnas/storage-a',
        expect.any(String)
      );
      expect(MockPackageLoader.prototype.loadPackage).not.toHaveBeenCalledWith(
        '@thonnas/storage-b',
        expect.any(String)
      );
      expect(recordSpy).toHaveBeenCalledTimes(1);
      recordSpy.mockRestore();
    });
  });

  describe('Test 4: Handle Empty Dependencies', () => {
    it('should complete successfully with empty dependencies object', async () => {
      // @intent Verify graceful handling of projects with no dependencies
      const rootPackage = {
        name: 'test-project',
        version: '1.0.0',
        dependencies: {},
      };

      await writeAndCommitPackageJson(rootPackage);

      const command = createCommand();

      // @intent Should complete without errors
      await expect(runCommand(command)).resolves.not.toThrow();

      // @intent Verify no packages were loaded
      expect(MockPackageLoader.prototype.loadPackage).not.toHaveBeenCalled();
    });

    it('should display helpful message for empty dependencies', async () => {
      // @intent Verify user receives feedback about empty dependencies
      const rootPackage = {
        name: 'test-project',
        version: '1.0.0',
        dependencies: {},
      };

      await writeAndCommitPackageJson(rootPackage);

      const command = createCommand();
      await runCommand(command);

      // @intent Verify info message was logged
      expect(Logger.info).toHaveBeenCalledWith(
        expect.stringContaining('No dependencies')
      );
    });
  });

  describe('Test 5: Handle Invalid thonnas-package.json', () => {
    it('should fail on malformed JSON', async () => {
      // @intent Verify error handling for invalid JSON syntax
      await fs.writeFile(
        path.join(projectRoot, 'thonnas-package.json'),
        '{ invalid json syntax',
        'utf-8'
      );

      const command = createCommand();

      // @intent Expect JSON parsing error
      await expect(runCommand(command)).rejects.toThrow();
    });

    it('should fail if dependencies field has wrong type', async () => {
      // @intent Verify type validation for dependencies field
      const invalidPackage = {
        name: 'test-project',
        version: '1.0.0',
        dependencies: ['@thonnas/api-nest'], // Should be object, not array
      };

      await writeAndCommitPackageJson(invalidPackage);

      const command = createCommand();

      // @intent Expect validation error
      await expect(runCommand(command)).rejects.toThrow(/dependencies/i);
    });

    it('should fail if package versions are invalid', async () => {
      // @intent Verify version string validation
      const invalidPackage = {
        name: 'test-project',
        version: '1.0.0',
        dependencies: {
          '@thonnas/api-nest': 12345, // Should be string
        },
      };

      await writeAndCommitPackageJson(invalidPackage);

      const command = createCommand();

      // @intent Expect version validation error
      await expect(runCommand(command)).rejects.toThrow();
    });

    it('should fail gracefully if package does not exist in registry', async () => {
      // @intent Verify error handling for non-existent packages
      const rootPackage = {
        name: 'test-project',
        version: '1.0.0',
        dependencies: {
          '@thonnas/nonexistent-package': '1.0.0',
        },
      };

      await writeAndCommitPackageJson(rootPackage);

      // @intent Mock loadPackage to throw error for nonexistent package
      MockPackageLoader.prototype.loadPackage = jest.fn().mockRejectedValue(
        new Error('Package not found: @thonnas/nonexistent-package@1.0.0')
      );

      const command = createCommand();

      // @intent Expect package not found error
      await expect(runCommand(command)).rejects.toThrow(/not found/i);
    });
  });
});


