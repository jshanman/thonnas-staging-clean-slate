import type { PackageType } from './types';

export type InstallPlanPhase = PackageType;

export interface InstallPlanOrderNode {
  name: string;
  version: string;
  packageType?: PackageType | string;
  dependencies?: Record<string, string>;
  resolvedOneOf?: Record<string, string>;
}

// @intent Keep the global install invariant explicit and easy to audit.
const INSTALL_PLAN_PHASES: InstallPlanPhase[] = ['lib', 'component', 'module'];

function toNodeKey(node: InstallPlanOrderNode): string {
  return `${node.name}@${node.version}`;
}

function normalizePackageType(packageType?: PackageType | string): InstallPlanPhase {
  if (packageType === 'lib' || packageType === 'module') {
    return packageType;
  }
  return 'component';
}

function insertByBaseline(
  ready: string[],
  nodeKey: string,
  baselineIndex: Map<string, number>,
): void {
  ready.push(nodeKey);
  ready.sort((left, right) => {
    const leftIndex = baselineIndex.get(left) ?? Number.MAX_SAFE_INTEGER;
    const rightIndex = baselineIndex.get(right) ?? Number.MAX_SAFE_INTEGER;
    if (leftIndex !== rightIndex) {
      return leftIndex - rightIndex;
    }
    return left.localeCompare(right);
  });
}

function pickDependencyKey(
  dependencyName: string,
  phase: InstallPlanPhase,
  dependencyKeysByName: Map<string, string[]>,
  nodeByKey: Map<string, InstallPlanOrderNode>,
): string | undefined {
  const matchingKeys = dependencyKeysByName.get(dependencyName);
  if (!matchingKeys || matchingKeys.length === 0) {
    return undefined;
  }

  const samePhaseKey = matchingKeys.find((candidateKey) => {
    const candidate = nodeByKey.get(candidateKey);
    return candidate && normalizePackageType(candidate.packageType) === phase;
  });
  if (samePhaseKey) {
    return samePhaseKey;
  }

  return matchingKeys[0];
}

// @intent Reorder mixed install plans by phase while keeping stable tie breaks.
export function computeInstallPlanOrder<T extends InstallPlanOrderNode>(nodes: T[]): T[] {
  if (nodes.length <= 1) {
    return [...nodes];
  }

  const baselineIndex = new Map<string, number>();
  const nodeByKey = new Map<string, T>();
  const dependencyKeysByName = new Map<string, string[]>();

  for (let index = 0; index < nodes.length; index++) {
    const node = nodes[index];
    const nodeKey = toNodeKey(node);
    baselineIndex.set(nodeKey, index);
    nodeByKey.set(nodeKey, node);
    const existingKeys = dependencyKeysByName.get(node.name) ?? [];
    existingKeys.push(nodeKey);
    dependencyKeysByName.set(node.name, existingKeys);
  }

  const orderedKeys: string[] = [];

  // @intent Respect declared edges within each phase without pulling modules ahead of components.
  // Unsupported component -> module dependencies therefore stay invalid in practice: the
  // component phase still completes before any module patching begins.
  for (const phase of INSTALL_PLAN_PHASES) {
    const phaseNodes = nodes.filter((node) => normalizePackageType(node.packageType) === phase);
    const phaseKeys = phaseNodes.map((node) => toNodeKey(node));
    const phaseKeySet = new Set(phaseKeys);
    const indegree = new Map<string, number>();
    const dependents = new Map<string, string[]>();

    for (const phaseKey of phaseKeys) {
      indegree.set(phaseKey, 0);
      dependents.set(phaseKey, []);
    }

    for (const node of phaseNodes) {
      const nodeKey = toNodeKey(node);
      const dependencyNames = new Set<string>([
        ...Object.keys(node.dependencies ?? {}),
        ...Object.values(node.resolvedOneOf ?? {}),
      ]);

      for (const dependencyName of dependencyNames) {
        const dependencyKey = pickDependencyKey(dependencyName, phase, dependencyKeysByName, nodeByKey);
        if (!dependencyKey || !phaseKeySet.has(dependencyKey)) {
          continue;
        }
        dependents.get(dependencyKey)?.push(nodeKey);
        indegree.set(nodeKey, (indegree.get(nodeKey) ?? 0) + 1);
      }
    }

    const ready: string[] = [];
    for (const phaseKey of phaseKeys) {
      if ((indegree.get(phaseKey) ?? 0) === 0) {
        insertByBaseline(ready, phaseKey, baselineIndex);
      }
    }

    const phaseOrder: string[] = [];
    while (ready.length > 0) {
      const nextKey = ready.shift()!;
      phaseOrder.push(nextKey);
      for (const dependentKey of dependents.get(nextKey) ?? []) {
        const nextIndegree = (indegree.get(dependentKey) ?? 0) - 1;
        indegree.set(dependentKey, nextIndegree);
        if (nextIndegree === 0) {
          insertByBaseline(ready, dependentKey, baselineIndex);
        }
      }
    }

    if (phaseOrder.length !== phaseKeys.length) {
      const remaining = phaseKeys
        .filter((phaseKey) => !phaseOrder.includes(phaseKey))
        .map((phaseKey) => nodeByKey.get(phaseKey))
        .filter((node): node is T => Boolean(node))
        .map((node) => `${node.name}@${node.version}`)
        .join(', ');
      throw new Error(`Circular dependency detected within ${phase} install phase: ${remaining}`);
    }

    orderedKeys.push(...phaseOrder);
  }

  return orderedKeys
    .map((nodeKey) => nodeByKey.get(nodeKey))
    .filter((node): node is T => Boolean(node));
}

