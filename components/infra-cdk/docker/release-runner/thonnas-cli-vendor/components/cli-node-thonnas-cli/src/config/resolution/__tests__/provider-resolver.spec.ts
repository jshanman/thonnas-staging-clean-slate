import { describe, expect, it } from '@jest/globals';
import { ProviderResolver } from '../provider-resolver';
import { ComponentRegistry } from '../../discovery/component-registry';

const buildRegistry = () =>
  ComponentRegistry.fromEntries([
    {
      key: 'api-nest',
      packageName: '@thonnas/component-api-nest',
      componentType: 'api',
      directory: '/repo/components/api-nest',
      modulePath: 'src/modules',
      aliases: new Set(['api-primary']),
      dependenciesOneOf: {},
    },
    {
      key: 'dbt-postgres',
      packageName: '@thonnas/component-dbt-postgres',
      componentType: 'dbt',
      directory: '/repo/components/dbt-postgres',
      modulePath: undefined,
      aliases: new Set(),
      dependenciesOneOf: {},
    },
    {
      key: 'web-angular',
      packageName: '@thonnas/component-web-angular',
      componentType: 'web',
      directory: '/repo/components/web-angular',
      modulePath: 'src/app/modules',
      aliases: new Set(),
      dependenciesOneOf: {
        api: ['@thonnas/component-api-nest', '@thonnas/component-api-go'],
      },
    },
    {
      key: 'infra-docker',
      packageName: '@thonnas/infra-docker',
      componentType: 'infra',
      directory: '/repo/components/infra-docker',
      modulePath: undefined,
      aliases: new Set(),
      dependenciesOneOf: {},
      envScopes: ['development'],
    },
    {
      key: 'infra-cdk',
      packageName: '@thonnas/infra-cdk',
      componentType: 'infra',
      directory: '/repo/components/infra-cdk',
      modulePath: undefined,
      aliases: new Set(),
      dependenciesOneOf: {},
      envScopes: ['beta', 'release', 'production'],
    },
  ]);

describe('ProviderResolver', () => {
  it('resolves provider by component type when unique', () => {
    const registry = buildRegistry();
    const resolver = new ProviderResolver(registry);
    const provider = resolver.resolve('dbt', 'web-angular');
    expect(provider).toBe('dbt-postgres');
  });

  it('resolves provider by explicit key', () => {
    const registry = buildRegistry();
    const resolver = new ProviderResolver(registry);
    const provider = resolver.resolve({ key: 'api-nest' }, 'web-angular');
    expect(provider).toBe('api-nest');
  });

  it('errors when provider is ambiguous', () => {
    const registry = ComponentRegistry.fromEntries([
      {
        key: 'api-nest',
        packageName: '@thonnas/component-api-nest',
        componentType: 'api',
        directory: '/repo/components/api-nest',
        aliases: new Set(),
        dependenciesOneOf: {},
      },
      {
        key: 'api-go',
        packageName: '@thonnas/component-api-go',
        componentType: 'api',
        directory: '/repo/components/api-go',
        aliases: new Set(),
        dependenciesOneOf: {},
      },
      {
        key: 'web-angular',
        packageName: '@thonnas/component-web-angular',
        componentType: 'web',
        directory: '/repo/components/web-angular',
        aliases: new Set(),
        dependenciesOneOf: {},
      },
    ]);
    const resolver = new ProviderResolver(registry);
    expect(() => resolver.resolve('api', 'web-angular')).toThrow(/Ambiguous provider/);
  });

  it('prioritizes infra providers based on env scope by default', () => {
    const registry = buildRegistry();
    const resolver = new ProviderResolver(registry);
    const candidates = resolver.resolveCandidates(
      { type: 'infra' },
      'web-angular',
      undefined,
      'beta',
    );
    expect(candidates).toEqual(['infra-cdk', 'infra-docker']);
  });

  it('honors per-import priority overrides for infra providers', () => {
    const registry = buildRegistry();
    const resolver = new ProviderResolver(registry);
    const candidates = resolver.resolveCandidates(
      { type: 'infra', priority: ['infra-docker'] },
      'web-angular',
      undefined,
      'beta',
    );
    expect(candidates[0]).toBe('infra-docker');
  });

  it('resolves provider by keyPattern when exactly one registry key matches', () => {
    const registry = ComponentRegistry.fromEntries([
      {
        key: 'metrics-otel-grpc',
        packageName: '@thonnas/component-metrics-otel-grpc',
        componentType: 'metrics',
        directory: '/repo/components/metrics-otel-grpc',
        aliases: new Set(),
        dependenciesOneOf: {},
      },
      {
        key: 'web-angular',
        packageName: '@thonnas/component-web-angular',
        componentType: 'web',
        directory: '/repo/components/web-angular',
        aliases: new Set(),
        dependenciesOneOf: {},
      },
    ]);
    const resolver = new ProviderResolver(registry);
    const provider = resolver.resolve(
      { keyPattern: '^metrics-otel(-|$)' },
      'web-angular',
    );
    expect(provider).toBe('metrics-otel-grpc');
  });

  it('returns multiple keyPattern matches in stable sorted order', () => {
    const registry = ComponentRegistry.fromEntries([
      {
        key: 'metrics-otel-b',
        packageName: '@thonnas/pkg-b',
        componentType: 'metrics',
        directory: '/repo/components/metrics-otel-b',
        aliases: new Set(),
        dependenciesOneOf: {},
      },
      {
        key: 'metrics-otel-a',
        packageName: '@thonnas/pkg-a',
        componentType: 'metrics',
        directory: '/repo/components/metrics-otel-a',
        aliases: new Set(),
        dependenciesOneOf: {},
      },
      {
        key: 'web-angular',
        packageName: '@thonnas/component-web-angular',
        componentType: 'web',
        directory: '/repo/components/web-angular',
        aliases: new Set(),
        dependenciesOneOf: {},
      },
    ]);
    const resolver = new ProviderResolver(registry);
    const candidates = resolver.resolveCandidates(
      { keyPattern: '^metrics-otel' },
      'web-angular',
    );
    expect(candidates).toEqual(['metrics-otel-a', 'metrics-otel-b']);
  });

  it('throws on invalid keyPattern regex with pattern and consumer context', () => {
    const registry = buildRegistry();
    const resolver = new ProviderResolver(registry);
    expect(() =>
      resolver.resolve({ keyPattern: '[' }, 'web-angular'),
    ).toThrow(/Invalid provider\.keyPattern for component "web-angular"/);
    expect(() =>
      resolver.resolve({ keyPattern: '[' }, 'web-angular'),
    ).toThrow(/\[/);
  });

  it('rejects both key and keyPattern on the same descriptor', () => {
    const registry = buildRegistry();
    const resolver = new ProviderResolver(registry);
    expect(() =>
      resolver.resolve({ key: 'api-nest', keyPattern: '^api-' }, 'web-angular'),
    ).toThrow(/cannot set both key and keyPattern/);
  });

  it('anchors keyPattern so dbt-mongo variants match but dbt-mongodb does not', () => {
    const registry = ComponentRegistry.fromEntries([
      {
        key: 'dbt-mongo',
        packageName: '@thonnas/component-dbt-mongo',
        componentType: 'dbt',
        directory: '/repo/components/dbt-mongo',
        aliases: new Set(),
        dependenciesOneOf: {},
      },
      {
        key: 'dbt-mongo-atlas',
        packageName: '@thonnas/component-dbt-mongo-atlas',
        componentType: 'dbt',
        directory: '/repo/components/dbt-mongo-atlas',
        aliases: new Set(),
        dependenciesOneOf: {},
      },
      {
        key: 'dbt-mongodb',
        packageName: '@thonnas/component-dbt-mongodb',
        componentType: 'dbt',
        directory: '/repo/components/dbt-mongodb',
        aliases: new Set(),
        dependenciesOneOf: {},
      },
      {
        key: 'web-angular',
        packageName: '@thonnas/component-web-angular',
        componentType: 'web',
        directory: '/repo/components/web-angular',
        aliases: new Set(),
        dependenciesOneOf: {},
      },
    ]);
    const resolver = new ProviderResolver(registry);
    const candidates = resolver.resolveCandidates(
      { keyPattern: '^dbt-mongo(-|$)' },
      'web-angular',
    );
    expect(candidates).toEqual(['dbt-mongo', 'dbt-mongo-atlas']);
  });
});

describe('ProviderResolver - FEAT-011 strategy descriptor', () => {
  const buildStrategyRegistry = () =>
    ComponentRegistry.fromEntries([
      {
        key: 'api-nest',
        packageName: '@thonnas/component-api-nest',
        componentType: 'api',
        directory: '/repo/components/api-nest',
        componentAlias: 'orders',
        aliases: new Set(),
        dependenciesOneOf: {},
      },
      {
        key: 'dbt-mongo',
        packageName: '@thonnas/dbt-mongo',
        componentType: 'dbt',
        directory: '/repo/components/dbt-mongo',
        aliases: new Set(),
        dependenciesOneOf: {},
        implementsStrategies: ['database.transactional.document'],
      },
      {
        key: 'dbt-mongo-atlas',
        packageName: '@thonnas/dbt-mongo-atlas',
        componentType: 'dbt',
        directory: '/repo/components/dbt-mongo-atlas',
        aliases: new Set(),
        dependenciesOneOf: {},
        implementsStrategies: ['database.transactional.document'],
      },
    ]);

  it('resolves directly when exactly one component implements the strategy, without consulting the mapping', () => {
    const registry = ComponentRegistry.fromEntries([
      {
        key: 'api-nest',
        packageName: '@thonnas/component-api-nest',
        componentType: 'api',
        directory: '/repo/components/api-nest',
        aliases: new Set(),
        dependenciesOneOf: {},
      },
      {
        key: 'dbt-mongo',
        packageName: '@thonnas/dbt-mongo',
        componentType: 'dbt',
        directory: '/repo/components/dbt-mongo',
        aliases: new Set(),
        dependenciesOneOf: {},
        implementsStrategies: ['database.transactional.document'],
      },
    ]);
    const resolver = new ProviderResolver(registry);
    const candidates = resolver.resolveCandidates(
      { strategy: 'database.transactional.document' },
      'api-nest',
    );
    expect(candidates).toEqual(['dbt-mongo']);
  });

  it('throws when zero components implement the strategy', () => {
    const registry = buildStrategyRegistry();
    const resolver = new ProviderResolver(registry);
    expect(() =>
      resolver.resolveCandidates({ strategy: 'nothing.implements.this' }, 'api-nest', 'orders'),
    ).toThrow(/No installed component implements strategy "nothing\.implements\.this"/);
  });

  it('resolves an ambiguous strategy using the recorded mapping entry, keyed by (consumer, purpose)', () => {
    const registry = buildStrategyRegistry();
    const mapping = {
      schemaVersion: '1' as const,
      resolutions: [
        {
          strategy: 'database.transactional.document',
          consumer: 'api-nest::orders',
          purpose: 'ORDERS_PRIMARY_DOCUMENT_DB',
          resolvedTo: 'dbt-mongo-atlas',
          candidates: ['dbt-mongo', 'dbt-mongo-atlas'],
          resolvedBy: 'user' as const,
          reasoning: 'test',
          decidedAt: '2026-01-01T00:00:00Z',
        },
      ],
    };
    const resolver = new ProviderResolver(registry, mapping);
    const candidates = resolver.resolveCandidates(
      { strategy: 'database.transactional.document' },
      'api-nest',
      'orders',
      undefined,
      undefined,
      'ORDERS_PRIMARY_DOCUMENT_DB',
    );
    expect(candidates).toEqual(['dbt-mongo-atlas']);
  });

  it('falls back to using the strategy string itself as purpose when no importName is given', () => {
    const registry = buildStrategyRegistry();
    const mapping = {
      schemaVersion: '1' as const,
      resolutions: [
        {
          strategy: 'database.transactional.document',
          consumer: 'api-nest::orders',
          purpose: 'database.transactional.document', // default purpose == strategy string
          resolvedTo: 'dbt-mongo',
          candidates: ['dbt-mongo', 'dbt-mongo-atlas'],
          resolvedBy: 'ai' as const,
          reasoning: 'test',
          decidedAt: '2026-01-01T00:00:00Z',
        },
      ],
    };
    const resolver = new ProviderResolver(registry, mapping);
    // No importName passed (6th arg omitted) -- purpose should default to the strategy string.
    const candidates = resolver.resolveCandidates(
      { strategy: 'database.transactional.document' },
      'api-nest',
      'orders',
    );
    expect(candidates).toEqual(['dbt-mongo']);
  });

  it('throws a clear, actionable error when ambiguous and no resolution is recorded -- never guesses', () => {
    const registry = buildStrategyRegistry();
    const resolver = new ProviderResolver(registry); // no strategyMapping passed at all
    expect(() =>
      resolver.resolveCandidates(
        { strategy: 'database.transactional.document' },
        'api-nest',
        'orders',
        undefined,
        undefined,
        'ORDERS_PRIMARY_DOCUMENT_DB',
      ),
    ).toThrow(/no resolution is recorded.*thonnas component install/is);
  });

  it('fails closed when the recorded resolution points at a component that no longer implements the strategy', () => {
    const registry = buildStrategyRegistry();
    const mapping = {
      schemaVersion: '1' as const,
      resolutions: [
        {
          strategy: 'database.transactional.document',
          consumer: 'api-nest::orders',
          purpose: 'ORDERS_PRIMARY_DOCUMENT_DB',
          resolvedTo: 'dbt-mongo-legacy', // not in the registry at all
          candidates: ['dbt-mongo', 'dbt-mongo-atlas'],
          resolvedBy: 'user' as const,
          reasoning: 'test',
          decidedAt: '2026-01-01T00:00:00Z',
        },
      ],
    };
    const resolver = new ProviderResolver(registry, mapping);
    expect(() =>
      resolver.resolveCandidates(
        { strategy: 'database.transactional.document' },
        'api-nest',
        'orders',
        undefined,
        undefined,
        'ORDERS_PRIMARY_DOCUMENT_DB',
      ),
    ).toThrow(/dbt-mongo-legacy.*no longer installed|no longer installed.*dbt-mongo-legacy/is);
  });

  it('non-strict mode warns and returns an empty array instead of throwing', () => {
    const registry = buildStrategyRegistry();
    const resolver = new ProviderResolver(registry);
    const candidates = resolver.resolveCandidates(
      { strategy: 'database.transactional.document' },
      'api-nest',
      'orders',
      undefined,
      { strict: false },
      'ORDERS_PRIMARY_DOCUMENT_DB',
    );
    expect(candidates).toEqual([]);
  });
});


