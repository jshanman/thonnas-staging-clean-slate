/**
 * `thonnas infra graph` (FEAT-011 phase 4): builds the project-wide
 * strategy-dependency graph once, in the CLI, so every infra provider
 * (infra-cdk, infra-docker, any future one, in any language) can read one
 * committed/generated JSON file instead of each re-implementing "scan
 * components, read requires_strategies, resolve ambiguity" independently.
 *
 * Reuses Phase 1/2's engine directly rather than recomputing anything:
 * classifyStrategyRequirements/findGaps already do the discovery and
 * classification; this module only shapes that into a graph and resolves
 * the ambiguous cases against the committed mapping (never prompts, never
 * calls AI -- same read-only contract as config resolve/infra-cdk).
 */

import * as fs from 'fs-extra';
import * as path from 'path';
import { ComponentRegistry } from '../config/discovery/component-registry';
import {
  classifyStrategyRequirements,
  findGaps,
  StrategyNeed,
} from '../config/resolution/strategy-requirement-resolver';
import { readStrategyMapping, findResolution } from './strategy-mapping';
import { buildComponentInstanceKey } from '../config/utils/component-instance';
import {
  readInternalEndpoints,
  readActiveStrategyKeys,
  resolveComponentHost,
  resolveDeclaredHost,
  substituteComponentHostToken,
  InternalEndpoints,
  RawInternalEndpoint,
} from './thonnas-infra-endpoints';
import { loadConfigMetadata, loadSecretsMetadata } from '../config/discovery/metadata-loader';
import { ProviderResolver } from '../config/resolution/provider-resolver';
import type { ConfigProviderRef } from '../config/types';

export interface InfraGraphEndpoint {
  name: string;
  /**
   * The declared internal-endpoint host, resolved: `{componentHost}` tokens and pre-token
   * self-references substitute to alias ?? componentKey; any other literal (e.g. a multi-service
   * component's network alias) passes through verbatim -- see resolveDeclaredHost.
   */
  host: string;
  containerPort?: number;
  /** Only present when this endpoint declared `publish`; resolved conflict-free across the whole graph. */
  hostPort?: number;
}

export interface InfraGraphNode {
  instanceKey: string;
  componentKey: string;
  alias?: string;
  implementsStrategies: string[];
  /**
   * The real compose service name dependents should use for `depends_on:`/`{serviceName}`
   * purposes. `alias ?? componentKey` for the common single-service case; for a multi-service
   * component, this is whatever it declares as `serviceName` on its canonical internal endpoint in
   * thonnas-infra.json -- see resolveNodeServiceName.
   */
  serviceName: string;
  endpoints: InfraGraphEndpoint[];
}

/** A published-port default that collided with another instance and couldn't be resolved within its declared range. */
export interface InfraGraphPortConflict {
  instanceKey: string;
  endpointName: string;
  defaultHostPort: number;
  hostPortRange: [number, number];
}

export interface InfraGraphEdge {
  from: string;
  to: string;
  strategy: string;
  purpose: string;
  /** How `to` was determined: only one installed implementer, or an ambiguous case resolved via the committed mapping. */
  resolvedVia: 'unambiguous' | 'mapping';
  /**
   * Which mechanism produced this edge -- `requires-strategies` is the existing
   * package-manifest-level need matched against `implements_strategies`; the other four come from
   * a `thonnas-config.json`/`thonnas-secrets.json` import's `provider` descriptor, either a direct
   * `{key: ...}` reference or a `{strategy: ...}` descriptor resolved via the same committed
   * `.thonnas/strategy-mapping.json` the requires-strategies edges use.
   */
  source: 'requires-strategies' | 'config-import-key' | 'config-import-strategy' | 'secret-import-key' | 'secret-import-strategy';
}

/** A strategy need that couldn't become an edge -- surfaced, not silently dropped. */
export interface InfraGraphUnresolved {
  need: StrategyNeed;
  reason: 'gap' | 'ambiguous-not-resolved' | 'ambiguous-resolution-dangling';
  /** Populated for ambiguous-* reasons. */
  candidates?: string[];
}

export interface InfraGraph {
  schemaVersion: '1';
  generatedAt: string;
  env: string;
  nodes: InfraGraphNode[];
  edges: InfraGraphEdge[];
  unresolved: InfraGraphUnresolved[];
  portConflicts: InfraGraphPortConflict[];
}

/**
 * Assign conflict-free host ports across the whole graph: try each instance's
 * declared default first (processed in stable instanceKey+endpointName order
 * so results are deterministic across runs); if taken, scan its own declared
 * range for the first free value. A range fully exhausted is a real,
 * surfaced conflict -- never silently reused or dropped.
 */
function resolveHostPortConflicts(
  claims: { instanceKey: string; endpointName: string; defaultHostPort: number; hostPortRange: [number, number] }[],
): { assigned: Map<string, number>; conflicts: InfraGraphPortConflict[] } {
  const sorted = [...claims].sort(
    (a, b) => a.instanceKey.localeCompare(b.instanceKey) || a.endpointName.localeCompare(b.endpointName),
  );
  const claimed = new Set<number>();
  const assigned = new Map<string, number>();
  const conflicts: InfraGraphPortConflict[] = [];

  for (const claim of sorted) {
    const key = `${claim.instanceKey}::${claim.endpointName}`;
    if (!claimed.has(claim.defaultHostPort)) {
      claimed.add(claim.defaultHostPort);
      assigned.set(key, claim.defaultHostPort);
      continue;
    }
    const [min, max] = claim.hostPortRange;
    let found: number | undefined;
    for (let port = min; port <= max; port += 1) {
      if (!claimed.has(port)) {
        found = port;
        break;
      }
    }
    if (found === undefined) {
      conflicts.push({
        instanceKey: claim.instanceKey,
        endpointName: claim.endpointName,
        defaultHostPort: claim.defaultHostPort,
        hostPortRange: claim.hostPortRange,
      });
      continue;
    }
    claimed.add(found);
    assigned.set(key, found);
  }

  return { assigned, conflicts };
}

function pickCanonicalEndpoint(rawEndpoints: InternalEndpoints): RawInternalEndpoint | undefined {
  return rawEndpoints.primary ?? rawEndpoints.default ?? Object.values(rawEndpoints)[0];
}

/**
 * Resolve the real compose service name for this instance -- used for `{serviceName}` template
 * substitution and depends_on targets, which (unlike endpoint.host) must be an actual service key,
 * not just a DNS alias.
 *  - An explicit `serviceName` on the canonical endpoint always wins -- required for a multi-service
 *    component (e.g. metrics-otel-signoz declares serviceName: "otel-collector" alongside its
 *    host: "metrics-otel-signoz-collector" network alias).
 *  - Otherwise, `{componentHost}`/self-reference hosts resolve the same way endpoint.host does --
 *    the single-service convention where alias ?? componentKey already IS the real service name.
 *  - Any other declared literal with no explicit serviceName is a data error: thonnas infra graph
 *    can't guess a multi-service component's real compose service, so this fails loudly and
 *    immediately, rather than deferring to a later, more opaque "docker compose config" failure.
 */
async function resolveNodeServiceName(
  componentKey: string,
  componentAlias: string | undefined,
  instanceKey: string,
  rawEndpoints: InternalEndpoints,
  componentDir: string,
  env: string,
): Promise<string> {
  const fallback = resolveComponentHost(componentKey, componentAlias);
  const canonical = pickCanonicalEndpoint(rawEndpoints);
  if (!canonical) return fallback;
  // @intent serviceName must go through the same {componentHost} substitution `host` gets --
  // otherwise a multi-service component's serviceName (e.g. "{componentHost}-secondary") would
  // be read verbatim and silently collide across two differently-aliased installs of the same
  // package instead of resolving per-instance.
  if (canonical.serviceName) return substituteComponentHostToken(canonical.serviceName, componentKey, componentAlias);

  const declaredHost = canonical.host;
  if (!declaredHost) return fallback;
  if (declaredHost.includes('{componentHost}')) return resolveDeclaredHost(declaredHost, componentKey, componentAlias);
  if (declaredHost === componentKey) return fallback;

  // @intent Case B: a literal, un-tokened host that isn't the component's own key is only a real
  // ambiguity for a docker-compose-shaped node. If this component's resolved strategy for `env`
  // is something else entirely (a fleet, an ECS worker, a managed-host, ...), no compose service
  // will ever exist for it in this env, so asking "what's the real compose service name" is a
  // category error, not a gap -- e.g. queue-mqtt's staging host gets overwritten in place with a
  // real NLB DNS name post-`infra apply`, which is not a docker-compose alias at all. Only throw
  // below when this node is genuinely compose-shaped (or declares no strategy at all -- the
  // common bare local-dev case, where compose-shaped is the correct default).
  const activeStrategyKeys = await readActiveStrategyKeys(componentDir, env);
  if (activeStrategyKeys && !activeStrategyKeys.includes('infra.container.compose-host')) {
    return fallback;
  }

  throw new Error(
    `Component "${componentKey}" (instance "${instanceKey}") declares internal endpoint host "${declaredHost}", ` +
      "which is neither the {componentHost} token nor the component's own key -- thonnas infra graph cannot " +
      'infer the real docker-compose service name dependents should wait on. Declare "serviceName" alongside ' +
      '"host" for this endpoint in thonnas-infra.json, e.g.:\n' +
      `  "endpoints": { "internal": { "<name>": { "host": "${declaredHost}", "serviceName": "<real-compose-service-name>" } } }`,
  );
}

export async function buildInfraGraph(projectRoot: string, env: string = 'development'): Promise<InfraGraph> {
  const registry = await ComponentRegistry.load(projectRoot);
  const mapping = await readStrategyMapping(projectRoot);
  const statuses = classifyStrategyRequirements(registry);
  const entries = registry.list();

  // @intent Read each instance's declared internal endpoints once; feeds both
  // the per-node endpoint list and the cross-graph host-port conflict resolution.
  const endpointsByInstance = new Map<string, InternalEndpoints>();
  for (const entry of entries) {
    const instanceKey = buildComponentInstanceKey(entry.key, entry.componentAlias);
    endpointsByInstance.set(instanceKey, await readInternalEndpoints(entry.directory, env));
  }

  const portClaims: { instanceKey: string; endpointName: string; defaultHostPort: number; hostPortRange: [number, number] }[] = [];
  for (const [instanceKey, endpoints] of endpointsByInstance.entries()) {
    for (const [endpointName, descriptor] of Object.entries(endpoints)) {
      if (descriptor.publish) {
        portClaims.push({
          instanceKey,
          endpointName,
          defaultHostPort: descriptor.publish.defaultHostPort,
          hostPortRange: descriptor.publish.hostPortRange,
        });
      }
    }
  }
  const { assigned: assignedHostPorts, conflicts: portConflicts } = resolveHostPortConflicts(portClaims);

  const nodes: InfraGraphNode[] = await Promise.all(
    entries.map(async (entry) => {
      const instanceKey = buildComponentInstanceKey(entry.key, entry.componentAlias);
      const rawEndpoints = endpointsByInstance.get(instanceKey) ?? {};
      const endpoints: InfraGraphEndpoint[] = Object.entries(rawEndpoints).map(([name, descriptor]) => ({
        name,
        host: resolveDeclaredHost(descriptor.host, entry.key, entry.componentAlias),
        containerPort: descriptor.port,
        hostPort: assignedHostPorts.get(`${instanceKey}::${name}`),
      }));
      return {
        instanceKey,
        componentKey: entry.key,
        alias: entry.componentAlias,
        implementsStrategies: entry.implementsStrategies ?? [],
        serviceName: await resolveNodeServiceName(entry.key, entry.componentAlias, instanceKey, rawEndpoints, entry.directory, env),
        endpoints,
      };
    }),
  );

  // @intent Infra-graph nodes only exist for real, running component instances -- a module never
  // has its own compose service, so any edge naming a module (as consumer or provider) collapses
  // to that module's parent component's instanceKey here. Fine-grained module identity still lives
  // in the strategy need/mapping (StrategyNeed.consumer, .thonnas/strategy-mapping.json) for audit
  // and disambiguation; only the graph edges themselves collapse, since depends_on/{serviceName}
  // resolution only ever cares about which real instance to wait on.
  const parentByModuleInstanceKey = new Map(
    registry.listModuleParticipants().map((participant) => [participant.instanceKey, participant.parentInstanceKey]),
  );
  const toNodeInstanceKey = (instanceKey: string): string =>
    parentByModuleInstanceKey.get(instanceKey) ?? instanceKey;

  const edges: InfraGraphEdge[] = [];
  const unresolved: InfraGraphUnresolved[] = [];

  for (const status of statuses) {
    if (status.status === 'unambiguous') {
      edges.push({
        from: toNodeInstanceKey(status.need.consumer),
        to: toNodeInstanceKey(status.resolvedTo),
        strategy: status.need.strategy,
        purpose: status.need.purpose,
        resolvedVia: 'unambiguous',
        source: 'requires-strategies',
      });
      continue;
    }
    if (status.status === 'ambiguous') {
      const resolution = findResolution(mapping, status.need.consumer, status.need.purpose);
      if (!resolution) {
        unresolved.push({ need: status.need, reason: 'ambiguous-not-resolved', candidates: status.candidates });
        continue;
      }
      if (!status.candidates.includes(resolution.resolvedTo)) {
        unresolved.push({
          need: status.need,
          reason: 'ambiguous-resolution-dangling',
          candidates: status.candidates,
        });
        continue;
      }
      edges.push({
        from: toNodeInstanceKey(status.need.consumer),
        to: toNodeInstanceKey(resolution.resolvedTo),
        strategy: status.need.strategy,
        purpose: status.need.purpose,
        resolvedVia: 'mapping',
        source: 'requires-strategies',
      });
      continue;
    }
    // status.status === 'gap', handled via findGaps below for a single source of truth on gap detection
  }

  for (const gap of findGaps(statuses)) {
    unresolved.push({ need: gap, reason: 'gap' });
  }

  // @intent Second and third edge sources: requires_strategies (above) only captures
  // infra-shape needs, not cross-component config/secret import relationships -- e.g. a module's
  // thonnas-config.json importing QUEUE_MQTT_INTERNAL_HOST via `provider: {key: "queue-mqtt"}`
  // declares a real deploy/release-ordering dependency that has no requires_strategies
  // counterpart at all. Reuse the same ProviderResolver/instance-key conventions, never invent a
  // parallel resolution mechanism.
  const nodeInstanceKeys = new Set(nodes.map((node) => node.instanceKey));
  const providerResolver = new ProviderResolver(registry, mapping);
  const [configMetadata, secretsMetadata] = await Promise.all([
    loadConfigMetadata(registry, projectRoot),
    loadSecretsMetadata(registry, projectRoot),
  ]);
  const importEdges = [
    ...buildImportEdges(configMetadata, providerResolver, env, toNodeInstanceKey, nodeInstanceKeys, 'config-import-key', 'config-import-strategy'),
    ...buildImportEdges(secretsMetadata, providerResolver, env, toNodeInstanceKey, nodeInstanceKeys, 'secret-import-key', 'secret-import-strategy'),
  ];
  edges.push(...dedupeEdges(importEdges));

  return {
    schemaVersion: '1',
    generatedAt: new Date().toISOString(),
    env,
    nodes,
    edges,
    unresolved,
    portConflicts,
  };
}

// @intent True built-in providers (config-thonnas, preferences, infra-priority-ordering) aren't
// real component nodes -- never worth an edge, and {strategy:...}/{type:...}/etc are handled by
// ProviderResolver itself, not filtered out here.
function isBuiltInProvider(provider: ConfigProviderRef): boolean {
  if (typeof provider === 'string') return provider === 'config-thonnas' || provider === 'preferences';
  if (Array.isArray(provider)) return provider.every(isBuiltInProvider);
  if (!provider) return false;
  if (typeof provider.type === 'string' && provider.type.toLowerCase() === 'infra') return true;
  if (provider.key === 'config-thonnas' || provider.alias === 'config-thonnas') return true;
  if (provider.key === 'preferences' || provider.alias === 'preferences') return true;
  return false;
}

function isStrategyProvider(provider: ConfigProviderRef): provider is { strategy: string } {
  return typeof provider === 'object' && provider !== null && !Array.isArray(provider) && typeof provider.strategy === 'string';
}

interface ImportMetadataEntry {
  componentKey: string;
  componentAlias?: string;
  data: { imports: { name: string; provider: ConfigProviderRef; required?: boolean }[] };
}

// @intent Shared edge-building logic for both thonnas-config.json and thonnas-secrets.json
// imports -- identical `provider: ConfigProviderRef` shape on both, only the source tag differs.
function buildImportEdges(
  metadataEntries: ImportMetadataEntry[],
  providerResolver: ProviderResolver,
  env: string,
  toNodeInstanceKey: (instanceKey: string) => string,
  nodeInstanceKeys: Set<string>,
  keyFormSource: InfraGraphEdge['source'],
  strategyFormSource: InfraGraphEdge['source'],
): InfraGraphEdge[] {
  const edges: InfraGraphEdge[] = [];
  for (const meta of metadataEntries) {
    const consumerInstanceKey = toNodeInstanceKey(buildComponentInstanceKey(meta.componentKey, meta.componentAlias));
    for (const importEntry of meta.data.imports ?? []) {
      const provider = importEntry.provider;
      if (isBuiltInProvider(provider)) continue;
      // @intent An optional import (required: false) always resolves -- to a default or ""
      // -- whether or not its provider is live, so it is not a real startup-order dependency.
      // Treating it as one creates edges (and sometimes outright cycles, e.g. a pair of
      // components each optionally importing a static-default value from the other) that have
      // no basis in actual runtime behavior; infra-docker's depends_on and thonnas release's
      // deploy ordering both consume this graph and would otherwise enforce an ordering nothing
      // requires.
      if (importEntry.required === false) continue;
      const strategyForm = isStrategyProvider(provider);
      // @intent strict:false -- an unresolvable/optional import degrades silently (console.warn
      // inside ProviderResolver), never throws and aborts graph generation for the whole project.
      const candidates = providerResolver.resolveCandidates(
        provider,
        meta.componentKey,
        meta.componentAlias,
        env,
        { strict: false },
        importEntry.name,
      );
      // @intent Never trust candidates[0] blindly -- a plain {key:...} descriptor can still
      // return >1 candidate when multiple aliased instances share a key. Take the first that
      // actually names a real graph node.
      const resolved = candidates.map(toNodeInstanceKey).find((key) => nodeInstanceKeys.has(key));
      if (!resolved || resolved === consumerInstanceKey) continue;
      edges.push({
        from: consumerInstanceKey,
        to: resolved,
        strategy: strategyForm ? provider.strategy : 'direct-reference',
        purpose: importEntry.name,
        resolvedVia: 'unambiguous',
        source: strategyForm ? strategyFormSource : keyFormSource,
      });
    }
  }
  return edges;
}

// @intent One dependency edge per provider pair is enough for topological sort purposes -- a
// component importing multiple vars from the same provider (e.g. tm-mqtt's HOST and PORT, both
// from queue-mqtt) shouldn't produce duplicate edges.
function dedupeEdges(edges: InfraGraphEdge[]): InfraGraphEdge[] {
  const seen = new Set<string>();
  const out: InfraGraphEdge[] = [];
  for (const edge of edges) {
    const key = `${edge.from}::${edge.to}::${edge.source}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(edge);
  }
  return out;
}

// @intent Env-scoped filename -- the graph's port assignments and active strategies can differ
// per env, so a flat single-file default would silently overwrite one env's graph with another's.
export function defaultInfraGraphPath(projectRoot: string, env: string): string {
  return path.join(projectRoot, 'project', 'generated', `infra-graph.${env}.json`);
}

export async function writeInfraGraph(projectRoot: string, graph: InfraGraph, outputPath?: string): Promise<string> {
  const target = outputPath ?? defaultInfraGraphPath(projectRoot, graph.env);
  await fs.ensureDir(path.dirname(target));
  await fs.writeJSON(target, graph, { spaces: 2 });
  return target;
}

