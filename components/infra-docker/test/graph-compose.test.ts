// @intent Test template rendering: {serviceName}/{hostPort:*} substitution and depends_on injection
import { describe, it } from 'node:test';
import assert from 'node:assert';
import {
  renderComposeFragment,
  stripTopLevelThonnasNetwork,
  dependsOnServiceNames,
  matchEntriesToNodes,
  deriveInstallVarPrefix,
  deriveInstallPorts,
  type InfraGraph,
  type InfraGraphNode,
} from '../scripts/lib/graph-compose.js';

const cacheRedisTemplate = `services:
  {serviceName}:
    image: redis:7.2-alpine
    restart: unless-stopped
    ports:
      - "{hostPort:primary}:6379"
    networks:
      - thonnas-network
`;

function mkNode(overrides: Partial<InfraGraphNode>): InfraGraphNode {
  return {
    instanceKey: 'cache-redis',
    componentKey: 'cache-redis',
    implementsStrategies: ['infra.cache.keyvalue'],
    serviceName: 'cache-redis',
    endpoints: [{ name: 'primary', host: 'cache-redis', containerPort: 6379, hostPort: 6379 }],
    ...overrides,
  };
}

describe('renderComposeFragment', () => {
  it('substitutes {serviceName} into the top-level service key', () => {
    const node = mkNode({ instanceKey: 'cache-redis::a', alias: 'a', serviceName: 'a' });
    const rendered = renderComposeFragment(cacheRedisTemplate, node, []);
    assert.match(rendered, /^services:\n {2}a:$/m);
    assert.doesNotMatch(rendered, /\{serviceName\}/);
  });

  it('substitutes {hostPort:<endpoint>} with the resolved value', () => {
    const node = mkNode({ endpoints: [{ name: 'primary', host: 'cache-redis', containerPort: 6379, hostPort: 6380 }] });
    const rendered = renderComposeFragment(cacheRedisTemplate, node, []);
    assert.match(rendered, /"6380:6379"/);
    assert.doesNotMatch(rendered, /\{hostPort/);
  });

  it('injects a depends_on block when the node has resolved dependencies', () => {
    const node = mkNode({});
    const rendered = renderComposeFragment(cacheRedisTemplate, node, ['some-other-service']);
    assert.match(rendered, /^ {2}cache-redis:\n {4}depends_on:\n {6}- some-other-service$/m);
  });

  it('emits no depends_on block when there are no resolved dependencies', () => {
    const node = mkNode({});
    const rendered = renderComposeFragment(cacheRedisTemplate, node, []);
    assert.doesNotMatch(rendered, /depends_on/);
  });

  it('de-dupes multiple edges to the same shared provider into one depends_on entry', () => {
    const node = mkNode({});
    const rendered = renderComposeFragment(cacheRedisTemplate, node, ['shared-cache', 'shared-cache']);
    const matches = rendered.match(/- shared-cache/g) ?? [];
    assert.strictEqual(matches.length, 1);
  });

  it('renders a template that names its own services unchanged instead of failing (multi-service stacks own their depends_on)', () => {
    const multi = 'services:\n  signoz:\n    image: signoz\n  otel-collector:\n    image: otel\n';
    const node = mkNode({});
    const rendered = renderComposeFragment(multi, node, ['dba-clickhouse']);
    assert.ok(!rendered.includes('depends_on'));
    assert.ok(rendered.includes('  signoz:') && rendered.includes('  otel-collector:'));
  });

  it('merges into an existing plain-list depends_on instead of emitting a duplicate key', () => {
    const template = `services:
  {serviceName}:
    image: redis:7.2-alpine
    depends_on:
      - some-init
    networks:
      - thonnas-network
`;
    const node = mkNode({});
    const rendered = renderComposeFragment(template, node, ['shared-cache']);
    assert.strictEqual((rendered.match(/^ {4}depends_on:$/gm) ?? []).length, 1);
    assert.match(rendered, /- some-init/);
    assert.match(rendered, /- shared-cache/);
  });

  it('merges into an existing service->condition depends_on map, preserving that form', () => {
    const template = `services:
  {serviceName}:
    image: node:20
    depends_on:
      dbt-mongo-init:
        condition: service_completed_successfully
    networks:
      - thonnas-network
`;
    const node = mkNode({});
    const rendered = renderComposeFragment(template, node, ['metrics-otel-signoz']);
    assert.strictEqual((rendered.match(/^ {4}depends_on:$/gm) ?? []).length, 1);
    assert.match(rendered, /dbt-mongo-init:\n {8}condition: service_completed_successfully/);
    assert.match(rendered, /metrics-otel-signoz:\n {8}condition: service_started/);
  });

  it('does not duplicate a dependency already present in the existing depends_on block', () => {
    const template = `services:
  {serviceName}:
    image: redis:7.2-alpine
    depends_on:
      - shared-cache
    networks:
      - thonnas-network
`;
    const node = mkNode({});
    const rendered = renderComposeFragment(template, node, ['shared-cache']);
    const matches = rendered.match(/- shared-cache/g) ?? [];
    assert.strictEqual(matches.length, 1);
  });

  it('merges into an existing depends_on block even when the template has CRLF line endings', () => {
    const template = `services:\r
  {serviceName}:\r
    image: node:20\r
    depends_on:\r
      dbt-mongo-init:\r
        condition: service_completed_successfully\r
    networks:\r
      - thonnas-network\r
`;
    const node = mkNode({});
    const rendered = renderComposeFragment(template, node, ['metrics-otel-signoz']);
    assert.strictEqual((rendered.match(/^ {4}depends_on:$/gm) ?? []).length, 1);
    assert.match(rendered, /dbt-mongo-init:\n {8}condition: service_completed_successfully/);
    assert.match(rendered, /metrics-otel-signoz:\n {8}condition: service_started/);
  });

  it('strips a fragment\'s own trailing `networks: thonnas-network: external: true` block', () => {
    const template = `${cacheRedisTemplate}
networks:
  thonnas-network:
    external: true
`;
    const node = mkNode({});
    const rendered = renderComposeFragment(template, node, []);
    assert.doesNotMatch(rendered, /^networks:/m);
    // @intent the service's own `networks: - thonnas-network` reference (a different
    // indentation/shape) must survive -- only the redundant top-level declaration is stripped.
    assert.match(rendered, /^ {4}networks:\n {6}- thonnas-network/m);
  });

  it('does not touch an unrelated top-level `volumes:` block', () => {
    const template = `${cacheRedisTemplate}
volumes:
  cache_redis_data:
    driver: local

networks:
  thonnas-network:
    external: true
`;
    const node = mkNode({});
    const rendered = renderComposeFragment(template, node, []);
    assert.match(rendered, /^volumes:\n {2}cache_redis_data:\n {4}driver: local/m);
    assert.doesNotMatch(rendered, /^networks:/m);
  });
});

describe('dependsOnServiceNames', () => {
  const graph: InfraGraph = {
    schemaVersion: '1',
    generatedAt: '2026-01-01T00:00:00Z',
    env: 'development',
    nodes: [
      mkNode({ instanceKey: 'dummy-consumer', componentKey: 'dummy-consumer', serviceName: 'dummy-consumer', endpoints: [] }),
      mkNode({ instanceKey: 'cache-redis::a', alias: 'a', serviceName: 'a' }),
    ],
    edges: [
      {
        from: 'dummy-consumer',
        to: 'cache-redis::a',
        strategy: 'infra.cache.keyvalue',
        purpose: 'infra.cache.keyvalue',
        resolvedVia: 'mapping',
      },
    ],
    unresolved: [],
    portConflicts: [],
  };

  it('resolves an edge target instanceKey to its serviceName', () => {
    const consumer = graph.nodes[0];
    assert.deepStrictEqual(dependsOnServiceNames(graph, consumer), ['a']);
  });

  it('returns an empty array for a node with no outgoing edges', () => {
    const provider = graph.nodes[1];
    assert.deepStrictEqual(dependsOnServiceNames(graph, provider), []);
  });

  it('drops an edge whose target is not in containerizedInstanceKeys (e.g. a non-compose infra component)', () => {
    const consumer = graph.nodes[0];
    assert.deepStrictEqual(
      dependsOnServiceNames(graph, consumer, new Set(['dummy-consumer'])),
      [],
    );
  });

  it('keeps an edge whose target is in containerizedInstanceKeys', () => {
    const consumer = graph.nodes[0];
    assert.deepStrictEqual(
      dependsOnServiceNames(graph, consumer, new Set(['dummy-consumer', 'cache-redis::a'])),
      ['a'],
    );
  });

  it('drops a self-loop edge instead of rendering a service that depends_on itself', () => {
    // @intent Reproduces the real bug: a module (e.g. tm-ecommerce) requiring a strategy its own
    // host component (e.g. api-medusa) implements collapses, at the graph level, to a literal
    // self-loop edge (from === to === api-medusa) -- that's valid, tested graph output
    // (infra-graph.test.ts: "a component that requires and implements the same strategy produces
    // a self-loop edge without error"). Docker Compose rejects `depends_on: [api-medusa]` on the
    // api-medusa service outright, so this consumer must filter it, unlike the graph itself.
    const selfLoopGraph: InfraGraph = {
      schemaVersion: '1',
      generatedAt: '2026-01-01T00:00:00Z',
      env: 'development',
      nodes: [mkNode({ instanceKey: 'api-medusa', componentKey: 'api-medusa', serviceName: 'api-medusa', endpoints: [] })],
      edges: [
        {
          from: 'api-medusa',
          to: 'api-medusa',
          strategy: 'comms.http.rest',
          purpose: 'comms.http.rest',
          resolvedVia: 'unambiguous',
        },
      ],
      unresolved: [],
      portConflicts: [],
    };
    assert.deepStrictEqual(dependsOnServiceNames(selfLoopGraph, selfLoopGraph.nodes[0]), []);
  });

  it('drops a self-loop even when containerizedInstanceKeys would otherwise keep it', () => {
    const selfLoopGraph: InfraGraph = {
      schemaVersion: '1',
      generatedAt: '2026-01-01T00:00:00Z',
      env: 'development',
      nodes: [mkNode({ instanceKey: 'api-medusa', componentKey: 'api-medusa', serviceName: 'api-medusa', endpoints: [] })],
      edges: [
        { from: 'api-medusa', to: 'api-medusa', strategy: 'comms.http.rest', purpose: 'comms.http.rest', resolvedVia: 'unambiguous' },
      ],
      unresolved: [],
      portConflicts: [],
    };
    assert.deepStrictEqual(
      dependsOnServiceNames(selfLoopGraph, selfLoopGraph.nodes[0], new Set(['api-medusa'])),
      [],
    );
  });

  it('keeps a real dependency alongside a dropped self-loop for the same node', () => {
    const mixedGraph: InfraGraph = {
      schemaVersion: '1',
      generatedAt: '2026-01-01T00:00:00Z',
      env: 'development',
      nodes: [
        mkNode({ instanceKey: 'api-medusa', componentKey: 'api-medusa', serviceName: 'api-medusa', endpoints: [] }),
        mkNode({ instanceKey: 'dbt-postgres', componentKey: 'dbt-postgres', serviceName: 'dbt-postgres', endpoints: [] }),
      ],
      edges: [
        { from: 'api-medusa', to: 'api-medusa', strategy: 'comms.http.rest', purpose: 'comms.http.rest', resolvedVia: 'unambiguous' },
        { from: 'api-medusa', to: 'dbt-postgres', strategy: 'storage.relational', purpose: 'storage.relational', resolvedVia: 'unambiguous' },
      ],
      unresolved: [],
      portConflicts: [],
    };
    assert.deepStrictEqual(dependsOnServiceNames(mixedGraph, mixedGraph.nodes[0]), ['dbt-postgres']);
  });
});

describe('matchEntriesToNodes', () => {
  const graph: InfraGraph = {
    schemaVersion: '1',
    generatedAt: '2026-01-01T00:00:00Z',
    env: 'development',
    nodes: [mkNode({ instanceKey: 'cache-redis::a', alias: 'a', serviceName: 'a' })],
    edges: [],
    unresolved: [],
    portConflicts: [],
  };

  it('matches a discovered entry to its graph node by instanceKey', () => {
    const entries = [{ componentKey: 'cache-redis', instanceKey: 'cache-redis::a' }];
    const matched = matchEntriesToNodes(entries, graph);
    assert.strictEqual(matched.length, 1);
    assert.strictEqual(matched[0].node.serviceName, 'a');
  });

  it('throws a clear, actionable error for a stale graph missing an entry\'s instanceKey', () => {
    const entries = [{ componentKey: 'cache-redis', instanceKey: 'cache-redis::c' }];
    assert.throws(
      () => matchEntriesToNodes(entries, graph),
      /No infra-graph node found for "cache-redis::c".*thonnas infra graph --env development/s,
    );
  });
});

describe('stripTopLevelThonnasNetwork', () => {
  const svc = 'services:\n  api:\n    image: x\n    networks:\n      - thonnas-network\n';

  it('strips the block when a comment sits between `networks:` and `thonnas-network:`', () => {
    const out = stripTopLevelThonnasNetwork(
      `${svc}\nnetworks:\n  # External shared network - join the same network as @thonnas/dba-clickhouse\n  thonnas-network:\n    external: true\n`,
    );
    assert.doesNotMatch(out, /^networks:/m);
    assert.doesNotMatch(out, /external: true/);
    assert.match(out, /^ {4}networks:\n {6}- thonnas-network/m);
  });

  it('strips a trailing network block in an override file', () => {
    const override = 'services:\n  api:\n    environment:\n      - A=1\n\nnetworks:\n  thonnas-network:\n    external: true\n';
    assert.strictEqual(stripTopLevelThonnasNetwork(override), 'services:\n  api:\n    environment:\n      - A=1\n');
  });

  it('handles CRLF files and preserves CRLF', () => {
    const crlf = `${svc}\nnetworks:\n  # c\n  thonnas-network:\n    external: true\n`.replace(/\n/g, '\r\n');
    const out = stripTopLevelThonnasNetwork(crlf);
    assert.doesNotMatch(out, /^networks:/m);
    assert.doesNotMatch(out, /external: true/);
    assert.ok(out.includes('\r\n'));
    assert.ok(!/[^\r]\n/.test(out));
  });

  it('removes only thonnas-network when two networks are declared', () => {
    const out = stripTopLevelThonnasNetwork(
      `${svc}\nnetworks:\n  thonnas-network:\n    external: true\n    name: foo\n  backend:\n    driver: bridge\n`,
    );
    assert.match(out, /^networks:\n {2}backend:\n {4}driver: bridge/m);
    assert.doesNotMatch(out, /^ {2}thonnas-network:/m);
    assert.doesNotMatch(out, /name: foo/);
  });

  it('keeps a sibling network declared before thonnas-network', () => {
    const out = stripTopLevelThonnasNetwork(
      'networks:\n  backend:\n    driver: bridge\n  thonnas-network:\n    external: true\n',
    );
    assert.strictEqual(out, 'networks:\n  backend:\n    driver: bridge\n');
  });

  it('leaves content without a networks block unchanged', () => {
    assert.strictEqual(stripTopLevelThonnasNetwork(svc), svc);
  });

  it('leaves a networks block without thonnas-network unchanged', () => {
    const c = `${svc}\nnetworks:\n  backend:\n    driver: bridge\n`;
    assert.strictEqual(stripTopLevelThonnasNetwork(c), c);
  });

  it('does not strip a following top-level block', () => {
    const out = stripTopLevelThonnasNetwork(
      `${svc}\nnetworks:\n  thonnas-network:\n    external: true\n\nvolumes:\n  d:\n    driver: local\n`,
    );
    assert.match(out, /^volumes:\n {2}d:/m);
    assert.doesNotMatch(out, /^networks:/m);
  });
});

const webTemplate = `services:
  {serviceName}:
    image: nginx:1.27-alpine
    environment:
      PORT: \${REPEAT_WEB_PORT:-8080}
      PUBLIC_URL: http://localhost:\${REPEAT_WEB_PORT}
    ports:
      - "\${REPEAT_WEB_PORT:-8080}:80"
      - "127.0.0.1:\${REPEAT_DEBUG_PORT:-9229}:9229"
`;

function aliasNode(alias: string, hostPort?: number): InfraGraphNode {
  return mkNode({
    instanceKey: `repeat::${alias}`,
    componentKey: 'repeat',
    alias,
    serviceName: `repeat-${alias}`,
    endpoints: [{ name: 'web', host: `repeat-${alias}`, containerPort: 80, hostPort }],
  });
}

// @intent FEAT-016 Phase 6 (AC-9.10, AC-9.15): the variable prefix of an install is deterministic and always a valid name
describe('deriveInstallVarPrefix', () => {
  it('upper-cases and replaces runs of other characters with one underscore', () => {
    assert.strictEqual(deriveInstallVarPrefix('custom-name-1'), 'CUSTOM_NAME_1');
    assert.strictEqual(deriveInstallVarPrefix('api.v2--beta'), 'API_V2_BETA');
  });

  it('prefixes a name that starts with a digit so the variable stays valid', () => {
    assert.strictEqual(deriveInstallVarPrefix('2nd'), 'I_2ND');
  });

  it('always gives a name that matches the manifest key pattern, also for odd input', () => {
    for (const alias of ['one', 'a b', '--x--', '9', 'é', '']) {
      assert.match(`${deriveInstallVarPrefix(alias)}_PORT`, /^[A-Z][A-Z0-9_]*$/, alias);
    }
  });

  it('derives the same name for the same alias, and one name for two different aliases (the build reports that)', () => {
    assert.strictEqual(deriveInstallVarPrefix('api-1'), deriveInstallVarPrefix('api-1'));
    assert.strictEqual(deriveInstallVarPrefix('api-1'), deriveInstallVarPrefix('api_1'));
  });
});

describe('deriveInstallPorts', () => {
  it("leaves an unaliased install unchanged (the first install keeps today's names)", () => {
    const node = mkNode({ instanceKey: 'repeat', componentKey: 'repeat', serviceName: 'repeat' });
    const result = deriveInstallPorts(webTemplate, node, new Set());
    assert.strictEqual(result.content, webTemplate);
    assert.deepStrictEqual(result.ports, []);
  });

  it('renames the host-port variable and every use of it, with the graph default for the same container port', () => {
    const { content, ports } = deriveInstallPorts(webTemplate, aliasNode('custom-name-1', 18081), new Set());
    assert.ok(content.includes('"${CUSTOM_NAME_1_REPEAT_WEB_PORT:-18081}:80"'));
    assert.ok(content.includes('PORT: ${CUSTOM_NAME_1_REPEAT_WEB_PORT:-18081}'));
    assert.ok(content.includes('localhost:${CUSTOM_NAME_1_REPEAT_WEB_PORT}'));
    assert.doesNotMatch(content, /\$\{REPEAT_WEB_PORT/);
    const web = ports.find((p) => p.originalVar === 'REPEAT_WEB_PORT');
    assert.strictEqual(web?.source, 'graph');
    assert.strictEqual(web?.hostPort, 18081);
  });

  it('falls back to the next free number above the template default when no graph endpoint matches, avoiding taken ports', () => {
    const { content, ports } = deriveInstallPorts(webTemplate, aliasNode('one', 18081), new Set([9230, 9231]));
    assert.ok(content.includes('${ONE_REPEAT_DEBUG_PORT:-9232}:9229'));
    assert.strictEqual(ports.find((p) => p.originalVar === 'REPEAT_DEBUG_PORT')?.source, 'fallback');
  });

  it('keeps the bind address', () => {
    const { content } = deriveInstallPorts(webTemplate, aliasNode('one', 18081), new Set());
    assert.ok(content.includes('"127.0.0.1:${ONE_REPEAT_DEBUG_PORT:-9230}:9229"'));
  });

  it('renames the other forms of the variable (error form, bare) and leaves a longer variable name alone', () => {
    const tpl = [
      'services:',
      '  {serviceName}:',
      '    ports:',
      '      - "${P:-7000}:80"',
      '    environment:',
      '      A: ${P:?need it}',
      '      B: ${P_EXTRA:-1}',
      '      C: $P',
    ].join('\n');
    const { content } = deriveInstallPorts(tpl, aliasNode('x', 18000), new Set());
    assert.ok(content.includes('A: ${X_P:?need it}'));
    assert.ok(content.includes('B: ${P_EXTRA:-1}'));
    assert.ok(content.endsWith('C: $X_P'));
  });

  it('gives a later file of the same install the same derived port (main, override and devtools agree)', () => {
    const node = aliasNode('one', 18081);
    const first = deriveInstallPorts(webTemplate, node, new Set());
    const known = new Map(first.ports.map((p) => [p.originalVar, p]));
    const override = 'services:\n  repeat-one:\n    ports:\n      - "${REPEAT_DEBUG_PORT:-9229}:9229"\n';
    const second = deriveInstallPorts(override, node, new Set(), known);
    const debug = first.ports.find((p) => p.originalVar === 'REPEAT_DEBUG_PORT');
    assert.ok(second.content.includes(`\${ONE_REPEAT_DEBUG_PORT:-${debug?.hostPort}}:9229`));
  });

  it('keeps the variable names of an install when other installs come or go (only the default may move)', () => {
    const a = deriveInstallPorts(webTemplate, aliasNode('one', 18081), new Set());
    const b = deriveInstallPorts(webTemplate, aliasNode('one', 18090), new Set([9230, 9231, 9232]));
    assert.deepStrictEqual(
      a.ports.map((p) => p.newVar),
      b.ports.map((p) => p.newVar),
    );
    const debugA = a.ports.find((p) => p.originalVar === 'REPEAT_DEBUG_PORT')?.hostPort;
    const debugB = b.ports.find((p) => p.originalVar === 'REPEAT_DEBUG_PORT')?.hostPort;
    assert.notStrictEqual(debugA, debugB);
  });

  it('does not use a graph default that another install already has', () => {
    const { ports } = deriveInstallPorts(webTemplate, aliasNode('one', 8080), new Set([8080]));
    const web = ports.find((p) => p.originalVar === 'REPEAT_WEB_PORT');
    assert.strictEqual(web?.source, 'fallback');
    assert.notStrictEqual(web?.hostPort, 8080);
  });
});

