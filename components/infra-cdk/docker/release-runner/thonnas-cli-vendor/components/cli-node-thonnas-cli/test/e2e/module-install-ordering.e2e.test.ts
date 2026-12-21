/**
 * E2E: module install ordering smoke for transitive component dependencies.
 */

import * as crypto from 'crypto';
import * as fs from 'fs-extra';
import * as path from 'path';
import * as tar from 'tar';
import { execSync } from 'child_process';
import { ModuleInstallCommand } from '../../src/commands/module/install';
import { CommandBase } from '../../src/lib/command-base';
import { InstallationTracker } from '../../src/lib/installation-tracker';
import { PackageSourceConfigManager } from '../../src/lib/package-source-config';
import { TestWorkspace } from '../helpers/test-workspace';

describe('E2E: Module install ordering smoke', () => {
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
    jest.restoreAllMocks();
    // @intent Keep the smoke focused on install ordering when the host Node is older than CLI minimum
    jest.spyOn(CommandBase.prototype as any, 'runPreflightChecks').mockResolvedValue(undefined);
  });

  afterEach(async () => {
    PackageSourceConfigManager.getInstance().reset();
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

  // @intent Create create-file patches for local-registry smoke packages
  function createNewFilePatch(targetPath: string, content: string): string {
    const normalizedTarget = targetPath.replace(/\\/g, '/');
    const trimmedContent = content.endsWith('\n') ? content.slice(0, -1) : content;
    const lines = trimmedContent.split('\n');
    return `diff --git a/${normalizedTarget} b/${normalizedTarget}
new file mode 100644
index 0000000..1111111
--- /dev/null
+++ b/${normalizedTarget}
@@ -0,0 +1,${lines.length} @@
${lines.map((line) => `+${line}`).join('\n')}
`;
  }

  // @intent Build local mock-registry tarballs that exercise real install flows
  async function createMockPackage(
    name: string,
    version: string,
    thonnasPackage: any,
    options: {
      patches?: Array<{
        file: string;
        target_path: string;
        operation: 'create' | 'modify' | 'delete';
        content: string;
      }>;
    } = {},
  ): Promise<void> {
    const shortName = name.replace('@thonnas/', '');
    const packageKey = `${shortName}-${version}`;
    const sourceRoot = path.join(projectRoot, '.thonnas', 'package-sources');
    const packageDir = path.join(sourceRoot, packageKey);
    await fs.ensureDir(packageDir);
    await fs.writeJson(path.join(packageDir, 'thonnas-package.json'), thonnasPackage, { spaces: 2 });
    await fs.writeJson(path.join(packageDir, 'package.json'), { name, version }, { spaces: 2 });

    const patches = options.patches ?? [];
    await fs.ensureDir(path.join(packageDir, 'patches', 'initial'));
    await fs.writeJson(
      path.join(packageDir, 'patches', 'manifest.json'),
      {
        version: '1.0',
        package: name,
        package_version: version,
        patches: patches.map(({ content, ...manifestEntry }) => manifestEntry),
        copy_files: [],
      },
      { spaces: 2 },
    );
    await fs.writeFile(path.join(packageDir, 'patches', 'intent.md'), '# install ordering smoke\n', 'utf-8');

    for (const patch of patches) {
      const patchPath = path.join(packageDir, 'patches', patch.file);
      await fs.ensureDir(path.dirname(patchPath));
      await fs.writeFile(patchPath, patch.content, 'utf-8');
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

  it('installs api-go before applying tm-user-count patches in module install', async () => {
    await createMockPackage(
      '@thonnas/queue-mqtt',
      '1.0.0',
      {
        name: '@thonnas/queue-mqtt',
        version: '1.0.0',
        thonnas: {
          package_type: 'component',
          key: 'queue-mqtt',
          module_path: 'modules',
        },
      },
    );

    await createMockPackage(
      '@thonnas/api-go',
      '1.0.0',
      {
        name: '@thonnas/api-go',
        version: '1.0.0',
        thonnas: {
          package_type: 'component',
          key: 'api-go',
          module_path: 'modules',
        },
      },
      {
        patches: [
          {
            file: 'initial/001-api-go-manifest.patch',
            target_path: 'components/api-go/thonnas-package.json',
            operation: 'create',
            content: createNewFilePatch(
              'components/api-go/thonnas-package.json',
              JSON.stringify(
                {
                  name: '@thonnas/api-go',
                  version: '1.0.0',
                  thonnas: {
                    package_type: 'component',
                    key: 'api-go',
                    module_path: 'modules',
                  },
                },
                null,
                2,
              ) + '\n',
            ),
          },
        ],
      },
    );

    await createMockPackage(
      '@thonnas/tm-worker-temporal',
      '1.0.0',
      {
        name: '@thonnas/tm-worker-temporal',
        version: '1.0.0',
        dependencies: {},
        thonnas: {
          package_type: 'module',
          key: 'tm-worker-temporal',
        },
      },
      {
        patches: [
          {
            file: 'initial/001-api-go-worker.patch',
            target_path: 'internal/modules/tm-worker-temporal/module.go',
            operation: 'create',
            content: createNewFilePatch(
              'internal/modules/tm-worker-temporal/module.go',
              'package temporal\n',
            ),
          },
        ],
      },
    );

    await createMockPackage(
      '@thonnas/tm-user-count',
      '1.0.0',
      {
        name: '@thonnas/tm-user-count',
        version: '1.0.0',
        dependencies: {
          '@thonnas/queue-mqtt': '^1.0.0',
          '@thonnas/tm-worker-temporal': '^1.0.0',
          '@thonnas/api-go': '^1.0.0',
        },
        thonnas: {
          package_type: 'module',
          key: 'tm-user-count',
        },
      },
      {
        patches: [
          {
            file: 'initial/002-api-go-user-count.patch',
            target_path: 'internal/modules/tm-user-count/module.go',
            operation: 'create',
            content: createNewFilePatch(
              'internal/modules/tm-user-count/module.go',
              'package usercount\n',
            ),
          },
        ],
      },
    );

    await fs.writeJson(
      path.join(projectRoot, 'thonnas-package.json'),
      {
        name: '@thonnas/test-project',
        version: '1.0.0',
        thonnas: { package_type: 'project' },
      },
      { spaces: 2 },
    );
    await fs.ensureDir(path.join(projectRoot, 'components', 'queue-mqtt'));
    await fs.writeJson(
      path.join(projectRoot, 'components', 'queue-mqtt', 'thonnas-package.json'),
      {
        name: '@thonnas/queue-mqtt',
        version: '1.0.0',
        thonnas: {
          package_type: 'component',
          key: 'queue-mqtt',
          module_path: 'modules',
        },
      },
      { spaces: 2 },
    );
    execSync('git add thonnas-package.json components', { cwd: projectRoot, stdio: 'pipe' });
    execSync('git commit -m "seed install-ordering project"', { cwd: projectRoot, stdio: 'pipe' });

    const tracker = new InstallationTracker(projectRoot);
    await tracker.recordInstallation({
      name: '@thonnas/queue-mqtt',
      version: '1.0.0',
      installedAt: new Date().toISOString(),
    });

    const originalCwd = process.cwd();
    process.chdir(projectRoot);
    try {
      const command = new ModuleInstallCommand(
        {
          yes: true,
          quiet: true,
          useLocalPackages: mockRegistryDir,
        } as any,
        ['@thonnas/tm-user-count@1.0.0'],
      );
      await command.execute();
    } finally {
      process.chdir(originalCwd);
    }

    expect(await fs.pathExists(path.join(projectRoot, 'components', 'api-go', 'thonnas-package.json'))).toBe(true);
    expect(
      await fs.pathExists(
        path.join(projectRoot, 'components', 'api-go', 'internal', 'modules', 'tm-worker-temporal', 'module.go'),
      ),
    ).toBe(true);
    expect(
      await fs.pathExists(
        path.join(projectRoot, 'components', 'api-go', 'internal', 'modules', 'tm-user-count', 'module.go'),
      ),
    ).toBe(true);
    expect(await tracker.isInstalled('@thonnas/api-go', '1.0.0')).toBe(true);
    expect(await tracker.isInstalled('@thonnas/tm-worker-temporal', '1.0.0')).toBe(true);
    expect(await tracker.isInstalled('@thonnas/tm-user-count', '1.0.0')).toBe(true);
  }, 30000);
});

