import {
  buildOneOfChoices,
  filterOneOfOptionsBySupportedComponents,
  normalizeOneOfDependenciesRecord,
  normalizeOneOfGroup,
  packageNameToComponentKey,
} from '../one-of-dependencies';
import type { LoadedPackage } from '../package-loader';

describe('one-of-dependencies', () => {
  it('normalizes array-form one-of groups', () => {
    expect(normalizeOneOfGroup(['@thonnas/api-go', '@thonnas/api-nest'])).toEqual({
      options: ['@thonnas/api-go', '@thonnas/api-nest'],
    });
  });

  it('normalizes object-map one-of groups with versions', () => {
    expect(
      normalizeOneOfGroup({
        '@thonnas/metrics-otel-signoz': '^0.1.0',
        '@thonnas/metrics-otel-datadog': '^0.1.0',
      }),
    ).toEqual({
      options: ['@thonnas/metrics-otel-signoz', '@thonnas/metrics-otel-datadog'],
      versions: {
        '@thonnas/metrics-otel-signoz': '^0.1.0',
        '@thonnas/metrics-otel-datadog': '^0.1.0',
      },
    });
  });

  it('builds choices from mixed one-of formats', () => {
    const choices = buildOneOfChoices({
      api: ['@thonnas/api-go'],
      metrics: {
        '@thonnas/metrics-otel-signoz': '^0.1.0',
      },
    });

    expect(choices).toEqual([
      { group: 'api', options: ['@thonnas/api-go'] },
      {
        group: 'metrics',
        options: ['@thonnas/metrics-otel-signoz'],
        versions: { '@thonnas/metrics-otel-signoz': '^0.1.0' },
      },
    ]);
    expect(normalizeOneOfDependenciesRecord({
      metrics: {
        '@thonnas/metrics-otel-signoz': '^0.1.0',
      },
    })).toEqual({
      metrics: ['@thonnas/metrics-otel-signoz'],
    });
  });

  it('maps component alias package names to component keys', () => {
    expect(packageNameToComponentKey('@thonnas/component-api-go')).toBe('api-go');
    expect(packageNameToComponentKey('@thonnas/api-go')).toBe('api-go');
  });

  it('filters one-of options by supported_components', () => {
    const loaded = {
      thonnasPackage: {
        thonnas: {
          supported_components: ['api-go'],
        },
      },
    } as LoadedPackage;

    expect(
      filterOneOfOptionsBySupportedComponents(loaded, [
        '@thonnas/api-nest',
        '@thonnas/api-go',
      ]),
    ).toEqual(['@thonnas/api-go']);
  });
});

