/**
 * T-2.87: dependency graph resolution without the tarball of a paid package. A paid package is
 * taken from version metadata (never loaded); free packages load exactly as before; an unreadable
 * block stops the resolution instead of producing a partial order (AC-61.1, AC-61.3, AC-61.5).
 *
 * @usecase Project@1.0.0
 * @action purchase
 */

jest.mock('fs-extra');

import { resolveInstallDependencyGraphs, type PaidGraphHooks } from '../install-dependency-graph';
import type { LoadedPackage, PackageLoader } from '../package-loader';
import type { VersionResolver } from '../version-resolver';

function loaded(name: string, dependencies: Record<string, string> = {}): LoadedPackage {
  return {
    name,
    version: '1.0.0',
    metadata: {},
    manifest: { version: '1.0', package: name, package_version: '1.0.0', patches: [] },
    extractedPath: `/mock/${name}`,
    thonnasPackage: { name, version: '1.0.0', dependencies, thonnas: { package_type: 'component' } },
  } as unknown as LoadedPackage;
}

describe('resolveInstallDependencyGraphs with paid packages', () => {
  const versionResolver = { resolveVersion: async (_name: string, _range: string) => '1.0.0' } as unknown as VersionResolver;
  const makeLoader = (packages: Record<string, LoadedPackage>) => {
    const loadPackage = jest.fn(async (name: string) => {
      if (!packages[name]) throw new Error(`tarball refused for ${name}`);
      return packages[name];
    });
    return { loader: { loadPackage } as unknown as PackageLoader, loadPackage };
  };
  const hooks = (paid: Record<string, Record<string, string>>): PaidGraphHooks & { calls: string[] } => {
    const calls: string[] = [];
    return {
      calls,
      resolveWithoutTarball: async (name) => {
        calls.push(name);
        return paid[name] ? { dependencies: paid[name] } : null;
      },
    };
  };

  it('orders a paid package after the paid package it depends on, without loading either tarball', async () => {
    const { loader, loadPackage } = makeLoader({ '@vendor/free': loaded('@vendor/free') });
    const nodes = await resolveInstallDependencyGraphs([{ name: '@vendor/paid-a', versionRange: '1.0.0' }], {
      packageLoader: loader,
      versionResolver,
      paidGraph: hooks({
        '@vendor/paid-a': { '@vendor/paid-b': 'latest', '@vendor/free': '^1.0.0' },
        '@vendor/paid-b': {},
      }),
    });
    expect(nodes.map((n) => n.name)).toEqual(['@vendor/paid-b', '@vendor/free', '@vendor/paid-a']);
    expect(loadPackage.mock.calls.map((c) => c[0])).toEqual(['@vendor/free']);
    expect(nodes[2].dependencies).toEqual({ '@vendor/paid-b': 'latest', '@vendor/free': '^1.0.0' });
  });

  it('free packages resolve exactly as before when the hook answers null', async () => {
    const { loader, loadPackage } = makeLoader({
      '@vendor/a': loaded('@vendor/a', { '@vendor/b': '^1.0.0' }),
      '@vendor/b': loaded('@vendor/b'),
    });
    const h = hooks({});
    const nodes = await resolveInstallDependencyGraphs([{ name: '@vendor/a', versionRange: '1.0.0' }], {
      packageLoader: loader,
      versionResolver,
      paidGraph: h,
    });
    expect(nodes.map((n) => n.name)).toEqual(['@vendor/b', '@vendor/a']);
    expect(loadPackage).toHaveBeenCalledTimes(2);
    expect(h.calls).toEqual(['@vendor/a', '@vendor/b']);
  });

  it('a hook that cannot read a paid package metadata stops the resolution (no partial order)', async () => {
    const { loader, loadPackage } = makeLoader({});
    const failing: PaidGraphHooks = {
      resolveWithoutTarball: async () => {
        throw new Error('no dependency information');
      },
    };
    await expect(
      resolveInstallDependencyGraphs([{ name: '@vendor/paid-a', versionRange: '1.0.0' }], {
        packageLoader: loader,
        versionResolver,
        paidGraph: failing,
      }),
    ).rejects.toThrow('no dependency information');
    expect(loadPackage).not.toHaveBeenCalled();
  });

  it('takes the package type from the metadata when given', async () => {
    const { loader } = makeLoader({});
    const typed: PaidGraphHooks = {
      resolveWithoutTarball: async () => ({ dependencies: {}, packageType: 'module' }),
    };
    const nodes = await resolveInstallDependencyGraphs([{ name: '@vendor/paid-mod', versionRange: '1.0.0' }], {
      packageLoader: loader,
      versionResolver,
      paidGraph: typed,
    });
    expect(nodes[0].packageType).toBe('module');
  });
});

