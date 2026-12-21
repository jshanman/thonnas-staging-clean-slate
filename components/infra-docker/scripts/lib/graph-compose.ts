// @intent FEAT-011: render a component's compose *template* into a concrete, generated compose
// fragment using thonnas-cli's infra-graph.json -- alias-safe service name, resolved host ports,
// and depends_on edges for strategy-resolved dependencies. Deliberately text-based, not a full YAML
// parse/re-serialize round trip: this codebase's existing compose-discovery code (extractServiceNames,
// et al.) is also text/line-based, and a real YAML library would silently drop the `# @intent ...`
// comments this project requires on every component's compose file.

import { extractPublishedPorts } from './compose-discovery.js';

export interface InfraGraphEndpoint {
  name: string;
  host: string;
  containerPort?: number;
  hostPort?: number;
}

export interface InfraGraphNode {
  instanceKey: string;
  componentKey: string;
  alias?: string;
  implementsStrategies: string[];
  serviceName: string;
  endpoints: InfraGraphEndpoint[];
}

export interface InfraGraphEdge {
  from: string;
  to: string;
  strategy: string;
  purpose: string;
  resolvedVia: 'unambiguous' | 'mapping';
}

export interface InfraGraph {
  schemaVersion: string;
  generatedAt: string;
  env: string;
  nodes: InfraGraphNode[];
  edges: InfraGraphEdge[];
  unresolved: unknown[];
  portConflicts: unknown[];
}

/**
 * Every node another node's edges point at as `to`, keyed by that other node's serviceName.
 *
 * @param containerizedInstanceKeys Instance keys that actually render a compose fragment (i.e.
 * have their own docker-compose.yml). Edge inference (e.g. config-import-key heuristics matching
 * an env var prefix like INFRA_CDK_* to the `infra-cdk` component) can point at a component that
 * is never containerized -- infra-cdk ships no docker-compose.yml of its own, only a localstack
 * sidecar override, so its graph node's serviceName ("infra-cdk") never exists as a real compose
 * service. depends_on: on a service compose never defines is an invalid-project error. Edges to
 * any target not in this set are dropped rather than emitted as a hard compose dependency.
 *
 * Self-loops (e.to === node.instanceKey) are always dropped regardless of containerizedInstanceKeys.
 * A module's requires_strategies can resolve to its own host component (e.g. a commerce module
 * requiring comms.http.rest, satisfied by the api component it's installed into); infra-graph
 * correctly preserves that as a real edge once module identity collapses to the host instance --
 * covered by an existing infra-graph.test.ts case -- but Docker Compose rejects a service that
 * depends_on itself outright ("dependency cycle detected"), so this consumer must filter it.
 */
export function dependsOnServiceNames(
  graph: InfraGraph,
  node: InfraGraphNode,
  containerizedInstanceKeys?: ReadonlySet<string>,
): string[] {
  const targetInstanceKeys = graph.edges
    .filter((e) => e.from === node.instanceKey && e.to !== node.instanceKey)
    .map((e) => e.to)
    .filter((key) => !containerizedInstanceKeys || containerizedInstanceKeys.has(key));
  const byInstanceKey = new Map(graph.nodes.map((n) => [n.instanceKey, n]));
  const names = targetInstanceKeys
    .map((key) => byInstanceKey.get(key)?.serviceName)
    .filter((name): name is string => Boolean(name));
  // De-dupe: two purposes resolving to the same provider must not produce two identical depends_on lines.
  return Array.from(new Set(names));
}

/**
 * Substitute {serviceName} / {hostPort:<endpoint>} tokens (textually -- this also renames the
 * top-level `services:\n  {serviceName}:` key for free, since it's still just text before any
 * parsing happens) and inject a depends_on block for this instance's resolved strategy dependencies.
 *
 * Requires the template to declare exactly one top-level service, at the same 2-space top-level /
 * 4-space child indentation every compose fragment in this codebase already uses.
 */
export function renderComposeFragment(templateContent: string, node: InfraGraphNode, dependsOnRaw: string[]): string {
  const dependsOn = Array.from(new Set(dependsOnRaw));
  // @intent Normalize CRLF up front: mergeIntoExistingDependsOn does exact-string line
  // comparisons that silently fail on a trailing \r (component templates on Windows checkouts
  // can have CRLF line endings), which previously fell through to inserting a second top-level
  // depends_on: key -- invalid YAML ("mapping key already defined").
  let content = templateContent.replace(/\r\n/g, '\n').replaceAll('{serviceName}', node.serviceName);
  for (const endpoint of node.endpoints) {
    if (endpoint.hostPort !== undefined) {
      content = content.replaceAll(`{hostPort:${endpoint.name}}`, String(endpoint.hostPort));
    }
  }
  content = stripTopLevelThonnasNetwork(content);

  if (dependsOn.length === 0) {
    return content;
  }

  const serviceKeyPattern = new RegExp(`^(  ${escapeRegExp(node.serviceName)}:)\\s*$`, 'm');
  if (!serviceKeyPattern.test(content)) {
    throw new Error(
      `Compose template for "${node.instanceKey}" does not declare a top-level service named ` +
        `"${node.serviceName}" at the expected 2-space indentation after token substitution -- ` +
        'cannot inject depends_on. Templates must use {serviceName} as their sole top-level service key.',
    );
  }

  // @intent A real component's template may already declare its own depends_on (e.g. api-nest's
  // wait-for-mongo-init). YAML forbids duplicate mapping keys -- inserting a second depends_on:
  // unconditionally (the original approach) makes docker compose config hard-fail with "mapping
  // key already defined" for any such component. Merge into the existing block instead.
  const merged = mergeIntoExistingDependsOn(content, node.serviceName, dependsOn);
  if (merged !== null) {
    return merged;
  }

  const dependsOnBlock = `    depends_on:\n${dependsOn.map((name) => `      - ${name}`).join('\n')}\n`;
  return content.replace(serviceKeyPattern, `$1\n${dependsOnBlock}`);
}

/**
 * Find an existing `depends_on:` block (4-space indent) inside the named service's block and add
 * any `newDeps` not already listed, preserving whichever form (plain list vs service->condition
 * map) the template already used. Returns null when the service has no existing depends_on block
 * at all, so the caller falls back to inserting a fresh one.
 */
function mergeIntoExistingDependsOn(content: string, serviceName: string, newDeps: string[]): string | null {
  const lines = content.split('\n');
  const serviceLineIdx = lines.findIndex((l) => l === `  ${serviceName}:`);
  if (serviceLineIdx === -1) return null;

  let dependsOnIdx = -1;
  for (let i = serviceLineIdx + 1; i < lines.length; i++) {
    const line = lines[i];
    if (line.trim() !== '' && /^ {0,2}\S/.test(line)) break; // next sibling/top-level key: service block ended
    if (line === '    depends_on:') {
      dependsOnIdx = i;
      break;
    }
  }
  if (dependsOnIdx === -1) return null;

  let endIdx = dependsOnIdx + 1;
  const existingNames = new Set<string>();
  let isMappingForm = false;
  while (endIdx < lines.length) {
    const line = lines[endIdx];
    const dashMatch = line.match(/^ {6}- (\S+)/);
    const mapMatch = line.match(/^ {6}([A-Za-z0-9_.-]+):\s*$/);
    if (dashMatch) {
      existingNames.add(dashMatch[1]);
      endIdx++;
      continue;
    }
    if (mapMatch) {
      isMappingForm = true;
      existingNames.add(mapMatch[1]);
      endIdx++;
      while (endIdx < lines.length && /^ {8}\S/.test(lines[endIdx])) endIdx++;
      continue;
    }
    break;
  }

  const toAdd = newDeps.filter((name) => !existingNames.has(name));
  if (toAdd.length > 0) {
    const newLines = isMappingForm
      ? toAdd.flatMap((name) => [`      ${name}:`, '        condition: service_started'])
      : toAdd.map((name) => `      - ${name}`);
    lines.splice(endIdx, 0, ...newLines);
  }
  return lines.join('\n');
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// @intent Every component's own standalone docker-compose.yml redeclares a trivial top-level
// `networks: thonnas-network: external: true` block (needed when that file is run on its own,
// outside infra-docker's umbrella compose project). The umbrella file declares the SAME external
// network with its own `name:` override, and Compose refuses to merge two differing definitions
// ("networks.thonnas-network conflicts with imported resource"). Every fragment AND every included
// override file must therefore drop its own copy; service-level `networks:` references stay.
//
// Structural (indentation-aware, line-based) rather than a regex: tolerates comments/blank lines
// anywhere inside the block, CRLF files, any attribute layout under the key, and sibling networks
// (only the `thonnas-network` key is removed). Line-based so `# @intent` comments elsewhere survive.
export function stripTopLevelThonnasNetwork(content: string): string {
  const eol = content.includes('\r\n') ? '\r\n' : '\n';
  const lines = content.split(/\r?\n/);
  const isBlankOrComment = (l: string) => /^\s*(#.*)?$/.test(l);
  const indentOf = (l: string) => l.length - l.trimStart().length;

  const netIdx = lines.findIndex((l) => /^networks:\s*(#.*)?$/.test(l));
  if (netIdx === -1) return content;

  // Block ends at the next non-blank, non-comment line at column 0.
  let end = netIdx + 1;
  while (end < lines.length && (isBlankOrComment(lines[end]) || indentOf(lines[end]) > 0)) end++;

  const body = lines.slice(netIdx + 1, end);
  const childLines = body.filter((l) => !isBlankOrComment(l));
  if (childLines.length === 0) return content;
  const childIndent = Math.min(...childLines.map(indentOf));

  // Group body into children: pending comments/blank lines attach to the key that follows them.
  const groups: { key: string; lines: string[] }[] = [];
  let pending: string[] = [];
  for (const line of body) {
    const m = line.match(/^(\s*)(["']?)([^\s:"']+)\2\s*:/);
    if (isBlankOrComment(line)) {
      pending.push(line);
    } else if (indentOf(line) === childIndent && m) {
      groups.push({ key: m[3], lines: [...pending, line] });
      pending = [];
    } else {
      if (groups.length === 0) return content; // unrecognised layout (e.g. flow style): leave untouched
      groups[groups.length - 1].lines.push(...pending, line);
      pending = [];
    }
  }
  if (!groups.some((g) => g.key === 'thonnas-network')) return content;

  const kept = groups.filter((g) => g.key !== 'thonnas-network');
  const head = lines.slice(0, netIdx);
  const rest = lines.slice(end);
  if (kept.length === 0) {
    // Whole block was only thonnas-network: drop it and the blank lines that framed it.
    while (head.length > 0 && head[head.length - 1].trim() === '') head.pop();
    while (rest.length > 0 && rest[0].trim() === '') rest.shift();
    const joined = rest.length > 0 ? [...head, '', ...rest] : [...head, ''];
    return joined.join(eol);
  }
  return [...head, lines[netIdx], ...kept.flatMap((g) => g.lines), ...pending, ...rest].join(eol);
}

/**
 * @intent FEAT-016 Phase 6: turn an install alias into the upper-case prefix of its host-port variables
 * (`custom-name-1` -> `CUSTOM_NAME_1`). Deterministic, matches ^[A-Z][A-Z0-9_]*$, and a name that starts with
 * a digit gets an `I_` prefix so the variable stays a valid name. Two aliases can still derive the same prefix
 * (`api-1` and `api_1`); the build reports that (see findDerivedNameCollisions).
 */
export function deriveInstallVarPrefix(alias: string): string {
  const slug = alias
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (slug === '') return 'I';
  return /^[0-9]/.test(slug) ? `I_${slug}` : slug;
}

/** One host-port variable of an aliased install, renamed from the template's variable. */
export interface DerivedPort {
  originalVar: string;
  newVar: string;
  templateDefault: number;
  hostPort: number;
  containerPort: number;
  /** `graph` when an infra-graph endpoint on the same container port gave the default; `fallback` otherwise */
  source: 'graph' | 'fallback';
}

/**
 * @intent FEAT-016 Phase 6: give an aliased install its own host-port variables. Every `${VAR:-n}:c` mapping gets
 * the variable `<PREFIX>_<VAR>` and a default taken from the infra-graph endpoint with the same container port,
 * or else the next number above the template default that nobody else uses. Every use of the variable in the
 * fragment is renamed, so `environment:` entries that read the same variable stay in step with the port.
 * Unaliased installs are returned unchanged (the first install keeps today's names). `known` carries the
 * variables already derived for this install from its other compose files, so main, override and devtools agree.
 *
 * @param taken Host ports no new default may use (every other install's defaults and the proxy port)
 * @returns the rewritten content and every derived port of the install (the known ones plus new ones)
 */
export function deriveInstallPorts(
  content: string,
  node: InfraGraphNode,
  taken: ReadonlySet<number>,
  known: ReadonlyMap<string, DerivedPort> = new Map(),
): { content: string; ports: DerivedPort[] } {
  if (!node.alias) return { content, ports: [...known.values()] };
  const prefix = deriveInstallVarPrefix(node.alias);
  const used = new Set<number>(taken);
  for (const port of known.values()) used.add(port.hostPort);
  const ports = new Map(known);

  for (const mapping of extractPublishedPorts(content)) {
    if (mapping.envVar === null || ports.has(mapping.envVar)) continue;
    const endpoint = node.endpoints.find(
      (e) => e.containerPort === mapping.containerPort && e.hostPort !== undefined && !used.has(e.hostPort),
    );
    let hostPort: number;
    let source: DerivedPort['source'];
    if (endpoint?.hostPort !== undefined) {
      hostPort = endpoint.hostPort;
      source = 'graph';
    } else {
      hostPort = mapping.defaultHostPort + 1;
      while (used.has(hostPort)) hostPort++;
      if (hostPort > 65535) {
        throw new Error(
          `No free host port above ${mapping.defaultHostPort} for ${mapping.envVar} of install "${node.instanceKey}". ` +
            'Lower the template default or give the endpoint a publish range in thonnas-infra.json.',
        );
      }
      source = 'fallback';
    }
    used.add(hostPort);
    ports.set(mapping.envVar, {
      originalVar: mapping.envVar,
      newVar: `${prefix}_${mapping.envVar}`,
      templateDefault: mapping.defaultHostPort,
      hostPort,
      containerPort: mapping.containerPort,
      source,
    });
  }

  let out = content;
  for (const port of ports.values()) {
    const name = escapeRegExp(port.originalVar);
    out = out
      .replace(new RegExp(`\\$\\{${name}:-${port.templateDefault}\\}`, 'g'), `\${${port.newVar}:-${port.hostPort}}`)
      .replace(new RegExp(`\\$\\{${name}(?![A-Za-z0-9_])`, 'g'), `\${${port.newVar}`)
      .replace(new RegExp(`\\$${name}(?![A-Za-z0-9_{])`, 'g'), `$${port.newVar}`);
  }
  return { content: out, ports: [...ports.values()] };
}

/**
 * Map every discovered entry's instanceKey to its graph-resolved, alias-safe serviceName.
 * Shared by both the internal compose-topology path (e2e-build.ts) and the external/
 * reverse-proxy path (compose-discovery.ts, reverse-proxy.ts) -- one resolution, not two
 * independently-alias-blind ones.
 */
export function serviceNameByInstanceKey(graph: InfraGraph): Map<string, string> {
  return new Map(graph.nodes.map((n) => [n.instanceKey, n.serviceName]));
}

export interface GraphDiscoveryEntry {
  componentKey: string;
  instanceKey: string;
}

/**
 * Match each discovered component entry to its infra-graph node. Throws when a discovered
 * component has no matching node (a stale graph -- fail closed, same contract as every other
 * FEAT-011 read-only consumer, rather than silently falling back to the pre-graph raw-include
 * behavior for just that one component).
 */
export function matchEntriesToNodes<T extends GraphDiscoveryEntry>(
  entries: T[],
  graph: InfraGraph,
): { entry: T; node: InfraGraphNode }[] {
  const nodesByInstanceKey = new Map(graph.nodes.map((n) => [n.instanceKey, n]));
  return entries.map((entry) => {
    const node = nodesByInstanceKey.get(entry.instanceKey);
    if (!node) {
      throw new Error(
        `No infra-graph node found for "${entry.instanceKey}" (${entry.componentKey}). The graph is stale -- ` +
          `re-run "thonnas infra graph --env ${graph.env}" after installing/removing components.`,
      );
    }
    return { entry, node };
  });
}

