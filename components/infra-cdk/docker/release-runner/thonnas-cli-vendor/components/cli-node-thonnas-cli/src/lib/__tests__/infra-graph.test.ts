/**
 * buildInfraGraph tests. Deliberately reuses real ComponentRegistry.load
 * (not mocked) against real temp-dir fixtures -- this is the same discovery
 * path `thonnas component install` and `config resolve` already exercise, so
 * a fixture-based test here is a more honest check than mocking the registry.
 */

import * as fs from 'fs-extra';
import * as path from 'path';
import * as os from 'os';
import Ajv from 'ajv';
import addFormats from 'ajv-formats';
import { buildInfraGraph, writeInfraGraph, defaultInfraGraphPath } from '../infra-graph';
import infraGraphSchema from '../../config/schemas/infra-graph.schema.json';

describe('buildInfraGraph', () => {
  let tempDir: string;

  beforeEach(async () => {
    tempDir = path.join(os.tmpdir(), `thonnas-infra-graph-test-${Date.now()}`);
    await fs.ensureDir(tempDir);
  });

  afterEach(async () => {
    if (await fs.pathExists(tempDir)) {
      await fs.remove(tempDir);
    }
  });

  const writeComponent = async (
    key: string,
    thonnas: Record<string, unknown>,
    folderName: string = key,
  ) => {
    const dir = path.join(tempDir, 'components', folderName);
    await fs.ensureDir(dir);
    await fs.writeJSON(path.join(dir, 'thonnas-package.json'), {
      name: `@thonnas/${key}`,
      version: '1.0.0',
      thonnas: { package_type: 'component', key, ...thonnas },
    });
    return dir;
  };

  const writeInfraFile = async (componentDir: string, defaultBlock: Record<string, unknown>) => {
    await fs.writeJSON(path.join(componentDir, 'thonnas-infra.json'), {
      thonnasInfraVersion: 1,
      default: defaultBlock,
    });
  };

  // @intent Real module discovery reads module_path off the PARENT component's own thonnas block,
  // so writeComponent's caller must pass { module_path: 'src/modules' } (or whatever path is used
  // here) for discoverModules to find anything written by this helper.
  const writeModule = async (
    componentDir: string,
    moduleKey: string,
    thonnas: Record<string, unknown>,
    modulePath: string = 'src/modules',
  ) => {
    const dir = path.join(componentDir, modulePath, moduleKey);
    await fs.ensureDir(dir);
    await fs.writeJSON(path.join(dir, 'thonnas-package.json'), {
      name: `@thonnas/module-${moduleKey}`,
      version: '1.0.0',
      thonnas: { package_type: 'module', ...thonnas },
    });
    return dir;
  };

  // @intent Real lib discovery scans recursively under <projectRoot>/.thonnas/libs/ for any
  // directory containing a thonnas-package.json with package_type "lib" (discoverLibs in
  // discovery.ts) -- libs are project-scoped singletons, not nested under a component like modules.
  const writeLib = async (libKey: string, thonnas: Record<string, unknown>) => {
    const dir = path.join(tempDir, '.thonnas', 'libs', libKey);
    await fs.ensureDir(dir);
    await fs.writeJSON(path.join(dir, 'thonnas-package.json'), {
      name: `@thonnas/${libKey}`,
      version: '1.0.0',
      thonnas: { package_type: 'lib', key: libKey, ...thonnas },
    });
    return dir;
  };

  it('produces an unambiguous edge when exactly one component implements a required strategy', async () => {
    await writeComponent('api-nest', {
      requires_strategies: ['database.transactional.document'],
    });
    await writeComponent('dbt-mongo', {
      implements_strategies: ['database.transactional.document'],
    });

    const graph = await buildInfraGraph(tempDir);

    expect(graph.edges).toEqual([
      {
        from: 'api-nest',
        to: 'dbt-mongo',
        strategy: 'database.transactional.document',
        purpose: 'database.transactional.document',
        resolvedVia: 'unambiguous',
        source: 'requires-strategies',
      },
    ]);
    expect(graph.unresolved).toHaveLength(0);
  });

  it('reports a gap when no installed component implements the required strategy', async () => {
    await writeComponent('api-nest', {
      requires_strategies: ['nothing.implements.this'],
    });

    const graph = await buildInfraGraph(tempDir);

    expect(graph.edges).toHaveLength(0);
    expect(graph.unresolved).toEqual([
      {
        need: { consumer: 'api-nest', strategy: 'nothing.implements.this', purpose: 'nothing.implements.this' },
        reason: 'gap',
      },
    ]);
  });

  it('reports ambiguous-not-resolved when more than one candidate exists and nothing is recorded', async () => {
    await writeComponent('api-nest', {
      requires_strategies: ['database.transactional.document'],
    });
    await writeComponent('dbt-mongo', { implements_strategies: ['database.transactional.document'] });
    await writeComponent('dbt-mongo-atlas', { implements_strategies: ['database.transactional.document'] });

    const graph = await buildInfraGraph(tempDir);

    expect(graph.edges).toHaveLength(0);
    expect(graph.unresolved).toHaveLength(1);
    expect(graph.unresolved[0].reason).toBe('ambiguous-not-resolved');
    expect(graph.unresolved[0].candidates?.sort()).toEqual(['dbt-mongo', 'dbt-mongo-atlas']);
  });

  it('produces a mapping-resolved edge for an ambiguous strategy once .thonnas/strategy-mapping.json records a decision', async () => {
    await writeComponent('api-nest', {
      requires_strategies: [{ purpose: 'ORDERS_PRIMARY_DOCUMENT_DB', strategy: 'database.transactional.document' }],
    });
    await writeComponent('dbt-mongo', { implements_strategies: ['database.transactional.document'] });
    await writeComponent('dbt-mongo-atlas', { implements_strategies: ['database.transactional.document'] });
    await fs.ensureDir(path.join(tempDir, '.thonnas'));
    await fs.writeJSON(path.join(tempDir, '.thonnas', 'strategy-mapping.json'), {
      schemaVersion: '1',
      resolutions: [
        {
          strategy: 'database.transactional.document',
          consumer: 'api-nest',
          purpose: 'ORDERS_PRIMARY_DOCUMENT_DB',
          resolvedTo: 'dbt-mongo-atlas',
          candidates: ['dbt-mongo', 'dbt-mongo-atlas'],
          resolvedBy: 'user',
          reasoning: 'test',
          decidedAt: '2026-01-01T00:00:00Z',
        },
      ],
    });

    const graph = await buildInfraGraph(tempDir);

    expect(graph.edges).toEqual([
      {
        from: 'api-nest',
        to: 'dbt-mongo-atlas',
        strategy: 'database.transactional.document',
        purpose: 'ORDERS_PRIMARY_DOCUMENT_DB',
        resolvedVia: 'mapping',
        source: 'requires-strategies',
      },
    ]);
    expect(graph.unresolved).toHaveLength(0);
  });

  it('two purposes for the same strategy on one consumer, resolving to one shared provider, produce two edges to the same node', async () => {
    await writeComponent('cache-consumer', {
      requires_strategies: [
        { purpose: 'SESSION_CACHE', strategy: 'infra.cache.keyvalue' },
        { purpose: 'RATE_LIMIT_CACHE', strategy: 'infra.cache.keyvalue' },
      ],
    });
    await writeComponent('cache-redis', { implements_strategies: ['infra.cache.keyvalue'] });

    const graph = await buildInfraGraph(tempDir);

    expect(graph.edges).toHaveLength(2);
    expect(graph.edges.every((e) => e.to === 'cache-redis')).toBe(true);
    expect(graph.edges.map((e) => e.purpose).sort()).toEqual(['RATE_LIMIT_CACHE', 'SESSION_CACHE']);
  });

  it('a component implementing multiple strategies produces a separate resolved edge for each distinct consumer', async () => {
    await writeComponent('api-nest', { requires_strategies: ['database.transactional.document'] });
    await writeComponent('worker-manager', { requires_strategies: ['infra.cache.keyvalue'] });
    await writeComponent('dbt-mongo', {
      implements_strategies: ['database.transactional.document', 'infra.cache.keyvalue'],
    });

    const graph = await buildInfraGraph(tempDir);

    expect(graph.edges).toHaveLength(2);
    expect(graph.edges.every((e) => e.to === 'dbt-mongo')).toBe(true);
    expect(graph.edges.map((e) => e.from).sort()).toEqual(['api-nest', 'worker-manager']);
    expect(graph.unresolved).toHaveLength(0);
  });

  it('two unrelated (consumer, strategy) pairs resolve independently, without cross-contaminating each other\'s edge', async () => {
    await writeComponent('api-nest', { requires_strategies: ['database.transactional.document'] });
    await writeComponent('dbt-mongo', { implements_strategies: ['database.transactional.document'] });
    await writeComponent('web-angular', { requires_strategies: ['infra.cache.keyvalue'] });
    await writeComponent('cache-redis', { implements_strategies: ['infra.cache.keyvalue'] });

    const graph = await buildInfraGraph(tempDir);

    expect(graph.edges).toHaveLength(2);
    const byFrom = new Map(graph.edges.map((e) => [e.from, e]));
    expect(byFrom.get('api-nest')?.to).toBe('dbt-mongo');
    expect(byFrom.get('web-angular')?.to).toBe('cache-redis');
  });

  it('a component that requires and implements the same strategy produces a self-loop edge without error', async () => {
    await writeComponent('dbt-mongo', {
      requires_strategies: ['database.transactional.document'],
      implements_strategies: ['database.transactional.document'],
    });

    const graph = await buildInfraGraph(tempDir);

    expect(graph.edges).toEqual([
      {
        from: 'dbt-mongo',
        to: 'dbt-mongo',
        strategy: 'database.transactional.document',
        purpose: 'database.transactional.document',
        resolvedVia: 'unambiguous',
        source: 'requires-strategies',
      },
    ]);
    expect(graph.unresolved).toHaveLength(0);
  });

  it('includes every installed instance as a node, even ones with no requires/implements strategies', async () => {
    await writeComponent('web-angular', {});

    const graph = await buildInfraGraph(tempDir);

    expect(graph.nodes).toEqual([
      {
        instanceKey: 'web-angular',
        componentKey: 'web-angular',
        alias: undefined,
        implementsStrategies: [],
        serviceName: 'web-angular',
        endpoints: [],
      },
    ]);
  });

  describe('serviceName / {componentHost} resolution', () => {
    it('resolves serviceName to the bare component key when unaliased', async () => {
      const dir = await writeComponent('cache-redis', {});
      await writeInfraFile(dir, { endpoints: { internal: { primary: { host: '{componentHost}', port: 6379 } } } });

      const graph = await buildInfraGraph(tempDir);

      expect(graph.nodes[0].serviceName).toBe('cache-redis');
      expect(graph.nodes[0].endpoints).toEqual([{ name: 'primary', host: 'cache-redis', containerPort: 6379, hostPort: undefined }]);
    });

    it('resolves serviceName to the alias, not a key-alias composite, when aliased', async () => {
      // @intent thonnas.alias isn't a normal package.json field the writeComponent helper models directly --
      // set it via the raw thonnas block the same way component-registry.ts reads it.
      const dir = path.join(tempDir, 'components', 'api-nest-orders');
      await fs.ensureDir(dir);
      await fs.writeJSON(path.join(dir, 'thonnas-package.json'), {
        name: '@thonnas/api-nest',
        version: '1.0.0',
        thonnas: { package_type: 'component', key: 'api-nest', alias: 'orders' },
      });
      await writeInfraFile(dir, { endpoints: { internal: { primary: { host: '{componentHost}', port: 3000 } } } });

      const graph = await buildInfraGraph(tempDir);

      expect(graph.nodes[0].instanceKey).toBe('api-nest::orders');
      expect(graph.nodes[0].serviceName).toBe('orders');
      expect(graph.nodes[0].endpoints[0].host).toBe('orders');
    });

    it('honors a pre-token literal equal to the component key, still resolving to the alias when aliased', async () => {
      const dir = path.join(tempDir, 'components', 'api-nest-orders');
      await fs.ensureDir(dir);
      await fs.writeJSON(path.join(dir, 'thonnas-package.json'), {
        name: '@thonnas/api-nest',
        version: '1.0.0',
        thonnas: { package_type: 'component', key: 'api-nest', alias: 'orders' },
      });
      await writeInfraFile(dir, { endpoints: { internal: { primary: { host: 'api-nest', port: 3000 } } } });

      const graph = await buildInfraGraph(tempDir);

      expect(graph.nodes[0].serviceName).toBe('orders');
      expect(graph.nodes[0].endpoints[0].host).toBe('orders');
    });

    it('uses an explicit serviceName declaration for a multi-service component\'s real depends_on target', async () => {
      const dir = await writeComponent('metrics-otel-signoz', {
        implements_strategies: ['observe.metrics.otel'],
      });
      await writeInfraFile(dir, {
        endpoints: {
          internal: {
            default: { host: 'metrics-otel-signoz-collector', serviceName: 'otel-collector', port: 4317 },
            http: { host: 'metrics-otel-signoz-collector', serviceName: 'otel-collector', port: 4318 },
          },
        },
      });

      const graph = await buildInfraGraph(tempDir);

      // depends_on/{serviceName} target: the declared real compose service, not the componentKey or the alias.
      expect(graph.nodes[0].serviceName).toBe('otel-collector');
      // env-var/connection-string value: the declared alias itself, untouched -- serviceName is depends_on-only.
      expect(graph.nodes[0].endpoints.map((e) => e.host)).toEqual(['metrics-otel-signoz-collector', 'metrics-otel-signoz-collector']);
    });

    it('fails closed with an actionable error when a declared host needs an explicit serviceName but none is declared', async () => {
      const dir = await writeComponent('mystery-multi', {});
      await writeInfraFile(dir, { endpoints: { internal: { default: { host: 'some-undeclared-alias', port: 1234 } } } });

      await expect(buildInfraGraph(tempDir)).rejects.toThrow(/serviceName/);
    });

    it('skips the host-literal ambiguity entirely for a non-compose strategy in this env -- a category error, not a gap (queue-mqtt-shaped)', async () => {
      const dir = await writeComponent('queue-mqtt', {});
      await fs.writeJSON(path.join(dir, 'thonnas-infra.json'), {
        thonnasInfraVersion: 1,
        default: { endpoints: { internal: { primary: { host: '{componentHost}', port: 1883 } } } },
        staging: {
          strategies: { broker: { key: 'infra.compute.fleet.mqtt' } },
          endpoints: { internal: { primary: { host: 'staging-edge-abc123.elb.us-east-1.amazonaws.com', port: 1883 } } },
        },
      });

      const graph = await buildInfraGraph(tempDir, 'staging');

      expect(graph.nodes[0].serviceName).toBe('queue-mqtt');
    });

    it('still treats a component with no strategies block at all as compose-shaped by default (today\'s behavior, unchanged)', async () => {
      const dir = await writeComponent('mystery-multi', {});
      await writeInfraFile(dir, { endpoints: { internal: { default: { host: 'some-undeclared-alias', port: 1234 } } } });

      await expect(buildInfraGraph(tempDir, 'development')).rejects.toThrow(/serviceName/);
    });

    it('resolves serviceName through the {componentHost} token so two aliased installs of the same multi-service component don\'t collide', async () => {
      const dirA = path.join(tempDir, 'components', 'dbt-mongo-a');
      await fs.ensureDir(dirA);
      await fs.writeJSON(path.join(dirA, 'thonnas-package.json'), {
        name: '@thonnas/dbt-mongo',
        version: '1.0.0',
        thonnas: { package_type: 'component', key: 'dbt-mongo', alias: 'orders-db' },
      });
      await writeInfraFile(dirA, {
        endpoints: {
          internal: {
            primary: { host: '{componentHost}', port: 27017 },
            replica: { host: 'dbt-mongo-secondary', serviceName: '{componentHost}-secondary', port: 27017 },
          },
        },
      });
      const dirB = path.join(tempDir, 'components', 'dbt-mongo-b');
      await fs.ensureDir(dirB);
      await fs.writeJSON(path.join(dirB, 'thonnas-package.json'), {
        name: '@thonnas/dbt-mongo',
        version: '1.0.0',
        thonnas: { package_type: 'component', key: 'dbt-mongo', alias: 'cms-db' },
      });
      await writeInfraFile(dirB, {
        endpoints: {
          internal: {
            primary: { host: '{componentHost}', port: 27017 },
            replica: { host: 'dbt-mongo-secondary', serviceName: '{componentHost}-secondary', port: 27017 },
          },
        },
      });

      const graph = await buildInfraGraph(tempDir);

      const byInstanceKey = new Map(graph.nodes.map((n) => [n.instanceKey, n]));
      expect(byInstanceKey.get('dbt-mongo::orders-db')?.serviceName).toBe('orders-db');
      expect(byInstanceKey.get('dbt-mongo::cms-db')?.serviceName).toBe('cms-db');
    });
  });

  describe('config-import / secret-import edges', () => {
    const writeConfigImports = async (
      componentDir: string,
      imports: { name: string; provider: unknown; path?: string; required?: boolean }[],
    ) => {
      await fs.writeJSON(path.join(componentDir, 'thonnas-config.json'), { imports, exports: [] });
    };

    const writeSecretImports = async (
      componentDir: string,
      imports: { name: string; provider: unknown; path?: string }[],
    ) => {
      await fs.writeJSON(path.join(componentDir, 'thonnas-secrets.json'), { imports, exports: [] });
    };

    it('produces a config-import-key edge for a direct {key: ...} provider reference, with no requires_strategies counterpart', async () => {
      const consumerDir = await writeComponent('api-go', {});
      await writeConfigImports(consumerDir, [
        { name: 'QUEUE_MQTT_INTERNAL_HOST', provider: { key: 'queue-mqtt' }, path: 'brokerHost' },
      ]);
      await writeComponent('queue-mqtt', {});

      const graph = await buildInfraGraph(tempDir);

      expect(graph.edges).toEqual([
        {
          from: 'api-go',
          to: 'queue-mqtt',
          strategy: 'direct-reference',
          purpose: 'QUEUE_MQTT_INTERNAL_HOST',
          resolvedVia: 'unambiguous',
          source: 'config-import-key',
        },
      ]);
    });

    it('produces a secret-import-key edge for a direct {key: ...} provider reference in thonnas-secrets.json', async () => {
      const consumerDir = await writeComponent('api-medusa', {});
      await writeSecretImports(consumerDir, [
        { name: 'DBT_POSTGRES_PASSWORD', provider: { key: 'dbt-postgres' }, path: 'database.password' },
      ]);
      await writeComponent('dbt-postgres', {});

      const graph = await buildInfraGraph(tempDir);

      expect(graph.edges).toEqual([
        {
          from: 'api-medusa',
          to: 'dbt-postgres',
          strategy: 'direct-reference',
          purpose: 'DBT_POSTGRES_PASSWORD',
          resolvedVia: 'unambiguous',
          source: 'secret-import-key',
        },
      ]);
    });

    it('produces a config-import-strategy edge for a {strategy: ...} provider, resolved via the committed strategy mapping, same as requires_strategies', async () => {
      const consumerDir = await writeComponent('api-nest', {});
      await writeConfigImports(consumerDir, [
        { name: 'DOCUMENT_HOST', provider: { strategy: 'database.transactional.document' }, path: 'connection.host' },
      ]);
      await writeComponent('dbt-mongo', { implements_strategies: ['database.transactional.document'] });
      await writeComponent('dbt-mongo-atlas', { implements_strategies: ['database.transactional.document'] });
      await fs.ensureDir(path.join(tempDir, '.thonnas'));
      await fs.writeJSON(path.join(tempDir, '.thonnas', 'strategy-mapping.json'), {
        schemaVersion: '1',
        resolutions: [
          {
            strategy: 'database.transactional.document',
            consumer: 'api-nest',
            purpose: 'DOCUMENT_HOST',
            resolvedTo: 'dbt-mongo-atlas',
            candidates: ['dbt-mongo', 'dbt-mongo-atlas'],
            resolvedBy: 'user',
            reasoning: 'test',
            decidedAt: '2026-01-01T00:00:00Z',
          },
        ],
      });

      const graph = await buildInfraGraph(tempDir);

      expect(graph.edges).toEqual([
        {
          from: 'api-nest',
          to: 'dbt-mongo-atlas',
          strategy: 'database.transactional.document',
          purpose: 'DOCUMENT_HOST',
          resolvedVia: 'unambiguous',
          source: 'config-import-strategy',
        },
      ]);
    });

    it('dedupes two imports from the same provider into a single edge', async () => {
      const consumerDir = await writeComponent('api-go', {});
      await writeConfigImports(consumerDir, [
        { name: 'QUEUE_MQTT_INTERNAL_HOST', provider: { key: 'queue-mqtt' }, path: 'brokerHost' },
        { name: 'QUEUE_MQTT_INTERNAL_PORT', provider: { key: 'queue-mqtt' }, path: 'brokerPort' },
      ]);
      await writeComponent('queue-mqtt', {});

      const graph = await buildInfraGraph(tempDir);

      expect(graph.edges).toHaveLength(1);
      expect(graph.edges[0]).toMatchObject({ from: 'api-go', to: 'queue-mqtt', source: 'config-import-key' });
    });

    it('skips an optional (required: false) import -- it always resolves to a default whether or not the provider is live, so it is not a real startup-order dependency', async () => {
      const consumerDir = await writeComponent('api-nest', {});
      await writeConfigImports(consumerDir, [
        { name: 'TM_USER_WEB_EXTERNAL_URL', provider: { key: 'web-angular' }, path: 'passwordReset.webHost', required: false },
      ]);
      await writeComponent('web-angular', {});

      const graph = await buildInfraGraph(tempDir);

      expect(graph.edges).toHaveLength(0);
    });

    it('two components each optionally importing a static-default value from the other produces no edges at all, not a cycle', async () => {
      const apiNestDir = await writeComponent('api-nest', {});
      await writeConfigImports(apiNestDir, [
        { name: 'TM_USER_WEB_EXTERNAL_URL', provider: { key: 'web-angular' }, path: 'passwordReset.webHost', required: false },
      ]);
      const webAngularDir = await writeComponent('web-angular', {});
      await writeConfigImports(webAngularDir, [
        { name: 'TM_USER_API_HOST', provider: { key: 'api-nest' }, path: 'apiBaseUrl' },
      ]);

      const graph = await buildInfraGraph(tempDir);

      expect(graph.edges).toEqual([
        {
          from: 'web-angular',
          to: 'api-nest',
          strategy: 'direct-reference',
          purpose: 'TM_USER_API_HOST',
          resolvedVia: 'unambiguous',
          source: 'config-import-key',
        },
      ]);
    });

    it('skips built-in providers (config-thonnas, preferences, infra) -- never produces an edge for them', async () => {
      const consumerDir = await writeComponent('api-go', {});
      await writeConfigImports(consumerDir, [
        { name: 'SOME_PREFERENCE', provider: 'preferences' },
        { name: 'SOME_CONFIG_THONNAS_VAR', provider: 'config-thonnas' },
      ]);

      const graph = await buildInfraGraph(tempDir);

      expect(graph.edges).toHaveLength(0);
    });
  });

  describe('host port conflict resolution', () => {
    const writeAliasedComponent = async (key: string, alias: string, defaultHostPort: number) => {
      const dir = path.join(tempDir, 'components', `${key}-${alias}`);
      await fs.ensureDir(dir);
      await fs.writeJSON(path.join(dir, 'thonnas-package.json'), {
        name: `@thonnas/${key}`,
        version: '1.0.0',
        thonnas: { package_type: 'component', key, alias },
      });
      await writeInfraFile(dir, {
        endpoints: {
          internal: {
            primary: {
              host: '{componentHost}',
              port: 6379,
              publish: { defaultHostPort, hostPortRange: [6379, 6381] },
            },
          },
        },
      });
      return dir;
    };

    it('assigns the declared default host port when nothing else claims it', async () => {
      await writeAliasedComponent('cache-redis', 'primary', 6379);

      const graph = await buildInfraGraph(tempDir);

      expect(graph.nodes[0].endpoints[0].hostPort).toBe(6379);
      expect(graph.portConflicts).toHaveLength(0);
    });

    it('scans the declared range when the default is already claimed by another instance', async () => {
      await writeAliasedComponent('cache-redis', 'a', 6379);
      await writeAliasedComponent('cache-redis', 'b', 6379);

      const graph = await buildInfraGraph(tempDir);

      const ports = graph.nodes.map((n) => n.endpoints[0].hostPort).sort();
      expect(ports).toEqual([6379, 6380]);
      expect(graph.portConflicts).toHaveLength(0);
    });

    it('surfaces a real, unresolved conflict when the declared range is fully exhausted, rather than silently colliding', async () => {
      await writeAliasedComponent('cache-redis', 'a', 6379); // takes 6379
      await writeAliasedComponent('cache-redis', 'b', 6379); // takes 6380 (first free in range)
      await writeAliasedComponent('cache-redis', 'c', 6379); // takes 6381 (last free in range)
      await writeAliasedComponent('cache-redis', 'd', 6379); // range [6379,6381] fully exhausted

      const graph = await buildInfraGraph(tempDir);

      expect(graph.portConflicts).toHaveLength(1);
      expect(graph.portConflicts[0].instanceKey).toBe('cache-redis::d');
      expect(graph.portConflicts[0].hostPortRange).toEqual([6379, 6381]);
    });
  });

  it('produces output that validates against infra-graph.schema.json', async () => {
    await writeComponent('api-nest', {
      requires_strategies: [
        { purpose: 'SESSION_CACHE', strategy: 'infra.cache.keyvalue' },
        { purpose: 'RATE_LIMIT_CACHE', strategy: 'infra.cache.keyvalue' },
      ],
    });
    const redisDir = await writeComponent('cache-redis', { implements_strategies: ['infra.cache.keyvalue'] });
    await writeInfraFile(redisDir, {
      endpoints: {
        internal: { primary: { host: '{componentHost}', port: 6379, publish: { defaultHostPort: 6379, hostPortRange: [6379, 6381] } } },
      },
    });
    await writeComponent('unresolved-consumer', { requires_strategies: ['nothing.implements.this'] });

    const graph = await buildInfraGraph(tempDir);

    const ajv = addFormats(new Ajv({ allErrors: true }));
    const validate = ajv.compile(infraGraphSchema);
    const valid = validate(graph);

    expect(validate.errors).toBeNull();
    expect(valid).toBe(true);
  });

  describe('module-level requires_strategies / implements_strategies (FEAT-011)', () => {
    it('a module requiring a strategy resolves unambiguously, and the graph edge collapses to the module\'s parent component (never the module itself)', async () => {
      const apiDir = await writeComponent('api-nest', { module_path: 'src/modules' });
      await writeModule(apiDir, 'orders', { requires_strategies: ['database.transactional.document'] });
      await writeComponent('dbt-mongo', { implements_strategies: ['database.transactional.document'] });

      const graph = await buildInfraGraph(tempDir);

      expect(graph.edges).toEqual([
        {
          from: 'api-nest', // collapsed from the module's real consumer identity, api-nest::module:orders
          to: 'dbt-mongo',
          strategy: 'database.transactional.document',
          purpose: 'database.transactional.document',
          resolvedVia: 'unambiguous',
          source: 'requires-strategies',
        },
      ]);
      expect(graph.unresolved).toHaveLength(0);
      // Only real component instances become nodes -- the module never gets one of its own.
      expect(graph.nodes.map((n) => n.instanceKey).sort()).toEqual(['api-nest', 'dbt-mongo']);
    });

    it('a module implementing a strategy is a valid provider, and the graph edge collapses to point at the module\'s parent component', async () => {
      const workerDir = await writeComponent('worker-manager', { module_path: 'src/modules' });
      await writeModule(workerDir, 'embedded-cache', { implements_strategies: ['infra.cache.keyvalue'] });
      await writeComponent('api-nest', { requires_strategies: ['infra.cache.keyvalue'] });

      const graph = await buildInfraGraph(tempDir);

      expect(graph.edges).toEqual([
        {
          from: 'api-nest',
          to: 'worker-manager', // collapsed from the module's real provider identity, worker-manager::module:embedded-cache
          strategy: 'infra.cache.keyvalue',
          purpose: 'infra.cache.keyvalue',
          resolvedVia: 'unambiguous',
          source: 'requires-strategies',
        },
      ]);
    });

    it('an aliased component\'s module still collapses correctly to the aliased parent instance key', async () => {
      const apiDir = await writeComponent('api-nest', { module_path: 'src/modules', alias: 'orders-svc' }, 'api-nest-orders-svc');
      await writeModule(apiDir, 'billing', { requires_strategies: ['database.transactional.document'] });
      await writeComponent('dbt-mongo', { implements_strategies: ['database.transactional.document'] });

      const graph = await buildInfraGraph(tempDir);

      expect(graph.edges[0].from).toBe('api-nest::orders-svc');
      expect(graph.nodes.map((n) => n.instanceKey).sort()).toEqual(['api-nest::orders-svc', 'dbt-mongo']);
    });

    it('an ambiguous module-level need, once resolved via the committed strategy mapping, still collapses to the parent on the edge', async () => {
      const apiDir = await writeComponent('api-nest', { module_path: 'src/modules' });
      await writeModule(apiDir, 'orders', {
        requires_strategies: [{ purpose: 'ORDERS_DB', strategy: 'database.transactional.document' }],
      });
      await writeComponent('dbt-mongo', { implements_strategies: ['database.transactional.document'] });
      await writeComponent('dbt-mongo-atlas', { implements_strategies: ['database.transactional.document'] });
      await fs.ensureDir(path.join(tempDir, '.thonnas'));
      await fs.writeJSON(path.join(tempDir, '.thonnas', 'strategy-mapping.json'), {
        schemaVersion: '1',
        resolutions: [
          {
            strategy: 'database.transactional.document',
            consumer: 'api-nest::module:orders',
            purpose: 'ORDERS_DB',
            resolvedTo: 'dbt-mongo-atlas',
            candidates: ['dbt-mongo', 'dbt-mongo-atlas'],
            resolvedBy: 'user',
            reasoning: 'test',
            decidedAt: '2026-01-01T00:00:00Z',
          },
        ],
      });

      const graph = await buildInfraGraph(tempDir);

      expect(graph.edges).toEqual([
        {
          from: 'api-nest',
          to: 'dbt-mongo-atlas',
          strategy: 'database.transactional.document',
          purpose: 'ORDERS_DB',
          resolvedVia: 'mapping',
          source: 'requires-strategies',
        },
      ]);
      expect(graph.unresolved).toHaveLength(0);
    });

    it('a module declaring neither requires_strategies nor implements_strategies produces no edges, no nodes, and no unresolved entries for it', async () => {
      const apiDir = await writeComponent('api-nest', { module_path: 'src/modules' });
      await writeModule(apiDir, 'plain-crud', {}); // no strategy fields at all

      const graph = await buildInfraGraph(tempDir);

      expect(graph.edges).toEqual([]);
      expect(graph.unresolved).toEqual([]);
      expect(graph.nodes.map((n) => n.instanceKey)).toEqual(['api-nest']);
    });

    it('output with module-collapsed edges still validates against infra-graph.schema.json', async () => {
      const apiDir = await writeComponent('api-nest', { module_path: 'src/modules' });
      await writeModule(apiDir, 'orders', { requires_strategies: ['database.transactional.document'] });
      await writeComponent('dbt-mongo', { implements_strategies: ['database.transactional.document'] });

      const graph = await buildInfraGraph(tempDir);

      const ajv = addFormats(new Ajv({ allErrors: true }));
      const validate = ajv.compile(infraGraphSchema);
      const valid = validate(graph);

      expect(validate.errors).toBeNull();
      expect(valid).toBe(true);
    });
  });

  describe('lib-level requires_strategies / implements_strategies (FEAT-011)', () => {
    it('a lib implementing a strategy resolves a component\'s need unambiguously, keyed by "lib:<key>" (real-world shape: arch-thonnas)', async () => {
      await writeComponent('api-nest', { requires_strategies: ['architecture.contracts.portable'] });
      await writeLib('arch-thonnas', { implements_strategies: ['architecture.contracts.portable'] });

      const graph = await buildInfraGraph(tempDir);

      expect(graph.edges).toEqual([
        {
          from: 'api-nest',
          to: 'lib:arch-thonnas',
          strategy: 'architecture.contracts.portable',
          purpose: 'architecture.contracts.portable',
          resolvedVia: 'unambiguous',
          source: 'requires-strategies',
        },
      ]);
      expect(graph.unresolved).toHaveLength(0);
      // A lib never gets its own infra-graph node -- it's vendored code, not a running service.
      expect(graph.nodes.map((n) => n.instanceKey)).toEqual(['api-nest']);
    });

    it('a lib-resolved provider produces no depends_on-style graph node, but the edge is still recorded for audit', async () => {
      await writeComponent('web-angular', { requires_strategies: ['observe.logging.structured'] });
      await writeLib('arch-thonnas', { implements_strategies: ['observe.logging.structured'] });

      const graph = await buildInfraGraph(tempDir);

      expect(graph.edges).toHaveLength(1);
      expect(graph.edges[0].to).toBe('lib:arch-thonnas');
      expect(graph.nodes).toHaveLength(1);
      expect(graph.nodes[0].instanceKey).toBe('web-angular');
    });

    it('a component requiring a strategy no installed component or lib implements is still a gap', async () => {
      await writeComponent('api-nest', { requires_strategies: ['comms.events.pub-sub'] });
      await writeLib('arch-thonnas', { implements_strategies: ['architecture.contracts.portable'] });

      const graph = await buildInfraGraph(tempDir);

      expect(graph.edges).toEqual([]);
      expect(graph.unresolved).toEqual([
        { need: { consumer: 'api-nest', strategy: 'comms.events.pub-sub', purpose: 'comms.events.pub-sub' }, reason: 'gap' },
      ]);
    });

    it('a strategy implemented by both a lib and a component is ambiguous until resolved via the committed mapping', async () => {
      await writeComponent('api-nest', {
        requires_strategies: [{ purpose: 'METRICS', strategy: 'observe.metrics.portable' }],
      });
      await writeComponent('metrics-otel-signoz', { implements_strategies: ['observe.metrics.portable'] });
      await writeLib('arch-thonnas', { implements_strategies: ['observe.metrics.portable'] });

      const unresolvedGraph = await buildInfraGraph(tempDir);
      expect(unresolvedGraph.edges).toEqual([]);
      expect(unresolvedGraph.unresolved[0].reason).toBe('ambiguous-not-resolved');
      expect(unresolvedGraph.unresolved[0].candidates?.sort()).toEqual(['lib:arch-thonnas', 'metrics-otel-signoz']);

      await fs.ensureDir(path.join(tempDir, '.thonnas'));
      await fs.writeJSON(path.join(tempDir, '.thonnas', 'strategy-mapping.json'), {
        schemaVersion: '1',
        resolutions: [
          {
            strategy: 'observe.metrics.portable',
            consumer: 'api-nest',
            purpose: 'METRICS',
            resolvedTo: 'metrics-otel-signoz',
            candidates: ['metrics-otel-signoz', 'lib:arch-thonnas'],
            resolvedBy: 'user',
            reasoning: 'test: prefer the real backend over the portable noop',
            decidedAt: '2026-01-01T00:00:00Z',
          },
        ],
      });

      const resolvedGraph = await buildInfraGraph(tempDir);
      expect(resolvedGraph.edges).toEqual([
        {
          from: 'api-nest',
          to: 'metrics-otel-signoz',
          strategy: 'observe.metrics.portable',
          purpose: 'METRICS',
          resolvedVia: 'mapping',
          source: 'requires-strategies',
        },
      ]);
    });

    it('a lib declaring neither requires_strategies nor implements_strategies (e.g. a plain sdk-thonnas today) produces no edges, no nodes, and no unresolved entries for it', async () => {
      await writeComponent('api-nest', {});
      await writeLib('sdk-thonnas', {}); // no strategy fields at all

      const graph = await buildInfraGraph(tempDir);

      expect(graph.edges).toEqual([]);
      expect(graph.unresolved).toEqual([]);
      expect(graph.nodes.map((n) => n.instanceKey)).toEqual(['api-nest']);
    });

    it('output with a lib-resolved edge still validates against infra-graph.schema.json', async () => {
      await writeComponent('api-nest', { requires_strategies: ['architecture.contracts.portable'] });
      await writeLib('arch-thonnas', { implements_strategies: ['architecture.contracts.portable'] });

      const graph = await buildInfraGraph(tempDir);

      const ajv = addFormats(new Ajv({ allErrors: true }));
      const validate = ajv.compile(infraGraphSchema);
      const valid = validate(graph);

      expect(validate.errors).toBeNull();
      expect(valid).toBe(true);
    });
  });
});

describe('writeInfraGraph / defaultInfraGraphPath', () => {
  let tempDir: string;

  beforeEach(async () => {
    tempDir = path.join(os.tmpdir(), `thonnas-infra-graph-write-test-${Date.now()}`);
    await fs.ensureDir(tempDir);
  });

  afterEach(async () => {
    if (await fs.pathExists(tempDir)) {
      await fs.remove(tempDir);
    }
  });

  it('writes to an env-scoped project/generated/infra-graph.{env}.json by default', async () => {
    const graph = await buildInfraGraph(tempDir, 'staging');
    const written = await writeInfraGraph(tempDir, graph);

    expect(written).toBe(defaultInfraGraphPath(tempDir, 'staging'));
    expect(path.basename(written)).toBe('infra-graph.staging.json');
    expect(await fs.pathExists(written)).toBe(true);
    const onDisk = await fs.readJSON(written);
    expect(onDisk.schemaVersion).toBe('1');
  });

  it('does not overwrite one env\'s graph with another\'s', async () => {
    const devGraph = await buildInfraGraph(tempDir, 'development');
    const stagingGraph = await buildInfraGraph(tempDir, 'staging');
    const devPath = await writeInfraGraph(tempDir, devGraph);
    const stagingPath = await writeInfraGraph(tempDir, stagingGraph);

    expect(devPath).not.toBe(stagingPath);
    expect(await fs.pathExists(devPath)).toBe(true);
    expect(await fs.pathExists(stagingPath)).toBe(true);
  });

  it('honors an explicit output path override', async () => {
    const graph = await buildInfraGraph(tempDir);
    const customPath = path.join(tempDir, 'custom-graph.json');
    const written = await writeInfraGraph(tempDir, graph, customPath);

    expect(written).toBe(customPath);
    expect(await fs.pathExists(customPath)).toBe(true);
  });
});

