/**
 * E2E tests for lib installs using real local registry tarballs.
 */
import * as crypto from 'crypto';
import * as fs from 'fs-extra';
import * as path from 'path';
import * as tar from 'tar';
import { execSync } from 'child_process';
import { InstallCommand } from '../../src/commands/install';
import { InstallationTracker } from '../../src/lib/installation-tracker';
import { Logger } from '../../src/lib/logger';
import { PackageSourceConfigManager } from '../../src/lib/package-source-config';
import { TestWorkspace } from '../helpers/test-workspace';

describe('E2E: Lib install with local package registry', () => {
  let workspace: TestWorkspace;
  let projectRoot: string;
  let mockRegistryDir: string;

  beforeEach(async () => {
    workspace = await TestWorkspace.create({
      withGit: true,
      gitIgnoreEntries: [
        '.thonnas/packages/',
        '.thonnas/package-sources/',
        '.thonnas/cache/',
        '.thonnas/.lock',
        '.thonnas/transactions/',
        '.thonnas/backups/',
        '.thonnas/installed-packages.json',
      ],
    });
    projectRoot = workspace.path;
    mockRegistryDir = path.join(projectRoot, '.thonnas', 'packages', 'mocks', '@thonnas');
    await fs.ensureDir(mockRegistryDir);
    PackageSourceConfigManager.getInstance().reset();
    PackageSourceConfigManager.getInstance().useLocalPackages(mockRegistryDir);
  });

  afterEach(async () => {
    PackageSourceConfigManager.getInstance().reset();
    jest.restoreAllMocks();
    await workspace.cleanup();
  });

  async function sha512(filePath: string): Promise<string> {
    return new Promise((resolve, reject) => {
      const hash = crypto.createHash('sha512');
      const stream = fs.createReadStream(filePath);
      stream.on('data', (data) => hash.update(data));
      stream.on('end', () => resolve(hash.digest('hex')));
      stream.on('error', reject);
    });
  }

  async function createMockPackage(
    name: string,
    version: string,
    thonnasPackage: any,
    files: Record<string, string> = {},
  ): Promise<void> {
    const shortName = name.replace('@thonnas/', '');
    const packageKey = `${shortName}-${version}`;
    const sourceRoot = path.join(projectRoot, '.thonnas', 'package-sources');
    const packageDir = path.join(sourceRoot, packageKey);
    await fs.ensureDir(packageDir);
    await fs.writeJson(path.join(packageDir, 'thonnas-package.json'), thonnasPackage, { spaces: 2 });
    await fs.writeJson(path.join(packageDir, 'package.json'), { name, version }, { spaces: 2 });

    for (const [relativePath, content] of Object.entries(files)) {
      const fullPath = path.join(packageDir, relativePath);
      await fs.ensureDir(path.dirname(fullPath));
      await fs.writeFile(fullPath, content, 'utf-8');
    }

    if (thonnasPackage.thonnas?.package_type !== 'lib') {
      await fs.ensureDir(path.join(packageDir, 'patches', 'initial'));
      await fs.writeFile(path.join(packageDir, 'patches', 'intent.md'), 'install\n');
      await fs.writeJson(
        path.join(packageDir, 'patches', 'manifest.json'),
        {
          version: '1.0',
          package: name,
          package_version: version,
          patches: [],
        },
        { spaces: 2 },
      );
    }

    const tarballPath = path.join(mockRegistryDir, `${packageKey}.tgz`);
    await tar.create(
      {
        gzip: true,
        file: tarballPath,
        cwd: sourceRoot,
      },
      [packageKey],
    );

    const checksum = await sha512(tarballPath);
    await fs.writeJson(
      path.join(mockRegistryDir, `${packageKey}.meta.json`),
      {
        name,
        version,
        dist: {
          tarball: tarballPath,
          shasum: '',
        },
        checksums: {
          sha512: checksum,
        },
      },
      { spaces: 2 },
    );
  }

  it('installs a lib, its lib dependencies, and component deps from the lib graph', async () => {
    await createMockPackage(
      '@thonnas/lib-helper',
      '1.0.0',
      {
        name: '@thonnas/lib-helper',
        version: '1.0.0',
        dependencies: {},
        thonnas: {
          package_type: 'lib',
          key: 'lib-helper',
          lib_type: 'ai-workflow-pack',
        },
      },
      { 'assets/helper.txt': 'helper asset\n' },
    );

    await createMockPackage(
      '@thonnas/api-nest',
      '1.0.0',
      {
        name: '@thonnas/api-nest',
        version: '1.0.0',
        dependencies: {},
        thonnas: {
          package_type: 'component',
          key: 'api-nest',
          component_type: 'api',
        },
      },
    );

    await createMockPackage(
      '@thonnas/sdk-thonnas',
      '1.0.0',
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
      { 'assets/sdk.txt': 'sdk asset\n' },
    );

    await fs.writeJson(
      path.join(projectRoot, 'thonnas-package.json'),
      {
        name: '@thonnas/test-project',
        version: '1.0.0',
        dependencies: {
          '@thonnas/sdk-thonnas': '^1.0.0',
        },
        thonnas: { package_type: 'project' },
      },
      { spaces: 2 },
    );
    execSync('git add thonnas-package.json', { cwd: projectRoot, stdio: 'pipe' });
    execSync('git commit -m "add root package"', { cwd: projectRoot, stdio: 'pipe' });

    const originalCwd = process.cwd();
    process.chdir(projectRoot);
    try {
      const command = new InstallCommand({ yes: true, quiet: true, projectRoot });
      await command.execute();
    } finally {
      process.chdir(originalCwd);
    }

    expect(await fs.pathExists(path.join(projectRoot, '.thonnas', 'libs', 'sdk-thonnas', 'assets', 'sdk.txt'))).toBe(true);
    expect(await fs.pathExists(path.join(projectRoot, '.thonnas', 'libs', 'lib-helper', 'assets', 'helper.txt'))).toBe(true);

    const tracker = new InstallationTracker(projectRoot);
    expect(await tracker.isInstalled('@thonnas/sdk-thonnas', '1.0.0')).toBe(true);
    expect(await tracker.isInstalled('@thonnas/lib-helper', '1.0.0')).toBe(true);
    expect(await tracker.isInstalled('@thonnas/api-nest')).toBe(true);

    const gitignore = await fs.readFile(path.join(projectRoot, '.gitignore'), 'utf-8');
    expect(gitignore).toContain('.thonnas/libs/');
  }, 30000);
});

