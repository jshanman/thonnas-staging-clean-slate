/**
 * Integration tests for thonnas lib install.
 */
jest.mock('../../src/commands/component/install', () => ({
  ComponentInstallCommand: class {
    async execute() {}
  },
}));

import * as fs from 'fs-extra';
import * as path from 'path';
import { execSync } from 'child_process';
import { LibInstallCommand } from '../../src/commands/lib/install';
import { InstallationTracker } from '../../src/lib/installation-tracker';
import { Logger } from '../../src/lib/logger';
import { PackageLoader, LoadedPackage } from '../../src/lib/package-loader';
import { VersionResolver } from '../../src/lib/version-resolver';
import { TestWorkspace } from '../helpers/test-workspace';

describe('Integration: Lib Install Command', () => {
  let workspace: TestWorkspace;
  let projectRoot: string;
  let resolveVersionSpy: jest.SpyInstance;
  let loadPackageSpy: jest.SpyInstance;

  beforeEach(async () => {
    workspace = await TestWorkspace.create({
      withGit: true,
      gitIgnoreEntries: ['.thonnas/'],
    });
    projectRoot = workspace.path;

    await fs.writeJson(
      path.join(projectRoot, 'thonnas-package.json'),
      {
        name: '@thonnas/test-project',
        version: '1.0.0',
        dependencies: {},
        thonnas: { package_type: 'project' },
      },
      { spaces: 2 },
    );
    execSync('git add thonnas-package.json', { cwd: projectRoot, stdio: 'ignore' });
    execSync('git commit -m "add root package"', { cwd: projectRoot, stdio: 'ignore' });

    jest.spyOn(Logger, 'info').mockImplementation();
    jest.spyOn(Logger, 'warn').mockImplementation();
    resolveVersionSpy = jest
      .spyOn(VersionResolver.prototype, 'resolveVersion')
      .mockResolvedValue('1.0.0');
    loadPackageSpy = jest.spyOn(PackageLoader.prototype, 'loadPackage');
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    await workspace.cleanup();
  });

  async function createLoadedPackage(
    name: string,
    thonnasPackage: any,
    files: Record<string, string> = {},
  ): Promise<LoadedPackage> {
    const key = name.replace('@thonnas/', '');
    const extractedPath = path.join(projectRoot, '.thonnas', 'test-extracted', key);
    await fs.ensureDir(extractedPath);
    await fs.writeJson(path.join(extractedPath, 'thonnas-package.json'), thonnasPackage, { spaces: 2 });
    for (const [relativePath, content] of Object.entries(files)) {
      const fullPath = path.join(extractedPath, relativePath);
      await fs.ensureDir(path.dirname(fullPath));
      await fs.writeFile(fullPath, content, 'utf-8');
    }

    return {
      name,
      version: '1.0.0',
      metadata: {
        name,
        version: '1.0.0',
        dist: { tarball: '' },
      } as any,
      manifest: {
        version: '1.0',
        package: name,
        package_version: '1.0.0',
        patches: [],
      },
      extractedPath,
      thonnasPackage,
    };
  }

  it('installs direct lib dependencies, follows component deps from the lib graph, and records root dependency', async () => {
    const packages: Record<string, LoadedPackage> = {
      '@thonnas/sdk-thonnas': await createLoadedPackage(
        '@thonnas/sdk-thonnas',
        {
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
        { 'assets/sdk.txt': 'sdk\n' },
      ),
      '@thonnas/lib-helper': await createLoadedPackage(
        '@thonnas/lib-helper',
        {
          name: '@thonnas/lib-helper',
          version: '1.0.0',
          dependencies: {},
          thonnas: {
            package_type: 'lib',
            key: 'lib-helper',
          },
        },
        { 'assets/helper.txt': 'helper\n' },
      ),
      '@thonnas/api-nest': await createLoadedPackage('@thonnas/api-nest', {
        name: '@thonnas/api-nest',
        version: '1.0.0',
        dependencies: {},
        thonnas: {
          package_type: 'component',
          key: 'api-nest',
        },
      }),
    };

    loadPackageSpy.mockImplementation(async (name: string) => packages[name]);

    const originalCwd = process.cwd();
    process.chdir(projectRoot);
    try {
      const command = new LibInstallCommand({ yes: true }, ['@thonnas/sdk-thonnas']);
      await command.execute();
    } finally {
      process.chdir(originalCwd);
    }

    expect(await fs.pathExists(path.join(projectRoot, '.thonnas', 'libs', 'sdk-thonnas', 'assets', 'sdk.txt'))).toBe(true);
    expect(await fs.pathExists(path.join(projectRoot, '.thonnas', 'libs', 'lib-helper', 'assets', 'helper.txt'))).toBe(true);

    const rootPackage = await fs.readJson(path.join(projectRoot, 'thonnas-package.json'));
    expect(rootPackage.dependencies['@thonnas/sdk-thonnas']).toBe('^1.0.0');
    expect(rootPackage.dependencies['@thonnas/lib-helper']).toBeUndefined();

    const tracker = new InstallationTracker(projectRoot);
    expect(await tracker.isInstalled('@thonnas/sdk-thonnas', '1.0.0')).toBe(true);
    expect(await tracker.isInstalled('@thonnas/lib-helper', '1.0.0')).toBe(true);
  });
});

