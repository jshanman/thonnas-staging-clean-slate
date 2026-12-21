jest.mock('fs-extra');
jest.mock('../../../lib/package-loader');
jest.mock('../../../lib/installation-tracker');
jest.mock('../../../lib/patch-applier');
jest.mock('../../../lib/file-operations');
jest.mock('../../../lib/version-resolver');
jest.mock('../../../lib/package-source-config');
jest.mock('../../../lib/lock-manager');
jest.mock('../../../lib/git-validator');
jest.mock('../../../lib/lib-installer');
jest.mock('../../../lib/discovery');
jest.mock('../../../lib/thonnas-package-lock', () => ({
  persistThonnasPackageLockAfterInstall: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('inquirer');

import * as path from 'path';
import * as fs from 'fs-extra';
import { ModuleInstallCommand } from '../install';
import { PackageLoader } from '../../../lib/package-loader';
import { InstallationTracker } from '../../../lib/installation-tracker';
import { VersionResolver } from '../../../lib/version-resolver';
import type { InstallDependencyNode } from '../../../lib/install-dependency-graph';

describe('ModuleInstallCommand — per-host nested dependency resolution', () => {
  // @intent Minimal LoadedPackage-shaped fixture, one per module under test.
  function loadedModule(
    name: string,
    extractedPathSuffix: string,
    patchComponents: string[] = [],
  ) {
    return {
      name,
      version: '0.1.0',
      metadata: {},
      manifest: {
        version: '1.0',
        package: name,
        package_version: '0.1.0',
        patches: patchComponents.map((componentKey, index) => ({
          file: `initial/${String(index + 1).padStart(3, '0')}-${componentKey}-module.patch`,
          target_path: `components/${componentKey}/thonnas-package.json`,
          operation: 'create',
          component: componentKey,
        })),
        copy_files: [],
      },
      extractedPath: path.join('/mock/extracted', extractedPathSuffix),
      thonnasPackage: {
        name,
        version: '0.1.0',
        thonnas: { package_type: 'module' },
      },
    };
  }

  function componentNode(name: string): InstallDependencyNode {
    return { name, version: '0.1.0', packageType: 'component', depth: 0 };
  }

  function moduleNode(name: string, depth = 1): InstallDependencyNode {
    return { name, version: '0.1.0', packageType: 'module', depth };
  }

  function makeCommand(): ModuleInstallCommand {
    return new ModuleInstallCommand({ verbose: false, yes: true, quiet: true } as any, ['@thonnas/noop@0.1.0']);
  }

  // @intent Route fs.readJson to per-extractedPath component-manifests.json fixtures, and
  // fs.readdir to a fixed set of on-disk component directories (resolveInstallPlanComponentKeys).
  function mockFilesystem(componentManifestsByExtractedPath: Record<string, Record<string, unknown>>, diskComponents: string[]) {
    (fs.pathExists as unknown as jest.Mock).mockResolvedValue(true);
    (fs.readdir as unknown as jest.Mock).mockImplementation(async (dirPath: string) => {
      if (path.basename(String(dirPath)) === 'components') {
        return diskComponents.map((name) => ({ name, isDirectory: () => true }));
      }
      return [];
    });
    (fs.readJson as unknown as jest.Mock).mockImplementation(async (filePath: string) => {
      const normalized = String(filePath).replace(/\\/g, '/');
      for (const [extractedPath, index] of Object.entries(componentManifestsByExtractedPath)) {
        if (normalized === path.join(extractedPath, 'component-manifests.json').replace(/\\/g, '/')) {
          return index;
        }
      }
      const err: any = new Error('ENOENT');
      err.code = 'ENOENT';
      throw err;
    });
  }

  beforeEach(() => {
    jest.clearAllMocks();
    (PackageLoader as jest.MockedClass<typeof PackageLoader>).mockImplementation(() => ({
      loadPackage: jest.fn(),
    }) as any);
    (InstallationTracker as jest.MockedClass<typeof InstallationTracker>).mockImplementation(() => ({
      isInstalled: jest.fn().mockResolvedValue(false),
    }) as any);
    jest.spyOn(VersionResolver.prototype, 'resolveVersion').mockImplementation(
      async (...args: unknown[]) => args[1] as string,
    );
  });

  it('pulls a selected host\'s nested dependencies into the install graph', async () => {
    const extractedPath = '/mock/extracted/tm-user-count';
    mockFilesystem(
      {
        [extractedPath]: { 'api-go': { dependencies: { '@thonnas/queue-mqtt': '^0.1.0' } } },
      },
      ['api-go'],
    );

    const command = makeCommand();
    const loadPackageMock = jest.fn(async (name: string) => {
      if (name === '@thonnas/tm-user-count') {
        return loadedModule(name, 'tm-user-count', ['api-go']);
      }
      return loadedModule(name, name.replace('@thonnas/', ''), []);
    });
    (command as any).packageLoader.loadPackage = loadPackageMock;

    const nodes: InstallDependencyNode[] = [
      componentNode('@thonnas/api-go'),
      moduleNode('@thonnas/tm-user-count'),
    ];

    await (command as any).resolveNestedHostDependencies(nodes);

    expect(nodes.map((n) => n.name)).toContain('@thonnas/queue-mqtt');
    const queueIndex = nodes.findIndex((n) => n.name === '@thonnas/queue-mqtt');
    const moduleIndex = nodes.findIndex((n) => n.name === '@thonnas/tm-user-count');
    expect(queueIndex).toBeLessThan(moduleIndex);
  });

  it('never reads or requires a host\'s nested dependencies when that host is not available', async () => {
    const extractedPath = '/mock/extracted/tm-user-count';
    mockFilesystem(
      {
        [extractedPath]: {
          'api-go': { dependencies: { '@thonnas/queue-mqtt': '^0.1.0' } },
          'mobile-flutter': { dependencies: { '@thonnas/mobile-flutter': '0.1.0' } },
        },
      },
      ['api-go'], // mobile-flutter not installed/planned
    );

    const command = makeCommand();
    (command as any).packageLoader.loadPackage = jest.fn(async (name: string) => {
      if (name === '@thonnas/tm-user-count') {
        return loadedModule(name, 'tm-user-count', ['api-go', 'mobile-flutter']);
      }
      return loadedModule(name, name.replace('@thonnas/', ''), []);
    });

    const nodes: InstallDependencyNode[] = [
      componentNode('@thonnas/api-go'),
      moduleNode('@thonnas/tm-user-count'),
    ];

    await (command as any).resolveNestedHostDependencies(nodes);

    expect(nodes.map((n) => n.name)).toContain('@thonnas/queue-mqtt');
    expect(nodes.map((n) => n.name)).not.toContain('@thonnas/mobile-flutter');
  });

  it('merges nested dependencies from two selected hosts', async () => {
    const extractedPath = '/mock/extracted/tm-mqtt';
    mockFilesystem(
      {
        [extractedPath]: {
          'api-go': { dependencies: { '@thonnas/queue-mqtt': '^0.1.0' } },
          'web-angular': { dependencies: { '@thonnas/sdk-thonnas-web': '^0.1.0' } },
        },
      },
      ['api-go', 'web-angular'],
    );

    const command = makeCommand();
    (command as any).packageLoader.loadPackage = jest.fn(async (name: string) => {
      if (name === '@thonnas/tm-mqtt') {
        return loadedModule(name, 'tm-mqtt', ['api-go', 'web-angular']);
      }
      return loadedModule(name, name.replace('@thonnas/', ''), []);
    });

    const nodes: InstallDependencyNode[] = [
      componentNode('@thonnas/api-go'),
      componentNode('@thonnas/web-angular'),
      moduleNode('@thonnas/tm-mqtt'),
    ];

    await (command as any).resolveNestedHostDependencies(nodes);

    expect(nodes.map((n) => n.name)).toEqual(
      expect.arrayContaining(['@thonnas/queue-mqtt', '@thonnas/sdk-thonnas-web', '@thonnas/tm-mqtt']),
    );
  });

  it('is a no-op for a module with no per-host nested dependencies at all', async () => {
    const extractedPath = '/mock/extracted/tm-universal-only';
    mockFilesystem(
      {
        [extractedPath]: { 'api-go': { dependencies: {} } },
      },
      ['api-go'],
    );

    const command = makeCommand();
    (command as any).packageLoader.loadPackage = jest.fn(async (name: string) => {
      if (name === '@thonnas/tm-universal-only') {
        return loadedModule(name, 'tm-universal-only', ['api-go']);
      }
      return loadedModule(name, name.replace('@thonnas/', ''), []);
    });

    const nodes: InstallDependencyNode[] = [
      componentNode('@thonnas/api-go'),
      moduleNode('@thonnas/tm-universal-only'),
    ];
    const before = nodes.map((n) => n.name);

    await (command as any).resolveNestedHostDependencies(nodes);

    expect(nodes.map((n) => n.name)).toEqual(before);
  });

  it('leaves a legacy module (no component-manifests.json in its tarball) installable without error', async () => {
    mockFilesystem({}, ['api-go']); // no component-manifests.json fixture registered anywhere

    const command = makeCommand();
    (command as any).packageLoader.loadPackage = jest.fn(async (name: string) => {
      if (name === '@thonnas/tm-legacy') {
        return loadedModule(name, 'tm-legacy', ['api-go']);
      }
      return loadedModule(name, name.replace('@thonnas/', ''), []);
    });

    const nodes: InstallDependencyNode[] = [
      componentNode('@thonnas/api-go'),
      moduleNode('@thonnas/tm-legacy'),
    ];
    const before = nodes.map((n) => n.name);

    await expect((command as any).resolveNestedHostDependencies(nodes)).resolves.toBeUndefined();
    expect(nodes.map((n) => n.name)).toEqual(before);
  });
});

