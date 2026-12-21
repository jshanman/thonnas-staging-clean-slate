import { computeInstallPlanOrder, type InstallPlanOrderNode } from '../install-plan-order';

function node(
  name: string,
  packageType: InstallPlanOrderNode['packageType'],
  options: {
    dependencies?: string[];
    resolvedOneOf?: Record<string, string>;
  } = {},
): InstallPlanOrderNode {
  return {
    name,
    version: '0.1.0',
    packageType,
    dependencies: Object.fromEntries((options.dependencies ?? []).map((dependency) => [dependency, '^0.1.0'])),
    resolvedOneOf: options.resolvedOneOf,
  };
}

describe('computeInstallPlanOrder', () => {
  it('moves all components ahead of modules for the pb-buddy regression shape', () => {
    const ordered = computeInstallPlanOrder([
      node('@thonnas/queue-mqtt', 'component'),
      node('@thonnas/tm-worker-temporal', 'module'),
      node('@thonnas/api-go', 'component'),
      node('@thonnas/tm-user-count', 'module', {
        dependencies: ['@thonnas/queue-mqtt', '@thonnas/tm-worker-temporal', '@thonnas/api-go'],
      }),
    ]);

    expect(ordered.map((entry) => entry.name)).toEqual([
      '@thonnas/queue-mqtt',
      '@thonnas/api-go',
      '@thonnas/tm-worker-temporal',
      '@thonnas/tm-user-count',
    ]);
  });

  it('keeps lib dependencies ahead of components even when baseline order is reversed', () => {
    const ordered = computeInstallPlanOrder([
      node('@thonnas/api-nest', 'component', {
        dependencies: ['@thonnas/sdk-core'],
      }),
      node('@thonnas/sdk-core', 'lib'),
    ]);

    expect(ordered.map((entry) => entry.name)).toEqual([
      '@thonnas/sdk-core',
      '@thonnas/api-nest',
    ]);
  });

  it('uses resolved one-of selections for same-phase ordering', () => {
    const ordered = computeInstallPlanOrder([
      node('@thonnas/api-service', 'component', {
        resolvedOneOf: { storage: '@thonnas/dbt-postgres' },
      }),
      node('@thonnas/dbt-postgres', 'component'),
    ]);

    expect(ordered.map((entry) => entry.name)).toEqual([
      '@thonnas/dbt-postgres',
      '@thonnas/api-service',
    ]);
  });

  it('preserves baseline order among ready peers inside the same phase', () => {
    const ordered = computeInstallPlanOrder([
      node('@thonnas/component-c', 'component'),
      node('@thonnas/component-b', 'component'),
      node('@thonnas/component-d', 'component'),
      node('@thonnas/component-a', 'component', {
        dependencies: ['@thonnas/component-b', '@thonnas/component-c'],
      }),
    ]);

    expect(ordered.map((entry) => entry.name)).toEqual([
      '@thonnas/component-c',
      '@thonnas/component-b',
      '@thonnas/component-d',
      '@thonnas/component-a',
    ]);
  });

  it('orders module chains after components', () => {
    const ordered = computeInstallPlanOrder([
      node('@thonnas/tm-a', 'module', {
        dependencies: ['@thonnas/tm-b', '@thonnas/api-go'],
      }),
      node('@thonnas/tm-b', 'module', {
        dependencies: ['@thonnas/api-go'],
      }),
      node('@thonnas/api-go', 'component'),
    ]);

    expect(ordered.map((entry) => entry.name)).toEqual([
      '@thonnas/api-go',
      '@thonnas/tm-b',
      '@thonnas/tm-a',
    ]);
  });

  it('throws on cycles within a phase', () => {
    expect(() =>
      computeInstallPlanOrder([
        node('@thonnas/api-a', 'component', {
          dependencies: ['@thonnas/api-b'],
        }),
        node('@thonnas/api-b', 'component', {
          dependencies: ['@thonnas/api-a'],
        }),
      ]),
    ).toThrow('Circular dependency detected within component install phase');
  });
});

