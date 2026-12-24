/**
 * Shared install dependency graph resolution.
 *
 * Reads dependencies only from thonnas-package.json root fields
 * (`dependencies`, `dependencies-one-of`) — never from `thonnas.*`.
 *
 * One package name resolves to one version: requested specs are intersected
 * and the highest published version that satisfies every spec is chosen.
 */

import { Logger } from './logger';
import type { LoadedPackage, PackageLoader } from './package-loader';
import {
  filterDependenciesForPackageType,
  filterOneOfDependenciesForPackageType,
  getLoadedPackageType,
} from './package-dependency-policy';
import {
  buildOneOfChoices,
  normalizeOneOfDependenciesRecord,
  type OneOfChoice,
} from './one-of-dependencies';
import {
  listModuleHostComponentKeys,
  readSelectedHostNestedManifest,
} from './module-nested-manifest';
import type { PackageType } from './types';
import type { VersionResolver } from './version-resolver';
import {
  unifyVersionSpecs,
  type VersionSpecRequest,
} from './version-spec-unifier';

export { VersionConflictError } from './version-spec-unifier';
export type { VersionSpecRequest } from './version-spec-unifier';

export interface InstallDependencyNode {
  name: string;
  version: string;
  packageType: PackageType;
  dependencies?: Record<string, string>;
  'dependencies-one-of'?: Record<string, string[]>;
  depth: number;
  oneOfChoices?: OneOfChoice[];
  resolvedOneOf?: Record<string, string>;
}

export interface InstallGraphRoot {
  name: string;
  versionRange: string;
}

/**
 * Hook for paid packages: their tarball is refused until paid, so a node whose dependencies can be
 * read from version metadata is built without downloading it (AC-61.1, AC-61.3).
 */
export interface PaidGraphHooks {
  /**
   * Dependencies of a paid package, read from the registry's version metadata. Returns null for any
   * package that must be loaded normally (free, revenue-share, unsupported model, or a paid package
   * whose tarball is already in the cache). Throws when a paid package has no readable metadata:
   * never a partial order.
   */
  resolveWithoutTarball(
    name: string,
    version: string,
  ): Promise<{ dependencies: Record<string, string>; packageType?: string } | null>;
}

export interface ResolveInstallDependencyGraphOptions {
  packageLoader: PackageLoader;
  versionResolver: VersionResolver;
  depth?: number;
  state?: InstallGraphResolveState;
  paidGraph?: PaidGraphHooks;
}

/** Last-resort cap so a missed visited set cannot hang CI. */
export const MAX_INSTALL_GRAPH_DEPTH = 32;

/** Cap worklist steps so version invalidation cannot spin. */
export const MAX_INSTALL_GRAPH_WORKLIST_STEPS = 1024;

export class CircularInstallDependencyError extends Error {
  readonly cycle: string[];

  constructor(cycle: string[]) {
    super(`Circular dependency: ${cycle.join(' → ')}`);
    this.name = 'CircularInstallDependencyError';
    this.cycle = cycle;
  }
}

export class InstallGraphDepthExceededError extends Error {
  constructor(maxDepth: number, path: string[]) {
    super(
      `Install dependency graph exceeded maximum depth of ${maxDepth} (possible cycle). Path: ${path.join(' → ')}`,
    );
    this.name = 'InstallGraphDepthExceededError';
  }
}

interface InstallGraphQueueItem {
  name: string;
  range: string;
  requiredBy: string;
  depth: number;
  path: string[];
}

interface ChosenPackage {
  version: string;
  /** Absent for a paid package resolved from version metadata (its tarball was not downloaded). */
  loaded?: LoadedPackage;
  node: InstallDependencyNode;
  depth: number;
}

export interface InstallGraphResolveState {
  constraints: Map<string, VersionSpecRequest[]>;
  chosen: Map<string, ChosenPackage>;
}

// @intent Create a constraint session so multi-root and one-of walks share versions
export function createInstallGraphState(): InstallGraphResolveState {
  return {
    constraints: new Map(),
    chosen: new Map(),
  };
}

// @intent Normalize package_type so install planners share one phase contract
export function normalizeInstallPackageType(packageType: string): PackageType {
  if (packageType === 'lib' || packageType === 'module') {
    return packageType;
  }
  return 'component';
}

// @intent Read install graph fields only from thonnas-package.json root
export function readRootPackageDependencyFields(thonnasPackage: {
  dependencies?: Record<string, string>;
  'dependencies-one-of'?: unknown;
}): {
  rawDeps: Record<string, string>;
  rawOneOfDeps: Record<string, unknown>;
} {
  const rawDeps = (thonnasPackage.dependencies || {}) as Record<string, string>;
  const rawOneOf = thonnasPackage['dependencies-one-of'];
  const rawOneOfDeps =
    rawOneOf && typeof rawOneOf === 'object' && !Array.isArray(rawOneOf)
      ? (rawOneOf as Record<string, unknown>)
      : {};
  return { rawDeps, rawOneOfDeps };
}

// @intent Keep one node per package name, last write winning only when versions already match
export function dedupeInstallGraphByName(nodes: InstallDependencyNode[]): InstallDependencyNode[] {
  const byName = new Map<string, InstallDependencyNode>();
  const order: string[] = [];
  for (const node of nodes) {
    const existing = byName.get(node.name);
    if (!existing) {
      order.push(node.name);
      byName.set(node.name, node);
      continue;
    }
    byName.set(node.name, {
      ...node,
      depth: Math.min(existing.depth, node.depth),
    });
  }
  return order.map((name) => byName.get(name)!);
}

// @intent Merge a subgraph into the plan by name so a unified version replaces the prior copy
export function mergeInstallGraphByName(
  nodes: InstallDependencyNode[],
  incoming: InstallDependencyNode[],
  insertBefore?: InstallDependencyNode,
): void {
  const toInsert: InstallDependencyNode[] = [];
  for (const addition of incoming) {
    const index = nodes.findIndex((candidate) => candidate.name === addition.name);
    if (index >= 0) {
      const existing = nodes[index];
      if (existing.version !== addition.version || existing.depth > addition.depth) {
        nodes[index] = {
          ...addition,
          depth: Math.min(existing.depth, addition.depth),
          resolvedOneOf: addition.resolvedOneOf ?? existing.resolvedOneOf,
        };
      }
    } else {
      toInsert.push(addition);
    }
  }
  if (toInsert.length === 0) {
    return;
  }
  const insertIndex = insertBefore ? nodes.indexOf(insertBefore) : -1;
  const targetIndex = insertIndex >= 0 ? insertIndex : nodes.length;
  nodes.splice(targetIndex, 0, ...toInsert);
}

// @intent Resolve DFS install graph using root-only dependency fields
export async function resolveInstallDependencyGraph(
  name: string,
  versionRange: string,
  options: ResolveInstallDependencyGraphOptions,
): Promise<InstallDependencyNode[]> {
  return resolveInstallDependencyGraphs([{ name, versionRange }], options);
}

// @intent Resolve many roots against one shared constraint set so names unify
export async function resolveInstallDependencyGraphs(
  roots: InstallGraphRoot[],
  options: ResolveInstallDependencyGraphOptions,
): Promise<InstallDependencyNode[]> {
  const state = options.state ?? createInstallGraphState();
  const rootDepth = options.depth ?? 0;
  await ingestInstallGraphRoots(roots, { ...options, depth: rootDepth }, state);
  return materializeInstallGraph(
    roots.map((root) => root.name),
    state,
    rootDepth,
  );
}

export interface ResolveNestedModuleHostDependenciesOptions {
  packageLoader: PackageLoader;
  versionResolver: VersionResolver;
  state?: InstallGraphResolveState;
  filterAlreadyInstalled?: (nodes: InstallDependencyNode[]) => Promise<InstallDependencyNode[]>;
  paidGraph?: PaidGraphHooks;
}

// @intent Pull a selected host's nested thonnas-package.json deps into the same install graph.
// A module's own thonnas-package.json root `dependencies` field only ever carries its universal,
// cross-host deps (often empty) -- its real, per-host deps (e.g. tm-user-count needing
// worker-manager-temporal only when api-go is the host) live in component-manifests.json, keyed
// by host component key, and are invisible to resolveInstallDependencyGraphs above by design (see
// module-package-generator.ts's writeComponentManifestsIndex comment). Callers must run this after
// whatever already-installed/selected host components are known (e.g. after one-of resolution) so
// a first-time one-of-picked host is counted as "available" before this looks for its nested
// manifest entry. Ported out of commands/module/install.ts's resolveNestedHostDependencies so the
// aggregate `thonnas install` command (commands/install.ts) can share the same logic instead of
// silently skipping it.
export async function resolveNestedModuleHostDependencies(
  nodes: InstallDependencyNode[],
  availableHostKeys: Set<string>,
  options: ResolveNestedModuleHostDependenciesOptions,
): Promise<void> {
  for (const node of nodes) {
    if (node.packageType !== 'module') {
      continue;
    }

    // A paid package that is not downloaded yet cannot show its nested manifest; it is read after
    // payment, when the command re-checks the real manifest and resolves again.
    if (options.paidGraph && (await options.paidGraph.resolveWithoutTarball(node.name, node.version))) {
      continue;
    }
    const loaded = await options.packageLoader.loadPackage(node.name, node.version);
    if (loaded.thonnasPackage.thonnas?.package_type === 'lib') {
      continue;
    }

    const hostKeys = await listModuleHostComponentKeys(loaded);
    const selectedHosts = hostKeys.filter((key) => availableHostKeys.has(key));

    for (const hostKey of selectedHosts) {
      const nested = await readSelectedHostNestedManifest(loaded, hostKey);
      if (!nested || Object.keys(nested.dependencies).length === 0) {
        continue;
      }

      Logger.verbose(
        `${node.name}@${node.version}: pulling ${Object.keys(nested.dependencies).length} ` +
          `dependenc(y/ies) declared by its ${hostKey} nested manifest`,
      );

      const roots = Object.entries(nested.dependencies).map(([depName, versionRange]) => ({
        name: depName,
        versionRange,
      }));
      const subgraph = await resolveInstallDependencyGraphs(roots, {
        packageLoader: options.packageLoader,
        versionResolver: options.versionResolver,
        depth: node.depth + 1,
        state: options.state,
        paidGraph: options.paidGraph,
      });
      const filtered = options.filterAlreadyInstalled
        ? await options.filterAlreadyInstalled(subgraph)
        : subgraph;
      mergeInstallGraphByName(nodes, filtered, node);
    }
  }
}

// @intent Collect constraints, pick one compatible version per name, then walk deps
async function ingestInstallGraphRoots(
  roots: InstallGraphRoot[],
  options: ResolveInstallDependencyGraphOptions,
  state: InstallGraphResolveState,
): Promise<void> {
  const queue: InstallGraphQueueItem[] = roots.map((root) => ({
    name: root.name,
    range: root.versionRange,
    requiredBy: 'root',
    depth: options.depth ?? 0,
    path: [root.name],
  }));

  let steps = 0;
  while (queue.length > 0) {
    if (++steps > MAX_INSTALL_GRAPH_WORKLIST_STEPS) {
      throw new InstallGraphDepthExceededError(
        MAX_INSTALL_GRAPH_DEPTH,
        queue[0]?.path ?? [],
      );
    }

    const item = queue.shift()!;
    if (item.depth >= MAX_INSTALL_GRAPH_DEPTH) {
      throw new InstallGraphDepthExceededError(MAX_INSTALL_GRAPH_DEPTH, item.path);
    }

    addConstraint(state.constraints, item.name, item.range, item.requiredBy);
    const requests = state.constraints.get(item.name) ?? [];
    const unified = unifyVersionSpecs(item.name, requests);
    const version = await options.versionResolver.resolveVersion(item.name, unified);
    Logger.verbose(`Resolved ${item.name}@${unified} → ${version} (from ${formatRequests(requests)})`);

    const existing = state.chosen.get(item.name);
    if (existing && existing.version === version) {
      if (item.depth < existing.depth) {
        existing.depth = item.depth;
        existing.node.depth = item.depth;
      }
      continue;
    }

    if (existing && existing.version !== version) {
      requeueAfterParentVersionChange(state, queue, item.name, item.depth);
    }

    // @intent A paid package is resolved from version metadata: its tarball is refused until paid
    const fromMetadata = options.paidGraph ? await options.paidGraph.resolveWithoutTarball(item.name, version) : null;
    let loaded: LoadedPackage | undefined;
    let node: InstallDependencyNode;
    if (fromMetadata) {
      node = {
        name: item.name,
        version,
        packageType: normalizeInstallPackageType(fromMetadata.packageType ?? 'component'),
        dependencies: fromMetadata.dependencies,
        'dependencies-one-of': {},
        depth: item.depth,
      };
    } else {
      loaded = await options.packageLoader.loadPackage(item.name, version);
      node = await buildInstallDependencyNode(item.name, version, loaded, item.depth, options);
    }
    state.chosen.set(item.name, { version, loaded, node, depth: item.depth });

    for (const [depName, depRange] of Object.entries(node.dependencies ?? {})) {
      queue.push({
        name: depName,
        range: depRange,
        requiredBy: item.name,
        depth: item.depth + 1,
        path: [...item.path, depName],
      });
    }
  }
}

// @intent Drop outgoing constraints from a package whose chosen version changed
function requeueAfterParentVersionChange(
  state: InstallGraphResolveState,
  queue: InstallGraphQueueItem[],
  parentName: string,
  parentDepth: number,
): void {
  const affected = removeConstraintsFrom(state.constraints, parentName);
  for (const pkg of affected) {
    const remaining = state.constraints.get(pkg);
    if (!remaining || remaining.length === 0) {
      state.chosen.delete(pkg);
      continue;
    }
    const chosen = state.chosen.get(pkg);
    queue.push({
      name: pkg,
      range: remaining[0].range,
      requiredBy: remaining[0].requiredBy,
      depth: chosen?.depth ?? parentDepth + 1,
      path: [pkg],
    });
  }
}

// @intent Record a version request once per (package, parent, range)
function addConstraint(
  constraints: Map<string, VersionSpecRequest[]>,
  name: string,
  range: string,
  requiredBy: string,
): void {
  const requests = constraints.get(name) ?? [];
  if (requests.some((request) => request.range === range && request.requiredBy === requiredBy)) {
    constraints.set(name, requests);
    return;
  }
  requests.push({ range, requiredBy });
  constraints.set(name, requests);
}

// @intent Remove edges contributed by a parent whose manifest just changed
function removeConstraintsFrom(
  constraints: Map<string, VersionSpecRequest[]>,
  parentName: string,
): string[] {
  const affected: string[] = [];
  for (const [pkg, requests] of [...constraints.entries()]) {
    const next = requests.filter((request) => request.requiredBy !== parentName);
    if (next.length === requests.length) {
      continue;
    }
    affected.push(pkg);
    if (next.length === 0) {
      constraints.delete(pkg);
    } else {
      constraints.set(pkg, next);
    }
  }
  return affected;
}

function formatRequests(requests: VersionSpecRequest[]): string {
  return requests.map((request) => `${request.range} via ${request.requiredBy}`).join(', ');
}

// @intent Emit one node per name, dependencies first, using the unified chosen versions
function materializeInstallGraph(
  rootNames: string[],
  state: InstallGraphResolveState,
  rootDepth: number,
): InstallDependencyNode[] {
  const emitted = new Set<string>();
  const visiting: string[] = [];
  const result: InstallDependencyNode[] = [];

  const visit = (name: string, depth: number): void => {
    if (emitted.has(name)) {
      return;
    }
    if (depth >= MAX_INSTALL_GRAPH_DEPTH) {
      throw new InstallGraphDepthExceededError(MAX_INSTALL_GRAPH_DEPTH, [
        ...visiting.map((entry) => {
          const chosen = state.chosen.get(entry);
          return chosen ? `${entry}@${chosen.version}` : entry;
        }),
        name,
      ]);
    }
    const cycleStart = visiting.indexOf(name);
    if (cycleStart >= 0) {
      const cycle = [...visiting.slice(cycleStart), name].map((entry) => {
        const chosen = state.chosen.get(entry);
        return chosen ? `${entry}@${chosen.version}` : entry;
      });
      throw new CircularInstallDependencyError(cycle);
    }

    const chosen = state.chosen.get(name);
    if (!chosen) {
      throw new Error(`Install graph is missing a chosen version for ${name}`);
    }

    visiting.push(name);
    try {
      for (const depName of Object.keys(chosen.node.dependencies ?? {})) {
        visit(depName, depth + 1);
      }
    } finally {
      visiting.pop();
    }

    if (!emitted.has(name)) {
      emitted.add(name);
      result.push({
        ...chosen.node,
        depth: Math.min(chosen.depth, depth),
      });
    }
  };

  for (const rootName of rootNames) {
    visit(rootName, rootDepth);
  }
  return result;
}

// @intent Build one install node from a loaded package using root-only deps
async function buildInstallDependencyNode(
  name: string,
  version: string,
  loaded: LoadedPackage,
  depth: number,
  options: ResolveInstallDependencyGraphOptions,
): Promise<InstallDependencyNode> {
  const { rawDeps, rawOneOfDeps } = readRootPackageDependencyFields(loaded.thonnasPackage);
  const deps = await filterDependenciesForPackageType(
    loaded,
    rawDeps,
    options.packageLoader,
    options.versionResolver,
  );
  const packageType = normalizeInstallPackageType(getLoadedPackageType(loaded));
  const oneOfDeps = filterOneOfDependenciesForPackageType(
    loaded,
    normalizeOneOfDependenciesRecord(rawOneOfDeps),
  );
  const oneOfChoices = buildOneOfChoices(rawOneOfDeps);

  return {
    // Keep requested identity so multi-root plans do not collapse when loaders return stubs
    name,
    version,
    packageType,
    dependencies: deps,
    'dependencies-one-of': oneOfDeps,
    depth,
    oneOfChoices: oneOfChoices.length > 0 ? oneOfChoices : undefined,
  };
}

