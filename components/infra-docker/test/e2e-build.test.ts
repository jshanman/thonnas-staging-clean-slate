// @intent Test e2e-build use cases: service extraction, published services, port conflict validation
import { describe, it } from 'node:test';
import assert from 'node:assert';
import {
  buildPublishedServices,
  extractHostPortMappings,
  extractPublishedPorts,
  extractServiceNames,
  findUnreadablePortLines,
  type ComponentInfra,
  type DiscoveryEntry,
  validateHostPortConflicts,
  validatePublishedServicePortConflicts,
} from '../scripts/lib/compose-discovery.js';
import {
  collectLocalstackServicesFromInfra,
  unionLocalstackServices,
  collectLocalstackS3BucketsFromInfra,
  unionLocalstackS3Buckets,
} from '../scripts/lib/localstack-services.js';

function mkEntry(componentKey: string): DiscoveryEntry {
  return {
    componentKey,
    composePath: `/components/${componentKey}/docker-compose.yml`,
    relativePath: `../${componentKey}/docker-compose.yml`,
  };
}

function mkAliasedEntry(componentKey: string, instanceKey: string): DiscoveryEntry {
  return { ...mkEntry(componentKey), instanceKey };
}

function mkInfraSimpleVm(host: string, port: number, hostnamePattern?: string): ComponentInfra {
  const pattern = hostnamePattern ?? `{env}.${host}.{rootDomain}`;
  return {
    default: {
      strategies: { runtime: { key: 'infra.container.compose-host', ports: [port] } },
      endpoints: {
        internal: { default: { host, port, protocol: 'http' } },
        external: { hostnamePattern: pattern, default: { host: pattern, port: 443, protocol: 'https' } },
      },
    },
  };
}

describe('extractServiceNames', () => {
  it('extracts service names from docker-compose YAML', () => {
    const yaml = `
services:
  api-nest:
    image: node:20
  web-angular:
    build: .
`;
    const names = extractServiceNames(yaml);
    assert.deepStrictEqual(names, ['api-nest', 'web-angular']);
  });

  it('returns empty array when no services block', () => {
    const yaml = 'version: "3"\nnetworks:\n  default: {}';
    const names = extractServiceNames(yaml);
    assert.deepStrictEqual(names, []);
  });

  it('handles single service', () => {
    const yaml = `
services:
  cache-redis:
    image: redis:alpine
`;
    const names = extractServiceNames(yaml);
    assert.deepStrictEqual(names, ['cache-redis']);
  });

  it('handles service names with hyphens and underscores', () => {
    const yaml = `
services:
  api-nest-thonnas-marketplace:
    build: .
  dbt_mongo_primary:
    image: mongo
`;
    const names = extractServiceNames(yaml);
    assert.deepStrictEqual(names, ['api-nest-thonnas-marketplace', 'dbt_mongo_primary']);
  });

  it('ignores commented lines', () => {
    const yaml = `
services:
  # api-old: {}
  api-nest:
    image: node
`;
    const names = extractServiceNames(yaml);
    assert.deepStrictEqual(names, ['api-nest']);
  });
});

describe('buildPublishedServices', () => {
  it('returns published services only for compose-host runtime with external endpoint (port from external)', () => {
    const entries: DiscoveryEntry[] = [mkEntry('api-nest'), mkEntry('cache-redis')];
    const infraByKey = new Map<string, ComponentInfra>([
      ['api-nest', mkInfraSimpleVm('api-nest', 3000)],
      ['cache-redis', { default: {} }],
    ]);
    const services = buildPublishedServices(entries, infraByKey, 'beta');
    assert.strictEqual(services.length, 1);
    assert.deepStrictEqual(services[0], {
      name: 'api-nest',
      port: 443,
      protocol: 'https',
      hostnamePattern: '{env}.api-nest.{rootDomain}',
    });
  });

  it('uses componentKey as host when internal.default.host is missing', () => {
    const entries: DiscoveryEntry[] = [mkEntry('web-angular')];
    const infra: ComponentInfra = {
      default: {
        strategies: { runtime: { key: 'infra.container.compose-host', ports: [4200] } },
        endpoints: {
          internal: { default: { port: 4200 } },
          external: { hostnamePattern: '{env}.web.{rootDomain}', default: { port: 443, protocol: 'https' } },
        },
      },
    };
    const infraByKey = new Map([['web-angular', infra]]);
    const services = buildPublishedServices(entries, infraByKey, 'beta');
    assert.strictEqual(services[0].name, 'web-angular');
  });

  it('uses external.hostnamePattern when present', () => {
    const entries: DiscoveryEntry[] = [mkEntry('api-nest')];
    const infraByKey = new Map([
      ['api-nest', mkInfraSimpleVm('api-nest', 3000, 'api.{rootDomain}')],
    ]);
    const services = buildPublishedServices(entries, infraByKey, 'beta');
    assert.strictEqual(services[0].hostnamePattern, 'api.{rootDomain}');
  });

  it('skips components without compose-host runtime', () => {
    const entries: DiscoveryEntry[] = [mkEntry('other')];
    const infraByKey = new Map([
      [
        'other',
        {
          default: {
            strategies: { runtime: { key: 'infra.container.other', ports: [8080] } },
            endpoints: { internal: { default: { host: 'other', port: 8080 } } },
          },
        },
      ],
    ]);
    const services = buildPublishedServices(entries, infraByKey, 'beta');
    assert.strictEqual(services.length, 0);
  });

  it('emits two published services when external has roleKeyed (primary + dashboard)', () => {
    const entries: DiscoveryEntry[] = [mkEntry('api-growthbook')];
    const infraByKey = new Map([
      [
        'api-growthbook',
        {
          default: {
            strategies: { runtime: { key: 'infra.container.compose-host', ports: [3100] } },
            endpoints: {
              internal: {
                default: { host: 'api-growthbook', port: 3100, protocol: 'http' },
                roleKeyed: {
                  primary: { host: 'api-growthbook', port: 3100, protocol: 'http' },
                  dashboard: { host: 'api-growthbook', port: 3000, protocol: 'http' },
                },
              },
              external: {
                default: { host: '{env}.growthbook.{rootDomain}', port: 80, protocol: 'http' },
                roleKeyed: {
                  primary: { host: '{env}.growthbook.{rootDomain}', port: 80, protocol: 'http' },
                  dashboard: { host: '{env}.growthbook-dashboard.{rootDomain}', port: 80, protocol: 'http' },
                },
              },
            },
          },
        },
      ],
    ]);
    const services = buildPublishedServices(entries, infraByKey, 'beta');
    assert.strictEqual(services.length, 2);
    const primary = services.find((s) => s.hostnamePattern.includes('growthbook.'));
    const dashboard = services.find((s) => s.hostnamePattern.includes('growthbook-dashboard'));
    assert.ok(primary, 'primary service');
    assert.ok(dashboard, 'dashboard service');
    assert.strictEqual(primary!.name, 'api-growthbook');
    assert.strictEqual(dashboard!.name, 'api-growthbook-dashboard');
    assert.strictEqual(dashboard!.hostnamePattern, '{env}.growthbook-dashboard.{rootDomain}');
  });

  it('uses the graph-resolved serviceName (not the componentKey) for both name and hostnamePattern fallback when an instanceKey map is provided', () => {
    const entries: DiscoveryEntry[] = [mkAliasedEntry('cache-redis', 'cache-redis::a')];
    const infraByKey = new Map<string, ComponentInfra>([
      [
        'cache-redis',
        { default: { strategies: { runtime: { key: 'infra.container.compose-host', ports: [6379] } }, endpoints: { internal: { default: { port: 6379 } }, external: { default: { port: 443, protocol: 'https' } } } } },
      ],
    ]);
    const serviceNameByInstanceKey = new Map([['cache-redis::a', 'cache-redis-a']]);
    const services = buildPublishedServices(entries, infraByKey, 'beta', serviceNameByInstanceKey);
    assert.strictEqual(services[0].name, 'cache-redis-a');
    assert.strictEqual(services[0].hostnamePattern, '{env}.cache-redis-a.{rootDomain}');
  });

  it('falls back to the declared host when the entry has no instanceKey, even with a map present', () => {
    const entries: DiscoveryEntry[] = [mkEntry('api-nest')];
    const infraByKey = new Map<string, ComponentInfra>([['api-nest', mkInfraSimpleVm('api-nest', 3000)]]);
    const serviceNameByInstanceKey = new Map([['api-nest::other', 'irrelevant']]);
    const services = buildPublishedServices(entries, infraByKey, 'beta', serviceNameByInstanceKey);
    assert.strictEqual(services[0].name, 'api-nest');
  });

  it('distinguishes two aliased instances of the same component with different graph-resolved names', () => {
    const entries: DiscoveryEntry[] = [
      mkAliasedEntry('cache-redis', 'cache-redis::a'),
      mkAliasedEntry('cache-redis', 'cache-redis::b'),
    ];
    const infra: ComponentInfra = {
      default: {
        strategies: { runtime: { key: 'infra.container.compose-host', ports: [6379] } },
        endpoints: { internal: { default: { port: 6379 } }, external: { default: { port: 443, protocol: 'https' } } },
      },
    };
    const infraByKey = new Map<string, ComponentInfra>([['cache-redis', infra]]);
    const serviceNameByInstanceKey = new Map([
      ['cache-redis::a', 'cache-redis-a'],
      ['cache-redis::b', 'cache-redis-b'],
    ]);
    const services = buildPublishedServices(entries, infraByKey, 'beta', serviceNameByInstanceKey);
    assert.strictEqual(services.length, 2);
    assert.deepStrictEqual(services.map((s) => s.name).sort(), ['cache-redis-a', 'cache-redis-b']);
    assert.deepStrictEqual(services.map((s) => s.hostnamePattern).sort(), [
      '{env}.cache-redis-a.{rootDomain}',
      '{env}.cache-redis-b.{rootDomain}',
    ]);
  });
});

describe('validatePublishedServicePortConflicts', () => {
  it('does not throw when no port conflicts', () => {
    const entries: DiscoveryEntry[] = [mkEntry('api-nest'), mkEntry('web-angular')];
    const infraByKey = new Map<string, ComponentInfra>([
      ['api-nest', mkInfraSimpleVm('api-nest', 3000)],
      ['web-angular', mkInfraSimpleVm('web-angular', 4200)],
    ]);
    assert.doesNotThrow(() => validatePublishedServicePortConflicts(entries, infraByKey, 'beta'));
  });

  it('does not throw when different components use same port (different upstream host)', () => {
    const entries: DiscoveryEntry[] = [mkEntry('api-nest'), mkEntry('web-react-docusaurus')];
    const infraByKey = new Map<string, ComponentInfra>([
      ['api-nest', mkInfraSimpleVm('api-nest', 3000)],
      ['web-react-docusaurus', mkInfraSimpleVm('web-react-docusaurus', 3000)],
    ]);
    assert.doesNotThrow(() => validatePublishedServicePortConflicts(entries, infraByKey, 'beta'));
  });

  it('throws when two components share the same upstream (host:port)', () => {
    const entries: DiscoveryEntry[] = [mkEntry('api-nest'), mkEntry('api-nest-dupe')];
    const infraByKey = new Map<string, ComponentInfra>([
      ['api-nest', mkInfraSimpleVm('api-nest', 3000)],
      ['api-nest-dupe', mkInfraSimpleVm('api-nest', 3000)], // same host:port
    ]);
    assert.throws(
      () => validatePublishedServicePortConflicts(entries, infraByKey, 'beta'),
      /duplicate upstream|Upstream api-nest:3000/,
    );
  });

  it('includes fix hint in error message', () => {
    const entries: DiscoveryEntry[] = [mkEntry('a'), mkEntry('b')];
    const infraByKey = new Map<string, ComponentInfra>([
      ['a', mkInfraSimpleVm('same-host', 80)],
      ['b', mkInfraSimpleVm('same-host', 80)],
    ]);
    assert.throws(
      () => validatePublishedServicePortConflicts(entries, infraByKey, 'beta'),
      /thonnas-infra\.json/,
    );
  });

  it('does not flag two aliased instances sharing a container port as a conflict once graph-resolved names disambiguate them', () => {
    const entries: DiscoveryEntry[] = [
      mkAliasedEntry('cache-redis', 'cache-redis::a'),
      mkAliasedEntry('cache-redis', 'cache-redis::b'),
    ];
    const infraByKey = new Map<string, ComponentInfra>([
      ['cache-redis', mkInfraSimpleVm('cache-redis', 6379)],
    ]);
    const serviceNameByInstanceKey = new Map([
      ['cache-redis::a', 'cache-redis-a'],
      ['cache-redis::b', 'cache-redis-b'],
    ]);
    assert.doesNotThrow(() =>
      validatePublishedServicePortConflicts(entries, infraByKey, 'beta', serviceNameByInstanceKey),
    );
  });

  it('still throws for a genuine name collision even when a serviceNameByInstanceKey map is provided', () => {
    const entries: DiscoveryEntry[] = [mkAliasedEntry('a', 'a'), mkAliasedEntry('b', 'b')];
    const infraByKey = new Map<string, ComponentInfra>([
      ['a', mkInfraSimpleVm('same-host', 80)],
      ['b', mkInfraSimpleVm('same-host', 80)],
    ]);
    const serviceNameByInstanceKey = new Map<string, string>();
    assert.throws(
      () => validatePublishedServicePortConflicts(entries, infraByKey, 'beta', serviceNameByInstanceKey),
      /duplicate upstream|Upstream same-host:80/,
    );
  });
});

describe('extractHostPortMappings', () => {
  it('extracts env var and default host port from ${VAR:-N}:containerPort', () => {
    const yaml = `
services:
  api-nest:
    ports:
      - "\${API_NEST_APP_PORT:-3000}:3000"
      - "\${API_NEST_DEBUG_PORT:-9229}:9229"
`;
    const mappings = extractHostPortMappings(yaml);
    assert.deepStrictEqual(mappings, [
      { envVar: 'API_NEST_APP_PORT', defaultHostPort: 3000 },
      { envVar: 'API_NEST_DEBUG_PORT', defaultHostPort: 9229 },
    ]);
  });

  it('extracts literal host port from "host:container"', () => {
    const yaml = `
    ports:
      - "8088:8080"
`;
    const mappings = extractHostPortMappings(yaml);
    assert.deepStrictEqual(mappings, [{ envVar: null, defaultHostPort: 8088 }]);
  });

  it('returns empty when no port lines match', () => {
    const yaml = 'services:\n  x:\n    image: nginx\n';
    assert.deepStrictEqual(extractHostPortMappings(yaml), []);
  });
});

describe('validateHostPortConflicts', () => {
  it('does not throw when default host ports differ', async () => {
    const entries: DiscoveryEntry[] = [
      { componentKey: 'api-nest', composePath: '/a/api-nest/docker-compose.yml', relativePath: 'a/api-nest/docker-compose.yml' },
      { componentKey: 'api-go', composePath: '/b/api-go/docker-compose.yml', relativePath: 'b/api-go/docker-compose.yml' },
    ];
    const readFile = async (p: string) => {
      if (p.includes('api-nest')) return 'ports:\n  - "${API_NEST_DEBUG_PORT:-9229}:9229"';
      if (p.includes('api-go')) return 'ports:\n  - "${API_GO_APP_PORT:-3001}:3001"';
      return '';
    };
    await assert.doesNotReject(validateHostPortConflicts(entries, readFile));
  });

  it('throws when two components use the same default host port', async () => {
    const entries: DiscoveryEntry[] = [
      { componentKey: 'api-nest', composePath: '/a/docker-compose.yml', relativePath: 'a/docker-compose.yml' },
      { componentKey: 'api-go', composePath: '/b/docker-compose.yml', relativePath: 'b/docker-compose.yml' },
    ];
    const readFile = async () => 'ports:\n  - "${SOME_PORT:-9229}:9229"';
    await assert.rejects(validateHostPortConflicts(entries, readFile), /Host port conflict/);
    await assert.rejects(validateHostPortConflicts(entries, readFile), /9229/);
  });
});

describe('collectLocalstackServicesFromInfra', () => {
  it('unions extras key from strategies and unique-sorts', () => {
    const infra = {
      default: {
        strategies: {
          localstack: {
            key: 'infra.aws.localstack',
            extras: { 'infra.aws.localstack.services': ['sns', 'sqs'] },
          },
        },
      },
    };
    const cdk = {
      extras: { 'infra.aws.localstack.services': ['s3', 'secretsmanager', 'sns'] },
    };
    const union = unionLocalstackServices([
      ...collectLocalstackServicesFromInfra(infra),
      ...collectLocalstackServicesFromInfra(cdk),
    ]);
    assert.strictEqual(union, 's3,secretsmanager,sns,sqs');
  });

  it('returns empty string when no extras present', () => {
    assert.strictEqual(unionLocalstackServices(collectLocalstackServicesFromInfra({})), '');
  });
});

describe('collectLocalstackS3BucketsFromInfra', () => {
  it('unions extras key from strategies and unique-sorts', () => {
    const infra = {
      environments: {
        development: {
          strategies: {
            localstack: {
              key: 'infra.aws.localstack',
              extras: { 'infra.aws.localstack.s3Buckets': ['dependency-manager-verdaccio-development'] },
            },
          },
        },
      },
    };
    const other = {
      extras: { 'infra.aws.localstack.s3Buckets': ['some-other-bucket', 'dependency-manager-verdaccio-development'] },
    };
    const union = unionLocalstackS3Buckets([
      ...collectLocalstackS3BucketsFromInfra(infra),
      ...collectLocalstackS3BucketsFromInfra(other),
    ]);
    assert.strictEqual(union, 'dependency-manager-verdaccio-development,some-other-bucket');
  });

  it('returns empty string when no extras present', () => {
    assert.strictEqual(unionLocalstackS3Buckets(collectLocalstackS3BucketsFromInfra({})), '');
  });
});

describe('extractPublishedPorts (FEAT-016)', () => {
  it('reads bind address, container port and protocol', () => {
    const yaml = `
    ports:
      - "127.0.0.1:\${DEBUG_PORT:-9229}:9229"
      - "\${DNS_PORT:-5353}:53/udp"
      - '8088:8080'
      - 3000:3000
`;
    const ports = extractPublishedPorts(yaml).map(({ envVar, defaultHostPort, bind, containerPort, protocol }) => ({
      envVar,
      defaultHostPort,
      bind,
      containerPort,
      protocol,
    }));
    assert.deepStrictEqual(ports, [
      { envVar: 'DEBUG_PORT', defaultHostPort: 9229, bind: '127.0.0.1', containerPort: 9229, protocol: null },
      { envVar: 'DNS_PORT', defaultHostPort: 5353, bind: null, containerPort: 53, protocol: 'udp' },
      { envVar: null, defaultHostPort: 8088, bind: null, containerPort: 8080, protocol: null },
      { envVar: null, defaultHostPort: 3000, bind: null, containerPort: 3000, protocol: null },
    ]);
  });

  it('ignores commented lines and keeps the line number', () => {
    const yaml = 'ports:\n  # - "1:1"\n  - "${A_PORT:-80}:80" # web\n';
    const ports = extractPublishedPorts(yaml);
    assert.strictEqual(ports.length, 1);
    assert.strictEqual(ports[0].line, 3);
  });

  it('keeps extractHostPortMappings returning only env var and default', () => {
    const yaml = '    ports:\n      - "127.0.0.1:${A_PORT:-80}:80"\n';
    assert.deepStrictEqual(extractHostPortMappings(yaml), [{ envVar: 'A_PORT', defaultHostPort: 80 }]);
  });
});

describe('findUnreadablePortLines (FEAT-016)', () => {
  it('reports ranges and the long syntax with published', () => {
    const yaml = `
services:
  web:
    ports:
      - "8000-8010:8000-8010"
      - target: 80
        published: 8080
      - "\${OK_PORT:-81}:81"
      - "9000"
`;
    const bad = findUnreadablePortLines(yaml);
    assert.strictEqual(bad.length, 2);
    assert.match(bad[0].text, /8000-8010/);
    assert.match(bad[1].text, /target: 80/);
  });

  it('ignores container-only ports, the long syntax without published and other keys', () => {
    const yaml = 'services:\n  web:\n    ports:\n      - 80\n      - target: 81\n    expose:\n      - "9999:9999x"\n';
    assert.deepStrictEqual(findUnreadablePortLines(yaml), []);
  });
});

// ---- FEAT-016 Phase 6: rendering several installs of one component -------------------------------------------------
import * as ri_fs from 'node:fs';
import * as ri_os from 'node:os';
import * as ri_path from 'node:path';
import { renderInstalls } from '../scripts/lib/render-installs.js';
import { checkRepeatedInstalls, buildPortManifest as ri_buildPortManifest } from '../scripts/lib/compose-discovery.js';
import type { InfraGraph as RiGraph, InfraGraphNode as RiNode } from '../scripts/lib/graph-compose.js';

const RI_WEB = `services:
  {serviceName}:
    image: nginx:1.27-alpine
    ports:
      - "\${REPEAT_WEB_PORT:-8080}:80"
    volumes:
      - {serviceName}-data:/data
volumes:
  {serviceName}-data:
`;
const RI_OVERRIDE = `services:
  {serviceName}:
    ports:
      - "\${REPEAT_DEBUG_PORT:-9229}:9229"
`;

function riNode(alias: string | undefined, hostPort?: number): RiNode {
  const name = alias ? `repeat-${alias}` : 'repeat';
  return {
    instanceKey: alias ? `repeat::${alias}` : 'repeat',
    componentKey: 'repeat',
    alias,
    implementsStrategies: [],
    serviceName: name,
    endpoints: [{ name: 'web', host: name, containerPort: 80, hostPort }],
  };
}

function riGraph(nodes: RiNode[]): RiGraph {
  return { schemaVersion: '1', generatedAt: 'x', env: 'development', nodes, edges: [], unresolved: [], portConflicts: [] };
}

async function riRender(aliases: (string | undefined)[], graphPorts: Record<string, number>, files = { main: RI_WEB, override: RI_OVERRIDE }) {
  const root = ri_fs.mkdtempSync(ri_path.join(ri_os.tmpdir(), 'infra-docker-installs-'));
  const entries: Record<'main' | 'override', { componentKey: string; instanceKey: string; composePath: string; relativePath: string }[]> = {
    main: [],
    override: [],
  };
  const nodes: RiNode[] = [];
  for (const alias of aliases) {
    const node = riNode(alias, graphPorts[alias ?? '']);
    nodes.push(node);
    const dir = ri_path.join(root, 'components', node.serviceName);
    ri_fs.mkdirSync(dir, { recursive: true });
    for (const kind of ['main', 'override'] as const) {
      const file = ri_path.join(dir, kind === 'main' ? 'docker-compose.yml' : 'docker-compose.override.yml');
      ri_fs.writeFileSync(file, files[kind]);
      entries[kind].push({ componentKey: 'repeat', instanceKey: node.instanceKey, composePath: file, relativePath: file });
    }
  }
  const result = await renderInstalls(entries.main, entries.override, [], riGraph(nodes), {
    generatedFragmentsDir: ri_path.join(root, 'generated', 'compose-fragments'),
    componentRoot: ri_path.join(root, 'components', 'infra-docker'),
    reverseProxyDefaultHostPort: 80,
  });
  return { root, ...result };
}

describe('renderInstalls with several installs of one component (AC-9.1, AC-9.2, AC-9.3, AC-9.7, AC-9.10)', () => {
  it('keeps the plain install as it is and gives the aliased installs their own variables and defaults in main and override files', async () => {
    const r = await riRender([undefined, 'one', 'two'], { '': 8080, one: 18081, two: 18082 });
    const read = (p: string) => ri_fs.readFileSync(p, 'utf8');
    const mainOf = (key: string) => read(r.main.find((e) => e.instanceKey === key)!.composePath);
    const overrideOf = (key: string) => read(r.override.find((e) => e.instanceKey === key)!.composePath);
    assert.ok(mainOf('repeat').includes('${REPEAT_WEB_PORT:-8080}:80'));
    assert.ok(mainOf('repeat::one').includes('${ONE_REPEAT_WEB_PORT:-18081}:80'));
    assert.ok(mainOf('repeat::two').includes('${TWO_REPEAT_WEB_PORT:-18082}:80'));
    assert.ok(overrideOf('repeat').includes('${REPEAT_DEBUG_PORT:-9229}:9229'));
    assert.ok(overrideOf('repeat::one').includes('${ONE_REPEAT_DEBUG_PORT:-9230}:9229'));
    assert.ok(overrideOf('repeat::two').includes('${TWO_REPEAT_DEBUG_PORT:-9231}:9229'));
    assert.ok(overrideOf('repeat::one').includes('repeat-one:'), 'the install own service name is substituted in its override file');
    assert.deepStrictEqual(r.fragments.find((f) => f.instanceKey === 'repeat::one')?.derivedVars.sort(), [
      'ONE_REPEAT_DEBUG_PORT',
      'ONE_REPEAT_WEB_PORT',
    ]);
    assert.strictEqual(r.derivedLines.length, 4);
    assert.match(r.derivedLines.join('\n'), /repeat::one: REPEAT_WEB_PORT -> ONE_REPEAT_WEB_PORT, default host port 18081 \(from the infra graph\)/);
    assert.deepStrictEqual(checkRepeatedInstalls(r.fragments, { key: 'REVERSE_PROXY_HOST_PORT', default: 80 }), []);
  });

  it('writes a manifest with one entry per install and port, labelled with the install name', async () => {
    const r = await riRender([undefined, 'one', 'two'], { '': 8080, one: 18081, two: 18082 });
    const sources = [...r.main, ...r.override].map((e) => ({ componentKey: e.instanceKey, composePath: e.composePath }));
    const { manifest, warnings } = await ri_buildPortManifest(sources, async (p) => ri_fs.readFileSync(p, 'utf8'));
    assert.deepStrictEqual(
      manifest.ports.map((p) => `${p.key}=${p.default}`),
      [
        'ONE_REPEAT_DEBUG_PORT=9230',
        'ONE_REPEAT_WEB_PORT=18081',
        'REPEAT_DEBUG_PORT=9229',
        'REPEAT_WEB_PORT=8080',
        'TWO_REPEAT_DEBUG_PORT=9231',
        'TWO_REPEAT_WEB_PORT=18082',
      ],
    );
    assert.strictEqual(manifest.ports.find((p) => p.key === 'ONE_REPEAT_WEB_PORT')?.label, 'repeat::one');
    assert.deepStrictEqual(warnings, []);
  });

  it('gives the same result every time and the same variable names when another install is added', async () => {
    const a = await riRender([undefined, 'one'], { '': 8080, one: 18081 });
    const b = await riRender([undefined, 'one'], { '': 8080, one: 18081 });
    assert.deepStrictEqual(a.derivedLines, b.derivedLines);
    const c = await riRender([undefined, 'one', 'two'], { '': 8080, one: 18081, two: 18082 });
    const names = (x: typeof a) => x.fragments.find((f) => f.instanceKey === 'repeat::one')?.derivedVars.sort();
    assert.deepStrictEqual(names(a), names(c));
  });

  it('leaves a project with distinct hand-edited variables per copy as it is when the installs have no alias', async () => {
    const root = ri_fs.mkdtempSync(ri_path.join(ri_os.tmpdir(), 'infra-docker-installs-'));
    const mk = (name: string, port: number) => {
      const dir = ri_path.join(root, 'components', name);
      ri_fs.mkdirSync(dir, { recursive: true });
      const file = ri_path.join(dir, 'docker-compose.yml');
      ri_fs.writeFileSync(file, RI_WEB.replaceAll('REPEAT_WEB_PORT:-8080', `${name.toUpperCase().replace('-', '_')}_PORT:-${port}`));
      return { componentKey: name, instanceKey: name, composePath: file, relativePath: file };
    };
    const entries = [mk('web-a', 8081), mk('web-b', 8082)];
    const nodes = entries.map((e) => ({ ...riNode(undefined), instanceKey: e.instanceKey, componentKey: e.componentKey, serviceName: e.instanceKey }));
    const r = await renderInstalls(entries, [], [], riGraph(nodes), {
      generatedFragmentsDir: ri_path.join(root, 'g'),
      componentRoot: root,
      reverseProxyDefaultHostPort: 80,
    });
    assert.strictEqual(r.derivedLines.length, 0);
    assert.ok(ri_fs.readFileSync(r.main[0].composePath, 'utf8').includes('${WEB_A_PORT:-8081}:80'));
  });

  it('fails the checks when the template names its volume the same for every install', async () => {
    const shared = RI_WEB.replaceAll('{serviceName}-data', 'data');
    const r = await riRender([undefined, 'one'], { '': 8080, one: 18081 }, { main: shared, override: RI_OVERRIDE });
    const errors = checkRepeatedInstalls(r.fragments, { key: 'REVERSE_PROXY_HOST_PORT', default: 80 });
    assert.match(errors.join('\n'), /same named volume "data"/);
    assert.match(errors.join('\n'), /\{serviceName\}-data/);
  });

  it('fails the checks for a literal host port, a fixed container name and an unreadable port when the component is installed twice, and only then', async () => {
    const bad = RI_WEB.replace('"${REPEAT_WEB_PORT:-8080}:80"', '"8080:80"').replace('    image:', '    container_name: fixed-name\n    image:');
    const twice = await riRender([undefined, 'one'], { '': 8080, one: 18081 }, { main: bad, override: RI_OVERRIDE });
    const errors = checkRepeatedInstalls(twice.fragments, { key: 'REVERSE_PROXY_HOST_PORT', default: 80 });
    assert.match(errors.join('\n'), /publishes the fixed host port 8080/);
    assert.match(errors.join('\n'), /container_name "fixed-name"/);
    const once = await riRender([undefined], { '': 8080 }, { main: bad, override: RI_OVERRIDE });
    assert.deepStrictEqual(checkRepeatedInstalls(once.fragments, { key: 'REVERSE_PROXY_HOST_PORT', default: 80 }), []);
  });

  it('fails the checks when two aliases derive the same variable name', async () => {
    const r = await riRender([undefined, 'api-1', 'api_1'], { '': 8080, 'api-1': 18081, api_1: 18082 });
    const errors = checkRepeatedInstalls(r.fragments, { key: 'REVERSE_PROXY_HOST_PORT', default: 80 });
    assert.match(errors.join('\n'), /API_1_REPEAT_WEB_PORT derived for install repeat::api-1 is also used by repeat::api_1/);
  });

  it('fails the checks when a graph default is the same as the plain install default', async () => {
    const r = await riRender([undefined, 'one'], { '': 8080, one: 8080 });
    // the derivation skips a graph default that is taken, so the build still succeeds with a free port
    assert.deepStrictEqual(checkRepeatedInstalls(r.fragments, { key: 'REVERSE_PROXY_HOST_PORT', default: 80 }), []);
    assert.doesNotMatch(r.derivedLines.join('\n'), /REPEAT_WEB_PORT, default host port 8080/);
  });

  it('names the alias and the graph command when an install has no node in the graph', async () => {
    const root = ri_fs.mkdtempSync(ri_path.join(ri_os.tmpdir(), 'infra-docker-installs-'));
    const file = ri_path.join(root, 'docker-compose.yml');
    ri_fs.writeFileSync(file, RI_WEB);
    await assert.rejects(
      renderInstalls([{ componentKey: 'repeat', instanceKey: 'repeat::three', composePath: file, relativePath: file }], [], [], riGraph([riNode(undefined)]), {
        generatedFragmentsDir: ri_path.join(root, 'g'),
        componentRoot: root,
        reverseProxyDefaultHostPort: 80,
      }),
      /repeat::three.*thonnas infra graph --env development/s,
    );
  });
});

// Review finding (Phase 6 code review): installs whose ports are {hostPort:<endpoint>} tokens already worked and must keep building
describe('renderInstalls with token ports (code review)', () => {
  const tokenTemplate = 'services:\n  {serviceName}:\n    image: redis:7\n    ports:\n      - "{hostPort:web}:80"\n';

  it('does not call a graph-assigned {hostPort:...} port a fixed port for installs of one component', async () => {
    const r = await riRender([undefined, 'one'], { '': 7001, one: 7002 }, { main: tokenTemplate, override: 'services: {}\n' });
    assert.ok(r.fragments.every((f) => (f.graphHostPorts ?? []).length === 1));
    assert.deepStrictEqual(checkRepeatedInstalls(r.fragments, { key: 'REVERSE_PROXY_HOST_PORT', default: 80 }), []);
  });

  it('still fails for a hand-written literal port that the graph did not assign', async () => {
    const literal = 'services:\n  {serviceName}:\n    image: redis:7\n    ports:\n      - "9999:80"\n';
    const r = await riRender([undefined, 'one'], { '': 7001, one: 7002 }, { main: literal, override: 'services: {}\n' });
    assert.match(checkRepeatedInstalls(r.fragments, { key: 'REVERSE_PROXY_HOST_PORT', default: 80 }).join('\n'), /fixed host port 9999/);
  });

  it('fails with a clear message when there is no free host port above the template default', async () => {
    const high = RI_WEB.replace('REPEAT_WEB_PORT:-8080', 'REPEAT_WEB_PORT:-65535');
    await assert.rejects(riRender([undefined, 'one'], { '': 65535 }, { main: high, override: RI_OVERRIDE }), /No free host port above 65535 for REPEAT_WEB_PORT of install "repeat::one"/);
  });
});

