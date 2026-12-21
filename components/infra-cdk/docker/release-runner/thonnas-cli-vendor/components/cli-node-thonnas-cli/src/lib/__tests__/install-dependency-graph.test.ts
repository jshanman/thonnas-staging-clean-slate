jest.mock('fs-extra');

import {
  createInstallGraphState,
  InstallGraphDepthExceededError,
  MAX_INSTALL_GRAPH_DEPTH,
  normalizeInstallPackageType,
  readRootPackageDependencyFields,
  resolveInstallDependencyGraph,
  resolveInstallDependencyGraphs,
  resolveNestedModuleHostDependencies,
  VersionConflictError,
  type InstallDependencyNode,
} from '../install-dependency-graph';
import { computeInstallPlanOrder } from '../install-plan-order';
import type { LoadedPackage } from '../package-loader';
import * as fs from 'fs-extra';
import * as semver from 'semver';

function loadedPackage(
  name: string,
  options: {
    packageType?: 'component' | 'module' | 'lib';
    dependencies?: Record<string, string>;
    nestedDependencies?: Record<string, string>;
    oneOf?: Record<string, string[]>;
    nestedOneOf?: Record<string, string[]>;
  } = {},
): LoadedPackage {
  const bareName = name.replace('@thonnas/', '');
  return {
    name,
    version: '0.1.0',
    metadata: {},
    manifest: {
      version: '1.0',
      package: name,
      package_version: '0.1.0',
      patches: [],
    },
    extractedPath: `/mock/extracted/${bareName}`,
    thonnasPackage: {
      name,
      version: '0.1.0',
      dependencies: options.dependencies,
      'dependencies-one-of': options.oneOf,
      thonnas: {
        package_type: options.packageType ?? 'component',
        key: bareName,
        ...(options.nestedDependencies ? { dependencies: options.nestedDependencies } : {}),
        ...(options.nestedOneOf ? { 'dependencies-one-of': options.nestedOneOf } : {}),
      },
    },
  } as unknown as LoadedPackage;
}

describe('install-dependency-graph', () => {
  it('reads only root dependency fields', () => {
    const fields = readRootPackageDependencyFields({
      dependencies: { '@thonnas/api-go': '^0.1.0' },
      'dependencies-one-of': { api: ['@thonnas/api-go'] },
    });

    expect(fields.rawDeps).toEqual({ '@thonnas/api-go': '^0.1.0' });
    expect(fields.rawOneOfDeps).toEqual({ api: ['@thonnas/api-go'] });
  });

  it('normalizes unknown package types to component', () => {
    expect(normalizeInstallPackageType('module')).toBe('module');
    expect(normalizeInstallPackageType('lib')).toBe('lib');
    expect(normalizeInstallPackageType('queue')).toBe('component');
  });

  it('resolves root dependencies and ignores nested thonnas.dependencies', async () => {
    const packages = new Map<string, LoadedPackage>([
      [
        '@thonnas/tm-user-count',
        loadedPackage('@thonnas/tm-user-count', {
          packageType: 'module',
          dependencies: {
            '@thonnas/tm-worker-temporal': '^0.1.0',
            '@thonnas/api-go': '^0.1.0',
          },
          nestedDependencies: {
            '@thonnas/should-not-resolve': '^0.1.0',
          },
        }),
      ],
      [
        '@thonnas/tm-worker-temporal',
        loadedPackage('@thonnas/tm-worker-temporal', { packageType: 'module' }),
      ],
      ['@thonnas/api-go', loadedPackage('@thonnas/api-go', { packageType: 'component' })],
    ]);

    const packageLoader = {
      loadPackage: jest.fn(async (name: string) => {
        const loaded = packages.get(name);
        if (!loaded) {
          throw new Error(`missing package ${name}`);
        }
        return loaded;
      }),
    };
    const versionResolver = {
      resolveVersion: jest.fn(async (_name: string, versionRange: string) =>
        versionRange.replace(/^\^/, ''),
      ),
    };

    const graph = await resolveInstallDependencyGraph('@thonnas/tm-user-count', '^0.1.0', {
      packageLoader: packageLoader as any,
      versionResolver: versionResolver as any,
    });

    expect(graph.map((node) => node.name)).toEqual([
      '@thonnas/tm-worker-temporal',
      '@thonnas/api-go',
      '@thonnas/tm-user-count',
    ]);
    expect(graph.every((node) => !node.name.includes('should-not-resolve'))).toBe(true);

    const ordered = computeInstallPlanOrder(graph);
    expect(ordered.map((node) => node.name)).toEqual([
      '@thonnas/api-go',
      '@thonnas/tm-worker-temporal',
      '@thonnas/tm-user-count',
    ]);
  });

  it('unifies a shared dependency name/version across two calls sharing one state (nested-host-deps simulation)', async () => {
    // @intent Simulates module/install.ts's two-pass flow -- the root install graph walk, then
    // a second pass (resolveNestedHostDependencies) feeding a selected host's nested deps into
    // the same InstallGraphResolveState -- proving a name requested by both passes unifies to
    // one node/version rather than appearing twice or diverging.
    const packages = new Map<string, LoadedPackage>([
      ['@thonnas/api-go', loadedPackage('@thonnas/api-go', { packageType: 'component' })],
      ['@thonnas/queue-mqtt', loadedPackage('@thonnas/queue-mqtt', { packageType: 'component' })],
    ]);
    const packageLoader = {
      loadPackage: jest.fn(async (name: string) => {
        const loaded = packages.get(name);
        if (!loaded) {
          throw new Error(`missing package ${name}`);
        }
        return loaded;
      }),
    };
    const versionResolver = {
      resolveVersion: jest.fn(async (_name: string, versionRange: string) =>
        versionRange.replace(/^\^/, ''),
      ),
    };

    const state = createInstallGraphState();

    const rootGraph = await resolveInstallDependencyGraphs(
      [{ name: '@thonnas/api-go', versionRange: '^0.1.0' }],
      { packageLoader: packageLoader as any, versionResolver: versionResolver as any, state },
    );

    const nestedGraph = await resolveInstallDependencyGraphs(
      [{ name: '@thonnas/queue-mqtt', versionRange: '^0.1.0' }],
      { packageLoader: packageLoader as any, versionResolver: versionResolver as any, state, depth: 1 },
    );

    expect(rootGraph.map((node) => node.name)).toEqual(['@thonnas/api-go']);
    expect(nestedGraph.map((node) => node.name)).toEqual(['@thonnas/queue-mqtt']);
    // @intent The shared state's chosen-version map now holds both names from one constraint
    // session -- proving the second call did not start a fresh, disconnected resolution.
    expect([...state.chosen.keys()].sort()).toEqual(['@thonnas/api-go', '@thonnas/queue-mqtt']);
  });

  it('rejects a direct circular dependency with the resolved path', async () => {
    const packages = new Map<string, LoadedPackage>([
      [
        '@thonnas/arch-thonnas',
        loadedPackage('@thonnas/arch-thonnas', {
          packageType: 'lib',
          dependencies: { '@thonnas/cicd-github-actions': '^0.3.0-beta.6' },
        }),
      ],
      [
        '@thonnas/cicd-github-actions',
        loadedPackage('@thonnas/cicd-github-actions', {
          packageType: 'lib',
          dependencies: { '@thonnas/arch-thonnas': '^0.3.0-beta.1' },
        }),
      ],
    ]);

    const packageLoader = {
      loadPackage: jest.fn(async (name: string) => {
        const loaded = packages.get(name);
        if (!loaded) {
          throw new Error(`missing package ${name}`);
        }
        return loaded;
      }),
    };
    const versionResolver = {
      resolveVersion: jest.fn(async (_name: string, versionRange: string) =>
        versionRange.replace(/^\^/, ''),
      ),
    };

    await expect(
      resolveInstallDependencyGraph('@thonnas/arch-thonnas', '^0.3.0-beta.1', {
        packageLoader: packageLoader as any,
        versionResolver: versionResolver as any,
      }),
    ).rejects.toThrow(
      'Circular dependency: @thonnas/arch-thonnas@0.3.0-beta.1 → @thonnas/cicd-github-actions@0.3.0-beta.6 → @thonnas/arch-thonnas@0.3.0-beta.1',
    );

    expect(packageLoader.loadPackage.mock.calls.length).toBeLessThan(6);
  });

  it('rejects a longer circular chain', async () => {
    const packages = new Map<string, LoadedPackage>([
      [
        '@thonnas/pkg-a',
        loadedPackage('@thonnas/pkg-a', {
          packageType: 'lib',
          dependencies: { '@thonnas/pkg-b': '^0.1.0' },
        }),
      ],
      [
        '@thonnas/pkg-b',
        loadedPackage('@thonnas/pkg-b', {
          packageType: 'lib',
          dependencies: { '@thonnas/pkg-c': '^0.1.0' },
        }),
      ],
      [
        '@thonnas/pkg-c',
        loadedPackage('@thonnas/pkg-c', {
          packageType: 'lib',
          dependencies: { '@thonnas/pkg-a': '^0.1.0' },
        }),
      ],
    ]);

    const packageLoader = {
      loadPackage: jest.fn(async (name: string) => packages.get(name)!),
    };
    const versionResolver = {
      resolveVersion: jest.fn(async (_name: string, versionRange: string) =>
        versionRange.replace(/^\^/, ''),
      ),
    };

    await expect(
      resolveInstallDependencyGraph('@thonnas/pkg-a', '^0.1.0', {
        packageLoader: packageLoader as any,
        versionResolver: versionResolver as any,
      }),
    ).rejects.toThrow(
      'Circular dependency: @thonnas/pkg-a@0.1.0 → @thonnas/pkg-b@0.1.0 → @thonnas/pkg-c@0.1.0 → @thonnas/pkg-a@0.1.0',
    );
  });

  it('reuses a diamond dependency without treating it as a cycle', async () => {
    const packages = new Map<string, LoadedPackage>([
      [
        '@thonnas/pkg-a',
        loadedPackage('@thonnas/pkg-a', {
          packageType: 'lib',
          dependencies: {
            '@thonnas/pkg-b': '^0.1.0',
            '@thonnas/pkg-c': '^0.1.0',
          },
        }),
      ],
      [
        '@thonnas/pkg-b',
        loadedPackage('@thonnas/pkg-b', {
          packageType: 'lib',
          dependencies: { '@thonnas/pkg-d': '^0.1.0' },
        }),
      ],
      [
        '@thonnas/pkg-c',
        loadedPackage('@thonnas/pkg-c', {
          packageType: 'lib',
          dependencies: { '@thonnas/pkg-d': '^0.1.0' },
        }),
      ],
      ['@thonnas/pkg-d', loadedPackage('@thonnas/pkg-d', { packageType: 'lib' })],
    ]);

    const packageLoader = {
      loadPackage: jest.fn(async (name: string) => packages.get(name)!),
    };
    const versionResolver = {
      resolveVersion: jest.fn(async (_name: string, versionRange: string) =>
        versionRange.replace(/^\^/, ''),
      ),
    };

    const graph = await resolveInstallDependencyGraph('@thonnas/pkg-a', '^0.1.0', {
      packageLoader: packageLoader as any,
      versionResolver: versionResolver as any,
    });

    expect(graph.map((node) => node.name)).toEqual([
      '@thonnas/pkg-d',
      '@thonnas/pkg-b',
      '@thonnas/pkg-c',
      '@thonnas/pkg-a',
    ]);
    expect(packageLoader.loadPackage.mock.calls.filter((call) => call[0] === '@thonnas/pkg-d')).toHaveLength(1);
  });

  it('stops a unique-name runaway chain at max depth', async () => {
    const packageLoader = {
      loadPackage: jest.fn(async (name: string) => {
        const index = Number(name.replace('@thonnas/pkg-', ''));
        return loadedPackage(name, {
          packageType: 'lib',
          dependencies: { [`@thonnas/pkg-${index + 1}`]: '^0.1.0' },
        });
      }),
    };
    const versionResolver = {
      resolveVersion: jest.fn(async (_name: string, versionRange: string) =>
        versionRange.replace(/^\^/, ''),
      ),
    };

    await expect(
      resolveInstallDependencyGraph('@thonnas/pkg-0', '^0.1.0', {
        packageLoader: packageLoader as any,
        versionResolver: versionResolver as any,
      }),
    ).rejects.toThrow(InstallGraphDepthExceededError);

    expect(packageLoader.loadPackage.mock.calls.length).toBe(MAX_INSTALL_GRAPH_DEPTH);
  });

  it('unifies latest and an exact pin to the compatible pin', async () => {
    const packages = new Map<string, LoadedPackage>([
      [
        '@thonnas/api-nest',
        loadedPackage('@thonnas/api-nest', {
          packageType: 'component',
          dependencies: { '@thonnas/infra-docker': 'latest' },
        }),
      ],
      [
        '@thonnas/queue-sns',
        loadedPackage('@thonnas/queue-sns', {
          packageType: 'component',
          dependencies: { '@thonnas/infra-docker': '0.1.0' },
        }),
      ],
      ['@thonnas/infra-docker', loadedPackage('@thonnas/infra-docker', { packageType: 'component' })],
    ]);
    const available: Record<string, string[]> = {
      '@thonnas/api-nest': ['0.1.0'],
      '@thonnas/queue-sns': ['0.1.0'],
      '@thonnas/infra-docker': ['0.2.0-beta.1', '0.1.0'],
    };
    const packageLoader = {
      loadPackage: jest.fn(async (name: string) => packages.get(name)!),
    };
    const versionResolver = {
      resolveVersion: jest.fn(async (name: string, versionRange: string) =>
        resolveFromCatalog(available[name] ?? [], versionRange),
      ),
    };

    const graph = await resolveInstallDependencyGraphs(
      [
        { name: '@thonnas/api-nest', versionRange: 'latest' },
        { name: '@thonnas/queue-sns', versionRange: 'latest' },
      ],
      {
        packageLoader: packageLoader as any,
        versionResolver: versionResolver as any,
      },
    );

    const docker = graph.filter((node) => node.name === '@thonnas/infra-docker');
    expect(docker).toHaveLength(1);
    expect(docker[0].version).toBe('0.1.0');
    expect(graph.map((node) => `${node.name}@${node.version}`)).toEqual([
      '@thonnas/infra-docker@0.1.0',
      '@thonnas/api-nest@0.1.0',
      '@thonnas/queue-sns@0.1.0',
    ]);
  });

  it('picks the highest version that satisfies overlapping ranges', async () => {
    const packages = new Map<string, LoadedPackage>([
      [
        '@thonnas/pkg-a',
        loadedPackage('@thonnas/pkg-a', {
          packageType: 'lib',
          dependencies: { '@thonnas/shared': '^0.1.0' },
        }),
      ],
      [
        '@thonnas/pkg-b',
        loadedPackage('@thonnas/pkg-b', {
          packageType: 'lib',
          dependencies: { '@thonnas/shared': '^0.1.2' },
        }),
      ],
      ['@thonnas/shared', loadedPackage('@thonnas/shared', { packageType: 'lib' })],
    ]);
    const available: Record<string, string[]> = {
      '@thonnas/pkg-a': ['0.1.0'],
      '@thonnas/pkg-b': ['0.1.0'],
      '@thonnas/shared': ['0.1.0', '0.1.2', '0.1.5', '0.2.0'],
    };
    const packageLoader = {
      loadPackage: jest.fn(async (name: string) => packages.get(name)!),
    };
    const versionResolver = {
      resolveVersion: jest.fn(async (name: string, versionRange: string) =>
        resolveFromCatalog(available[name] ?? [], versionRange),
      ),
    };

    const graph = await resolveInstallDependencyGraphs(
      [
        { name: '@thonnas/pkg-a', versionRange: '^0.1.0' },
        { name: '@thonnas/pkg-b', versionRange: '^0.1.0' },
      ],
      {
        packageLoader: packageLoader as any,
        versionResolver: versionResolver as any,
      },
    );

    expect(graph.find((node) => node.name === '@thonnas/shared')?.version).toBe('0.1.5');
  });

  it('fails when two exact versions cannot share one copy', async () => {
    const packages = new Map<string, LoadedPackage>([
      [
        '@thonnas/pkg-a',
        loadedPackage('@thonnas/pkg-a', {
          packageType: 'component',
          dependencies: { '@thonnas/shared': '0.1.0' },
        }),
      ],
      [
        '@thonnas/pkg-b',
        loadedPackage('@thonnas/pkg-b', {
          packageType: 'component',
          dependencies: { '@thonnas/shared': '0.2.0' },
        }),
      ],
      ['@thonnas/shared', loadedPackage('@thonnas/shared', { packageType: 'component' })],
    ]);
    const packageLoader = {
      loadPackage: jest.fn(async (name: string) => packages.get(name)!),
    };
    const versionResolver = {
      resolveVersion: jest.fn(async (_name: string, versionRange: string) => versionRange.replace(/^\^/, '')),
    };

    await expect(
      resolveInstallDependencyGraphs(
        [
          { name: '@thonnas/pkg-a', versionRange: '^0.1.0' },
          { name: '@thonnas/pkg-b', versionRange: '^0.1.0' },
        ],
        {
          packageLoader: packageLoader as any,
          versionResolver: versionResolver as any,
        },
      ),
    ).rejects.toThrow(VersionConflictError);
  });
});

describe('resolveNestedModuleHostDependencies', () => {
  // @intent Regression coverage for the bug this function fixes: `thonnas install pkg1 pkg2`
  // (commands/install.ts) used to build its graph purely from resolveInstallDependencyGraphs
  // above, which only ever reads a module's root thonnas-package.json `dependencies` field --
  // never its per-host nested manifest in component-manifests.json. A module like
  // tm-user-count declares its real, host-specific deps (e.g. worker-manager-temporal, only
  // required when api-go is the selected host) solely in that nested manifest, so installing
  // tm-user-count alongside api-go via the aggregate command silently dropped them. This
  // function is the shared fix, ported out of commands/module/install.ts's
  // resolveNestedHostDependencies so both the standalone `module install` and the aggregate
  // `install` commands pull in the same per-host deps.
  function componentNode(name: string, depth = 0): InstallDependencyNode {
    return { name, version: '0.1.0', packageType: 'component', depth };
  }

  function moduleNode(name: string, depth = 1): InstallDependencyNode {
    return { name, version: '0.1.0', packageType: 'module', depth };
  }

  function loadedModule(name: string, extractedPathSuffix: string, packageType: 'module' | 'lib' = 'module') {
    return {
      name,
      version: '0.1.0',
      metadata: {},
      manifest: { version: '1.0', package: name, package_version: '0.1.0', patches: [] },
      extractedPath: `/mock/extracted/${extractedPathSuffix}`,
      thonnasPackage: { name, version: '0.1.0', thonnas: { package_type: packageType } },
    } as unknown as LoadedPackage;
  }

  function mockComponentManifests(byExtractedPath: Record<string, Record<string, unknown>>) {
    (fs.readJson as unknown as jest.Mock).mockImplementation(async (filePath: string) => {
      const normalized = String(filePath).replace(/\\/g, '/');
      for (const [extractedPath, index] of Object.entries(byExtractedPath)) {
        if (normalized === `${extractedPath}/component-manifests.json`) {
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
  });

  it('reproduces and fixes the aggregate-install bug: pulls a selected host\'s nested deps into the graph', async () => {
    mockComponentManifests({
      '/mock/extracted/tm-user-count': {
        'api-go': { dependencies: { '@thonnas/worker-manager-temporal': '^0.1.0' } },
      },
    });

    const packageLoader = {
      loadPackage: jest.fn(async (name: string) =>
        name === '@thonnas/tm-user-count'
          ? loadedModule(name, 'tm-user-count')
          : loadedModule(name, name.replace('@thonnas/', ''), 'module')),
    };
    const versionResolver = {
      resolveVersion: jest.fn(async (_name: string, versionRange: string) => versionRange.replace(/^\^/, '')),
    };

    // @intent Mirrors install.ts's actual call sequence: a graph built purely from root
    // dependency fields (which has no awareness of per-host nested deps at all), with the host
    // component already present/selected.
    const nodes: InstallDependencyNode[] = [
      componentNode('@thonnas/api-go'),
      moduleNode('@thonnas/tm-user-count'),
    ];

    await resolveNestedModuleHostDependencies(nodes, new Set(['api-go']), {
      packageLoader: packageLoader as any,
      versionResolver: versionResolver as any,
    });

    expect(nodes.map((n) => n.name)).toContain('@thonnas/worker-manager-temporal');
    const pulledIndex = nodes.findIndex((n) => n.name === '@thonnas/worker-manager-temporal');
    const moduleIndex = nodes.findIndex((n) => n.name === '@thonnas/tm-user-count');
    expect(pulledIndex).toBeLessThan(moduleIndex);
  });

  it('does not pull a host\'s nested deps when that host is not in the available set', async () => {
    mockComponentManifests({
      '/mock/extracted/tm-user-count': {
        'api-go': { dependencies: { '@thonnas/worker-manager-temporal': '^0.1.0' } },
      },
    });

    const packageLoader = {
      loadPackage: jest.fn(async (name: string) => loadedModule(name, name.replace('@thonnas/', ''))),
    };
    const versionResolver = {
      resolveVersion: jest.fn(async (_name: string, versionRange: string) => versionRange.replace(/^\^/, '')),
    };

    const nodes: InstallDependencyNode[] = [moduleNode('@thonnas/tm-user-count')];

    await resolveNestedModuleHostDependencies(nodes, new Set(), {
      packageLoader: packageLoader as any,
      versionResolver: versionResolver as any,
    });

    expect(nodes.map((n) => n.name)).not.toContain('@thonnas/worker-manager-temporal');
  });

  it('skips lib-typed packages entirely (nested host manifests are a module-only concept)', async () => {
    mockComponentManifests({
      '/mock/extracted/arch-thonnas': {
        'api-go': { dependencies: { '@thonnas/should-not-pull': '^0.1.0' } },
      },
    });

    const packageLoader = {
      loadPackage: jest.fn(async (name: string) => loadedModule(name, 'arch-thonnas', 'lib')),
    };
    const versionResolver = {
      resolveVersion: jest.fn(async (_name: string, versionRange: string) => versionRange.replace(/^\^/, '')),
    };

    const nodes: InstallDependencyNode[] = [
      componentNode('@thonnas/api-go'),
      { name: '@thonnas/arch-thonnas', version: '0.1.0', packageType: 'lib', depth: 1 },
    ];

    await resolveNestedModuleHostDependencies(nodes, new Set(['api-go']), {
      packageLoader: packageLoader as any,
      versionResolver: versionResolver as any,
    });

    expect(nodes.map((n) => n.name)).not.toContain('@thonnas/should-not-pull');
    // @intent Lib nodes are filtered out before even loading the package -- nested host
    // manifests are a module-only concept, so a lib never needs to be loaded for this check.
    expect(packageLoader.loadPackage).not.toHaveBeenCalled();
  });

  it('is a no-op when the module has no component-manifests.json at all (legacy tarball)', async () => {
    mockComponentManifests({}); // no fixture registered -> ENOENT for any path

    const packageLoader = {
      loadPackage: jest.fn(async (name: string) => loadedModule(name, 'tm-legacy')),
    };
    const versionResolver = {
      resolveVersion: jest.fn(async (_name: string, versionRange: string) => versionRange.replace(/^\^/, '')),
    };

    const nodes: InstallDependencyNode[] = [
      componentNode('@thonnas/api-go'),
      moduleNode('@thonnas/tm-legacy'),
    ];
    const before = nodes.map((n) => n.name);

    await expect(
      resolveNestedModuleHostDependencies(nodes, new Set(['api-go']), {
        packageLoader: packageLoader as any,
        versionResolver: versionResolver as any,
      }),
    ).resolves.toBeUndefined();

    expect(nodes.map((n) => n.name)).toEqual(before);
  });

  it('unifies a nested dependency with the same name/compatible range already in the graph state', async () => {
    mockComponentManifests({
      '/mock/extracted/tm-user-count': {
        'api-go': { dependencies: { '@thonnas/queue-mqtt': '0.1.5' } },
      },
    });

    const packages = new Map<string, any>([
      ['@thonnas/queue-mqtt', loadedModule('@thonnas/queue-mqtt', 'queue-mqtt')],
    ]);
    const packageLoader = {
      loadPackage: jest.fn(async (name: string) => {
        if (name === '@thonnas/tm-user-count') return loadedModule(name, 'tm-user-count');
        return packages.get(name) ?? loadedModule(name, name.replace('@thonnas/', ''));
      }),
    };
    const versionResolver = {
      resolveVersion: jest.fn(async (_name: string, versionRange: string) => versionRange.replace(/^\^/, '')),
    };

    const state = createInstallGraphState();
    // @intent Simulate queue-mqtt already present in the graph (e.g. requested directly on the
    // CLI) at a higher-but-compatible version before the nested pass runs.
    await resolveInstallDependencyGraphs(
      [{ name: '@thonnas/queue-mqtt', versionRange: '0.1.5' }],
      { packageLoader: packageLoader as any, versionResolver: versionResolver as any, state },
    );

    const nodes: InstallDependencyNode[] = [
      componentNode('@thonnas/api-go'),
      { name: '@thonnas/queue-mqtt', version: '0.1.5', packageType: 'component', depth: 0 },
      moduleNode('@thonnas/tm-user-count'),
    ];

    await resolveNestedModuleHostDependencies(nodes, new Set(['api-go']), {
      packageLoader: packageLoader as any,
      versionResolver: versionResolver as any,
      state,
    });

    const matches = nodes.filter((n) => n.name === '@thonnas/queue-mqtt');
    expect(matches).toHaveLength(1);
    expect(matches[0].version).toBe('0.1.5');
  });
});

function resolveFromCatalog(available: string[], versionRange: string): string {
  if (versionRange === 'latest' || versionRange === '*') {
    const ranked = [...available].sort((left, right) => semver.rcompare(left, right));
    if (ranked.length === 0) {
      throw new Error(`No versions available for ${versionRange}`);
    }
    return ranked[0];
  }
  if (semver.valid(versionRange)) {
    return versionRange;
  }
  const resolved = semver.maxSatisfying(available, versionRange, { includePrerelease: true });
  if (!resolved) {
    throw new Error(`No version satisfies ${versionRange}`);
  }
  return resolved;
}

