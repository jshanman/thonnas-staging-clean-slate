import { describe, expect, it } from '@jest/globals';
import {
  ComponentRegistry,
  ComponentPackageMetadata,
  ModuleStrategyParticipant,
  LibStrategyParticipant,
} from '../../discovery/component-registry';
import {
  classifyStrategyRequirements,
  findGaps,
  findPendingResolutions,
  findDanglingResolutions,
} from '../strategy-requirement-resolver';
import { StrategyMappingFile, StrategyMappingResolution } from '../../../lib/types';
import { buildModuleInstanceKey, buildLibInstanceKey } from '../../utils/component-instance';

const need = (strategy: string, purpose: string = strategy) => ({ purpose, strategy });

const entry = (overrides: Partial<ComponentPackageMetadata>): ComponentPackageMetadata => ({
  key: 'x',
  packageName: '@thonnas/x',
  componentType: 'api',
  directory: `/repo/components/${overrides.key ?? 'x'}${overrides.componentAlias ? `-${overrides.componentAlias}` : ''}`,
  aliases: new Set(),
  dependenciesOneOf: {},
  ...overrides,
});

const moduleParticipant = (overrides: {
  parentInstanceKey: string;
  moduleKey: string;
  implementsStrategies?: string[];
  requiresStrategies?: ReturnType<typeof need>[];
}): ModuleStrategyParticipant => ({
  moduleKey: overrides.moduleKey,
  parentInstanceKey: overrides.parentInstanceKey,
  instanceKey: buildModuleInstanceKey(overrides.parentInstanceKey, overrides.moduleKey),
  implementsStrategies: overrides.implementsStrategies ?? [],
  requiresStrategies: overrides.requiresStrategies ?? [],
});

const libParticipant = (overrides: {
  libKey: string;
  implementsStrategies?: string[];
  requiresStrategies?: ReturnType<typeof need>[];
}): LibStrategyParticipant => ({
  libKey: overrides.libKey,
  instanceKey: buildLibInstanceKey(overrides.libKey),
  implementsStrategies: overrides.implementsStrategies ?? [],
  requiresStrategies: overrides.requiresStrategies ?? [],
});

describe('classifyStrategyRequirements', () => {
  it('classifies a strategy with zero implementers as a gap', () => {
    const registry = ComponentRegistry.fromEntries([
      entry({ key: 'api-nest', requiresStrategies: [need('database.transactional.document')] }),
    ]);

    const [status] = classifyStrategyRequirements(registry);

    expect(status.status).toBe('gap');
    expect(status.need).toEqual({
      consumer: 'api-nest',
      strategy: 'database.transactional.document',
      purpose: 'database.transactional.document',
    });
  });

  it('classifies a strategy with exactly one implementer as unambiguous', () => {
    const registry = ComponentRegistry.fromEntries([
      entry({ key: 'api-nest', requiresStrategies: [need('database.transactional.document')] }),
      entry({ key: 'dbt-mongo', implementsStrategies: ['database.transactional.document'] }),
    ]);

    const [status] = classifyStrategyRequirements(registry);

    expect(status).toEqual({
      status: 'unambiguous',
      need: {
        consumer: 'api-nest',
        strategy: 'database.transactional.document',
        purpose: 'database.transactional.document',
      },
      resolvedTo: 'dbt-mongo',
    });
  });

  it('classifies a strategy with more than one implementer as ambiguous, using instance keys', () => {
    const registry = ComponentRegistry.fromEntries([
      entry({
        key: 'api-nest',
        componentAlias: 'orders',
        requiresStrategies: [need('database.transactional.document', 'ORDERS_PRIMARY_DOCUMENT_DB')],
      }),
      entry({ key: 'dbt-mongo', implementsStrategies: ['database.transactional.document'] }),
      entry({ key: 'dbt-mongo-atlas', implementsStrategies: ['database.transactional.document'] }),
    ]);

    const [status] = classifyStrategyRequirements(registry);

    expect(status.status).toBe('ambiguous');
    expect(status.need.consumer).toBe('api-nest::orders');
    if (status.status === 'ambiguous') {
      expect(status.candidates.sort()).toEqual(['dbt-mongo', 'dbt-mongo-atlas']);
    }
  });

  it('independently resolves multiple aliased instances of the same consumer type', () => {
    const registry = ComponentRegistry.fromEntries([
      entry({
        key: 'api-nest',
        componentAlias: 'users',
        requiresStrategies: [need('database.transactional.document')],
      }),
      entry({
        key: 'api-nest',
        componentAlias: 'cms',
        requiresStrategies: [need('database.transactional.document')],
      }),
      entry({
        key: 'api-nest',
        componentAlias: 'orders',
        requiresStrategies: [need('database.transactional.document')],
      }),
      entry({ key: 'dbt-mongo', implementsStrategies: ['database.transactional.document'] }),
      entry({ key: 'dbt-mongo-atlas', implementsStrategies: ['database.transactional.document'] }),
    ]);

    const statuses = classifyStrategyRequirements(registry);

    expect(statuses).toHaveLength(3);
    expect(statuses.map((s) => s.need.consumer).sort()).toEqual([
      'api-nest::cms',
      'api-nest::orders',
      'api-nest::users',
    ]);
    // All three are ambiguous (2 candidates each) -- resolution between them is FEAT-011's install-time flow, not this classifier.
    expect(statuses.every((s) => s.status === 'ambiguous')).toBe(true);
  });

  it('keeps two purposes for the same strategy on the same consumer independent', () => {
    const registry = ComponentRegistry.fromEntries([
      entry({
        key: 'api-nest',
        componentAlias: 'orders',
        requiresStrategies: [
          need('database.transactional.document', 'ORDERS_PRIMARY_DOCUMENT_DB'),
          need('database.transactional.document', 'ORDERS_ARCHIVE_DOCUMENT_DB'),
        ],
      }),
      entry({ key: 'dbt-mongo', implementsStrategies: ['database.transactional.document'] }),
      entry({ key: 'dbt-mongo-atlas', implementsStrategies: ['database.transactional.document'] }),
    ]);

    const statuses = classifyStrategyRequirements(registry);

    expect(statuses).toHaveLength(2);
    expect(statuses.map((s) => s.need.purpose).sort()).toEqual([
      'ORDERS_ARCHIVE_DOCUMENT_DB',
      'ORDERS_PRIMARY_DOCUMENT_DB',
    ]);
  });

  it('a component implementing multiple strategies is a valid candidate for each, independently', () => {
    const registry = ComponentRegistry.fromEntries([
      entry({
        key: 'api-nest',
        requiresStrategies: [need('database.transactional.document'), need('infra.cache.keyvalue')],
      }),
      entry({ key: 'dbt-mongo', implementsStrategies: ['database.transactional.document', 'infra.cache.keyvalue'] }),
    ]);

    const statuses = classifyStrategyRequirements(registry);

    expect(statuses).toHaveLength(2);
    expect(statuses.every((s) => s.status === 'unambiguous')).toBe(true);
    expect(statuses.map((s) => (s as { resolvedTo: string }).resolvedTo)).toEqual(['dbt-mongo', 'dbt-mongo']);
  });

  it('two independent (consumer, strategy) pairs in the same registry are classified without cross-contamination', () => {
    const registry = ComponentRegistry.fromEntries([
      entry({ key: 'api-nest', requiresStrategies: [need('database.transactional.document')] }),
      entry({ key: 'dbt-mongo', implementsStrategies: ['database.transactional.document'] }),
      entry({ key: 'web-angular', requiresStrategies: [need('infra.cache.keyvalue')] }),
      entry({ key: 'cache-redis', implementsStrategies: ['infra.cache.keyvalue'] }),
    ]);

    const statuses = classifyStrategyRequirements(registry);

    expect(statuses).toHaveLength(2);
    const byConsumer = new Map(statuses.map((s) => [s.need.consumer, s]));
    expect(byConsumer.get('api-nest')).toEqual({
      status: 'unambiguous',
      need: { consumer: 'api-nest', strategy: 'database.transactional.document', purpose: 'database.transactional.document' },
      resolvedTo: 'dbt-mongo',
    });
    expect(byConsumer.get('web-angular')).toEqual({
      status: 'unambiguous',
      need: { consumer: 'web-angular', strategy: 'infra.cache.keyvalue', purpose: 'infra.cache.keyvalue' },
      resolvedTo: 'cache-redis',
    });
  });

  it('a component that both requires and implements the same strategy is a candidate for its own need (characterization: self-resolves, not excluded)', () => {
    // @intent Documents actual current behavior rather than assumed behavior -- there is no
    // self-exclusion guard in classifyStrategyRequirements today. If self-resolution is ever
    // judged undesirable, this test should be the one updated to lock in the new contract.
    const registry = ComponentRegistry.fromEntries([
      entry({
        key: 'dbt-mongo',
        requiresStrategies: [need('database.transactional.document')],
        implementsStrategies: ['database.transactional.document'],
      }),
    ]);

    const statuses = classifyStrategyRequirements(registry);

    expect(statuses).toEqual([
      {
        status: 'unambiguous',
        need: { consumer: 'dbt-mongo', strategy: 'database.transactional.document', purpose: 'database.transactional.document' },
        resolvedTo: 'dbt-mongo',
      },
    ]);
  });

  it('a component with no requiresStrategies at all produces no statuses (undefined field, not just an empty array)', () => {
    const registry = ComponentRegistry.fromEntries([
      entry({ key: 'web-angular' }), // requiresStrategies omitted entirely
      entry({ key: 'dbt-mongo', implementsStrategies: ['database.transactional.document'] }),
    ]);

    expect(classifyStrategyRequirements(registry)).toEqual([]);
  });
});

describe('classifyStrategyRequirements — module-level participation (FEAT-011)', () => {
  it('a module requiring a strategy that a component implements is unambiguous, keyed by the module\'s compound instance key', () => {
    const registry = ComponentRegistry.fromEntries(
      [entry({ key: 'api-nest' }), entry({ key: 'dbt-mongo', implementsStrategies: ['database.transactional.document'] })],
      [
        moduleParticipant({
          parentInstanceKey: 'api-nest',
          moduleKey: 'orders',
          requiresStrategies: [need('database.transactional.document')],
        }),
      ],
    );

    const statuses = classifyStrategyRequirements(registry);

    expect(statuses).toHaveLength(1);
    expect(statuses[0]).toEqual({
      status: 'unambiguous',
      need: {
        consumer: 'api-nest::module:orders',
        strategy: 'database.transactional.document',
        purpose: 'database.transactional.document',
      },
      resolvedTo: 'dbt-mongo',
    });
  });

  it('a module requiring a strategy nothing implements is a gap', () => {
    const registry = ComponentRegistry.fromEntries(
      [entry({ key: 'api-nest' })],
      [
        moduleParticipant({
          parentInstanceKey: 'api-nest',
          moduleKey: 'orders',
          requiresStrategies: [need('nothing.implements.this')],
        }),
      ],
    );

    const statuses = classifyStrategyRequirements(registry);

    expect(statuses).toEqual([
      { status: 'gap', need: { consumer: 'api-nest::module:orders', strategy: 'nothing.implements.this', purpose: 'nothing.implements.this' } },
    ]);
  });

  it('a module requiring a strategy implemented by both a component and another module is ambiguous, candidates spanning both', () => {
    const registry = ComponentRegistry.fromEntries(
      [entry({ key: 'api-nest' }), entry({ key: 'dbt-mongo', implementsStrategies: ['infra.cache.keyvalue'] })],
      [
        moduleParticipant({
          parentInstanceKey: 'api-nest',
          moduleKey: 'orders',
          requiresStrategies: [need('infra.cache.keyvalue')],
        }),
        moduleParticipant({
          parentInstanceKey: 'api-nest',
          moduleKey: 'cache-provider',
          implementsStrategies: ['infra.cache.keyvalue'],
        }),
      ],
    );

    const statuses = classifyStrategyRequirements(registry);

    expect(statuses).toHaveLength(1);
    expect(statuses[0].status).toBe('ambiguous');
    if (statuses[0].status === 'ambiguous') {
      expect(statuses[0].candidates.sort()).toEqual(['api-nest::module:cache-provider', 'dbt-mongo']);
    }
  });

  it('a module implementing a strategy is a valid resolution target for a component that requires it', () => {
    const registry = ComponentRegistry.fromEntries(
      [entry({ key: 'api-nest', requiresStrategies: [need('infra.cache.keyvalue')] })],
      [
        moduleParticipant({
          parentInstanceKey: 'worker-manager',
          moduleKey: 'embedded-cache',
          implementsStrategies: ['infra.cache.keyvalue'],
        }),
      ],
    );

    const statuses = classifyStrategyRequirements(registry);

    expect(statuses).toEqual([
      {
        status: 'unambiguous',
        need: { consumer: 'api-nest', strategy: 'infra.cache.keyvalue', purpose: 'infra.cache.keyvalue' },
        resolvedTo: 'worker-manager::module:embedded-cache',
      },
    ]);
  });

  it('a module that neither requires nor implements anything produces no statuses and is not registered as a participant at all', () => {
    const registry = ComponentRegistry.fromEntries([
      entry({ key: 'api-nest' }),
      entry({ key: 'dbt-mongo', implementsStrategies: ['database.transactional.document'] }),
    ]);
    // @intent Mirrors how the real registry behaves: toModuleStrategyParticipant() (component-registry.ts)
    // returns null for a module with no strategy fields at all, so it never even reaches listModuleParticipants().
    expect(registry.listModuleParticipants()).toEqual([]);

    const statuses = classifyStrategyRequirements(registry);

    expect(statuses).toEqual([]);
  });

  it('a sibling module with neither requires nor implements does not interfere with one that does', () => {
    const registry = ComponentRegistry.fromEntries(
      [entry({ key: 'api-nest' }), entry({ key: 'dbt-mongo', implementsStrategies: ['database.transactional.document'] })],
      [
        moduleParticipant({
          parentInstanceKey: 'api-nest',
          moduleKey: 'orders',
          requiresStrategies: [need('database.transactional.document')],
        }),
      ],
    );

    const statuses = classifyStrategyRequirements(registry);

    expect(statuses).toHaveLength(1);
    expect(statuses[0].need.consumer).toBe('api-nest::module:orders');
  });

  it('an aliased parent component\'s module gets a compound instance key nested under the alias', () => {
    const registry = ComponentRegistry.fromEntries(
      [
        entry({ key: 'api-nest', componentAlias: 'orders-svc' }),
        entry({ key: 'dbt-mongo', implementsStrategies: ['database.transactional.document'] }),
      ],
      [
        moduleParticipant({
          parentInstanceKey: 'api-nest::orders-svc',
          moduleKey: 'billing',
          requiresStrategies: [need('database.transactional.document')],
        }),
      ],
    );

    const statuses = classifyStrategyRequirements(registry);

    expect(statuses[0].need.consumer).toBe('api-nest::orders-svc::module:billing');
  });
});

describe('classifyStrategyRequirements — lib-level participation (FEAT-011)', () => {
  it('a lib implementing a strategy is a valid resolution target for a component that requires it (real-world shape: arch-thonnas)', () => {
    const registry = ComponentRegistry.fromEntries(
      [entry({ key: 'api-nest', requiresStrategies: [need('architecture.contracts.portable')] })],
      [],
      [libParticipant({ libKey: 'arch-thonnas', implementsStrategies: ['architecture.contracts.portable'] })],
    );

    const statuses = classifyStrategyRequirements(registry);

    expect(statuses).toEqual([
      {
        status: 'unambiguous',
        need: { consumer: 'api-nest', strategy: 'architecture.contracts.portable', purpose: 'architecture.contracts.portable' },
        resolvedTo: 'lib:arch-thonnas',
      },
    ]);
  });

  it('a component requiring a strategy nothing installed implements (not even a lib) is still a gap', () => {
    const registry = ComponentRegistry.fromEntries(
      [entry({ key: 'api-nest', requiresStrategies: [need('comms.events.pub-sub')] })],
      [],
      [libParticipant({ libKey: 'arch-thonnas', implementsStrategies: ['architecture.contracts.portable'] })],
    );

    const statuses = classifyStrategyRequirements(registry);

    expect(statuses).toEqual([
      { status: 'gap', need: { consumer: 'api-nest', strategy: 'comms.events.pub-sub', purpose: 'comms.events.pub-sub' } },
    ]);
  });

  it('a strategy implemented by both a lib and a component is ambiguous, candidates spanning both', () => {
    const registry = ComponentRegistry.fromEntries(
      [
        entry({ key: 'api-nest', requiresStrategies: [need('infra.cache.keyvalue')] }),
        entry({ key: 'cache-redis', implementsStrategies: ['infra.cache.keyvalue'] }),
      ],
      [],
      [libParticipant({ libKey: 'sdk-thonnas', implementsStrategies: ['infra.cache.keyvalue'] })],
    );

    const statuses = classifyStrategyRequirements(registry);

    expect(statuses).toHaveLength(1);
    expect(statuses[0].status).toBe('ambiguous');
    if (statuses[0].status === 'ambiguous') {
      expect(statuses[0].candidates.sort()).toEqual(['cache-redis', 'lib:sdk-thonnas']);
    }
  });

  it('a lib requiring a strategy that a component implements is unambiguous, keyed by the lib\'s instance key', () => {
    const registry = ComponentRegistry.fromEntries(
      [entry({ key: 'dbt-mongo', implementsStrategies: ['database.transactional.document'] })],
      [],
      [libParticipant({ libKey: 'some-lib', requiresStrategies: [need('database.transactional.document')] })],
    );

    const statuses = classifyStrategyRequirements(registry);

    expect(statuses).toEqual([
      {
        status: 'unambiguous',
        need: { consumer: 'lib:some-lib', strategy: 'database.transactional.document', purpose: 'database.transactional.document' },
        resolvedTo: 'dbt-mongo',
      },
    ]);
  });

  it('a lib that neither requires nor implements anything produces no statuses and is not registered as a participant at all', () => {
    const registry = ComponentRegistry.fromEntries(
      [entry({ key: 'api-nest' }), entry({ key: 'dbt-mongo', implementsStrategies: ['database.transactional.document'] })],
    );
    // @intent Mirrors real behavior: toLibStrategyParticipant() (component-registry.ts) returns
    // null for a lib with no strategy fields at all (e.g. a plain sdk-thonnas today), so it never
    // even reaches listLibParticipants().
    expect(registry.listLibParticipants()).toEqual([]);

    expect(classifyStrategyRequirements(registry)).toEqual([]);
  });

  it('a sibling lib with neither requires nor implements does not interfere with one that does', () => {
    const registry = ComponentRegistry.fromEntries(
      [entry({ key: 'api-nest', requiresStrategies: [need('architecture.contracts.portable')] })],
      [],
      [libParticipant({ libKey: 'arch-thonnas', implementsStrategies: ['architecture.contracts.portable'] })],
    );

    const statuses = classifyStrategyRequirements(registry);

    expect(statuses).toHaveLength(1);
    expect(statuses[0]).toMatchObject({ status: 'unambiguous', resolvedTo: 'lib:arch-thonnas' });
  });

  it('an ambiguous lib-or-component need, once resolved via the committed strategy mapping, resolves to the lib\'s instance key', () => {
    const registry = ComponentRegistry.fromEntries(
      [
        entry({ key: 'api-nest', requiresStrategies: [{ purpose: 'METRICS', strategy: 'observe.metrics.portable' }] }),
        entry({ key: 'metrics-otel-signoz', implementsStrategies: ['observe.metrics.portable'] }),
      ],
      [],
      [libParticipant({ libKey: 'arch-thonnas', implementsStrategies: ['observe.metrics.portable'] })],
    );
    const mapping: StrategyMappingFile = {
      schemaVersion: '1',
      resolutions: [
        {
          strategy: 'observe.metrics.portable',
          consumer: 'api-nest',
          purpose: 'METRICS',
          resolvedTo: 'lib:arch-thonnas',
          candidates: ['metrics-otel-signoz', 'lib:arch-thonnas'],
          resolvedBy: 'user',
          reasoning: 'test: prefer the portable noop for local dev',
          decidedAt: '2026-01-01T00:00:00Z',
        },
      ],
    };

    const statuses = classifyStrategyRequirements(registry);
    const ambiguous = statuses[0];
    expect(ambiguous.status).toBe('ambiguous');

    const pending = findPendingResolutions(statuses, mapping);
    expect(pending).toHaveLength(0); // already resolved, candidate set unchanged

    expect(findDanglingResolutions(mapping, registry)).toHaveLength(0);
  });
});

describe('findGaps', () => {
  it('extracts only gap statuses', () => {
    const registry = ComponentRegistry.fromEntries([
      entry({ key: 'api-nest', requiresStrategies: [need('nothing.implements.this')] }),
      entry({ key: 'web-angular', requiresStrategies: [need('database.transactional.document')] }),
      entry({ key: 'dbt-mongo', implementsStrategies: ['database.transactional.document'] }),
    ]);

    const gaps = findGaps(classifyStrategyRequirements(registry));

    expect(gaps).toHaveLength(1);
    expect(gaps[0].strategy).toBe('nothing.implements.this');
  });
});

describe('findPendingResolutions', () => {
  const registry = ComponentRegistry.fromEntries([
    entry({
      key: 'api-nest',
      componentAlias: 'orders',
      requiresStrategies: [need('database.transactional.document')],
    }),
    entry({ key: 'dbt-mongo', implementsStrategies: ['database.transactional.document'] }),
    entry({ key: 'dbt-mongo-atlas', implementsStrategies: ['database.transactional.document'] }),
  ]);

  const emptyMapping: StrategyMappingFile = { schemaVersion: '1', resolutions: [] };

  it('flags an ambiguous need with no existing resolution as pending', () => {
    const pending = findPendingResolutions(classifyStrategyRequirements(registry), emptyMapping);

    expect(pending).toHaveLength(1);
    expect(pending[0].reason).toBe('not-previously-resolved');
  });

  it('does not re-flag an already-resolved need whose candidate set is unchanged', () => {
    const existing: StrategyMappingResolution = {
      strategy: 'database.transactional.document',
      consumer: 'api-nest::orders',
      purpose: 'database.transactional.document',
      resolvedTo: 'dbt-mongo',
      candidates: ['dbt-mongo', 'dbt-mongo-atlas'],
      resolvedBy: 'user',
      reasoning: 'test',
      decidedAt: '2026-01-01T00:00:00Z',
    };

    const pending = findPendingResolutions(classifyStrategyRequirements(registry), {
      schemaVersion: '1',
      resolutions: [existing],
    });

    expect(pending).toHaveLength(0);
  });

  it('re-flags a resolved need as pending when the candidate set has drifted', () => {
    const staleResolution: StrategyMappingResolution = {
      strategy: 'database.transactional.document',
      consumer: 'api-nest::orders',
      purpose: 'database.transactional.document',
      resolvedTo: 'dbt-mongo',
      candidates: ['dbt-mongo'], // recorded before dbt-mongo-atlas was installed
      resolvedBy: 'user',
      reasoning: 'test',
      decidedAt: '2026-01-01T00:00:00Z',
    };

    const pending = findPendingResolutions(classifyStrategyRequirements(registry), {
      schemaVersion: '1',
      resolutions: [staleResolution],
    });

    expect(pending).toHaveLength(1);
    expect(pending[0].reason).toBe('candidate-set-changed');
  });
});

describe('findDanglingResolutions', () => {
  it('flags a resolution whose resolvedTo component is no longer installed (AC-3.3)', () => {
    const registry = ComponentRegistry.fromEntries([entry({ key: 'api-nest', componentAlias: 'orders' })]);
    const mapping: StrategyMappingFile = {
      schemaVersion: '1',
      resolutions: [
        {
          strategy: 'database.transactional.document',
          consumer: 'api-nest::orders',
          purpose: 'x',
          resolvedTo: 'dbt-mongo', // never installed in this registry
          candidates: ['dbt-mongo', 'dbt-mongo-atlas'],
          resolvedBy: 'user',
          reasoning: 'test',
          decidedAt: '2026-01-01T00:00:00Z',
        },
      ],
    };

    const errors = findDanglingResolutions(mapping, registry);

    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatch(/dbt-mongo/);
    expect(errors[0]).toMatch(/no longer installed/);
  });

  it('reports no errors when every resolvedTo is still installed', () => {
    const registry = ComponentRegistry.fromEntries([entry({ key: 'dbt-mongo' })]);
    const mapping: StrategyMappingFile = {
      schemaVersion: '1',
      resolutions: [
        {
          strategy: 'database.transactional.document',
          consumer: 'api-nest::orders',
          purpose: 'x',
          resolvedTo: 'dbt-mongo',
          candidates: ['dbt-mongo', 'dbt-mongo-atlas'],
          resolvedBy: 'user',
          reasoning: 'test',
          decidedAt: '2026-01-01T00:00:00Z',
        },
      ],
    };

    expect(findDanglingResolutions(mapping, registry)).toHaveLength(0);
  });

  it('resolvedTo an aliased component instance is recognized as installed (not just bare keys)', () => {
    const registry = ComponentRegistry.fromEntries([entry({ key: 'dbt-mongo', componentAlias: 'primary' })]);
    const mapping: StrategyMappingFile = {
      schemaVersion: '1',
      resolutions: [
        {
          strategy: 'database.transactional.document',
          consumer: 'api-nest',
          purpose: 'x',
          resolvedTo: 'dbt-mongo::primary',
          candidates: ['dbt-mongo::primary'],
          resolvedBy: 'user',
          reasoning: 'test',
          decidedAt: '2026-01-01T00:00:00Z',
        },
      ],
    };

    expect(findDanglingResolutions(mapping, registry)).toHaveLength(0);
  });

  it('flags only the dangling entries in a mapping with a mix of dangling and valid resolutions', () => {
    const registry = ComponentRegistry.fromEntries([entry({ key: 'dbt-mongo' }), entry({ key: 'cache-redis' })]);
    const mapping: StrategyMappingFile = {
      schemaVersion: '1',
      resolutions: [
        {
          strategy: 'database.transactional.document',
          consumer: 'api-nest',
          purpose: 'x',
          resolvedTo: 'dbt-mongo', // valid
          candidates: ['dbt-mongo'],
          resolvedBy: 'user',
          reasoning: 'test',
          decidedAt: '2026-01-01T00:00:00Z',
        },
        {
          strategy: 'infra.cache.keyvalue',
          consumer: 'web-angular',
          purpose: 'y',
          resolvedTo: 'cache-redis-uninstalled', // dangling
          candidates: ['cache-redis-uninstalled'],
          resolvedBy: 'user',
          reasoning: 'test',
          decidedAt: '2026-01-01T00:00:00Z',
        },
        {
          strategy: 'infra.cache.keyvalue',
          consumer: 'worker-manager',
          purpose: 'z',
          resolvedTo: 'cache-redis', // also valid
          candidates: ['cache-redis'],
          resolvedBy: 'user',
          reasoning: 'test',
          decidedAt: '2026-01-01T00:00:00Z',
        },
      ],
    };

    const errors = findDanglingResolutions(mapping, registry);

    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatch(/cache-redis-uninstalled/);
    expect(errors[0]).toMatch(/web-angular/);
  });

  it('reports no error when resolvedTo is a still-installed module\'s compound instance key', () => {
    const registry = ComponentRegistry.fromEntries(
      [entry({ key: 'api-nest' })],
      [moduleParticipant({ parentInstanceKey: 'worker-manager', moduleKey: 'embedded-cache', implementsStrategies: ['infra.cache.keyvalue'] })],
    );
    const mapping: StrategyMappingFile = {
      schemaVersion: '1',
      resolutions: [
        {
          strategy: 'infra.cache.keyvalue',
          consumer: 'api-nest',
          purpose: 'infra.cache.keyvalue',
          resolvedTo: 'worker-manager::module:embedded-cache',
          candidates: ['worker-manager::module:embedded-cache'],
          resolvedBy: 'user',
          reasoning: 'test',
          decidedAt: '2026-01-01T00:00:00Z',
        },
      ],
    };

    expect(findDanglingResolutions(mapping, registry)).toHaveLength(0);
  });

  it('flags a resolution whose resolvedTo module is no longer installed', () => {
    const registry = ComponentRegistry.fromEntries([entry({ key: 'api-nest' })]); // module uninstalled since resolution was recorded
    const mapping: StrategyMappingFile = {
      schemaVersion: '1',
      resolutions: [
        {
          strategy: 'infra.cache.keyvalue',
          consumer: 'api-nest',
          purpose: 'infra.cache.keyvalue',
          resolvedTo: 'worker-manager::module:embedded-cache',
          candidates: ['worker-manager::module:embedded-cache'],
          resolvedBy: 'user',
          reasoning: 'test',
          decidedAt: '2026-01-01T00:00:00Z',
        },
      ],
    };

    const errors = findDanglingResolutions(mapping, registry);

    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatch(/worker-manager::module:embedded-cache/);
    expect(errors[0]).toMatch(/no longer installed/);
  });

  it('reports no error when resolvedTo is a still-installed lib\'s instance key', () => {
    const registry = ComponentRegistry.fromEntries(
      [entry({ key: 'api-nest' })],
      [],
      [libParticipant({ libKey: 'arch-thonnas', implementsStrategies: ['architecture.contracts.portable'] })],
    );
    const mapping: StrategyMappingFile = {
      schemaVersion: '1',
      resolutions: [
        {
          strategy: 'architecture.contracts.portable',
          consumer: 'api-nest',
          purpose: 'architecture.contracts.portable',
          resolvedTo: 'lib:arch-thonnas',
          candidates: ['lib:arch-thonnas'],
          resolvedBy: 'user',
          reasoning: 'test',
          decidedAt: '2026-01-01T00:00:00Z',
        },
      ],
    };

    expect(findDanglingResolutions(mapping, registry)).toHaveLength(0);
  });

  it('flags a resolution whose resolvedTo lib is no longer installed', () => {
    const registry = ComponentRegistry.fromEntries([entry({ key: 'api-nest' })]); // lib uninstalled since resolution was recorded
    const mapping: StrategyMappingFile = {
      schemaVersion: '1',
      resolutions: [
        {
          strategy: 'architecture.contracts.portable',
          consumer: 'api-nest',
          purpose: 'architecture.contracts.portable',
          resolvedTo: 'lib:arch-thonnas',
          candidates: ['lib:arch-thonnas'],
          resolvedBy: 'user',
          reasoning: 'test',
          decidedAt: '2026-01-01T00:00:00Z',
        },
      ],
    };

    const errors = findDanglingResolutions(mapping, registry);

    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatch(/lib:arch-thonnas/);
    expect(errors[0]).toMatch(/no longer installed/);
  });
});

