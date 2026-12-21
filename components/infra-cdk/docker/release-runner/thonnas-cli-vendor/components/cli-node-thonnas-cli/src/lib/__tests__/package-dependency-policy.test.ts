import {
  filterDependenciesForPackageType,
  filterOneOfDependenciesForPackageType,
  getLoadedPackageType,
} from '../package-dependency-policy';

describe('package-dependency-policy', () => {
  it('keeps component and module deps declared by a lib', async () => {
    const loaded = {
      thonnasPackage: {
        name: '@thonnas/sdk',
        thonnas: { package_type: 'lib', key: 'sdk' },
      },
    } as any;
    const deps = {
      '@thonnas/lib-helper': '^1.0.0',
      '@thonnas/api-nest': '^1.0.0',
      '@thonnas/tm-health': '^1.0.0',
    };
    await expect(
      filterDependenciesForPackageType(loaded, deps, {} as any, {} as any),
    ).resolves.toEqual(deps);
  });

  it('keeps one-of groups declared by a lib', () => {
    const loaded = {
      thonnasPackage: {
        name: '@thonnas/sdk',
        thonnas: { package_type: 'lib', key: 'sdk' },
      },
    } as any;
    const oneOf = { storage: ['@thonnas/storage-a', '@thonnas/storage-b'] };
    expect(filterOneOfDependenciesForPackageType(loaded, oneOf)).toEqual(oneOf);
  });

  it('reads package_type from nested thonnas, type, or defaults to component', () => {
    expect(
      getLoadedPackageType({
        thonnasPackage: { thonnas: { package_type: 'lib' } },
      } as any),
    ).toBe('lib');
    expect(
      getLoadedPackageType({
        thonnasPackage: { type: 'module' },
      } as any),
    ).toBe('module');
    expect(
      getLoadedPackageType({
        thonnasPackage: {},
      } as any),
    ).toBe('component');
    expect(
      getLoadedPackageType({
        thonnasPackage: { thonnas: { type: 'lib' } },
      } as any),
    ).toBe('lib');
    expect(
      getLoadedPackageType({
        thonnasPackage: { thonnas: null, package_type: 'lib' },
      } as any),
    ).toBe('lib');
  });
});

