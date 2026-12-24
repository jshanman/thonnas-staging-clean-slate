import fs from 'node:fs';
import path from 'node:path';

// @intent Detect which managed-strategy kinds have at least one component declaring
// releaseCommand/seedCommand/rollbackCommand, so the release runner is only added as an
// ecsPeers entry on the specific to-ECS edges that actually declared a command (Section 26.3:
// "no broader" than each binding's own existing SG) -- not blanket-added to every edge just
// because the release runner exists somewhere in the project.

export type ManagedStrategyKind = 'relational' | 'document' | 'cache';

const STRATEGY_KEY_TO_KIND: Record<string, ManagedStrategyKind> = {
  'infra.db.relational': 'relational',
  'infra.db.document': 'document',
  'infra.cache.keyvalue': 'cache',
};

type StrategySlot = { key?: string; extras?: Record<string, unknown> };

function readStrategySlots(infraPath: string, env: string): StrategySlot[] {
  if (!fs.existsSync(infraPath)) return [];
  let doc: Record<string, unknown>;
  try {
    doc = JSON.parse(fs.readFileSync(infraPath, 'utf8')) as Record<string, unknown>;
  } catch {
    return [];
  }
  const envKey = env === 'prod' ? 'production' : env;
  const envBlock = (doc[envKey] ?? (doc.environments as Record<string, unknown> | undefined)?.[envKey]) as
    | Record<string, unknown>
    | undefined;
  const defaultBlock = (doc.default ?? doc) as Record<string, unknown>;
  const fromBlock = (block: Record<string, unknown> | undefined): StrategySlot[] => {
    const strategies = block?.strategies as Record<string, StrategySlot> | undefined;
    if (!strategies || typeof strategies !== 'object') return [];
    return Object.values(strategies).filter((slot): slot is StrategySlot => Boolean(slot));
  };
  return [...fromBlock(defaultBlock), ...fromBlock(envBlock)];
}

function hasAnyCommand(extras: Record<string, unknown> | undefined): boolean {
  if (!extras) return false;
  return (
    typeof extras.releaseCommand === 'string' ||
    typeof extras.seedCommand === 'string' ||
    typeof extras.rollbackCommand === 'string'
  );
}

// @intent Scan every components/*/thonnas-infra.json (mirrors load-target.ts's own simple
// file-read approach -- deliberately not threaded through the apply-time ResolvedCloudComponent
// pipeline, which never needed these release-time-only fields and would require re-plumbing
// resolve-strategies.ts for a concern it has no other reason to carry).
export function detectDeclaredManagedKinds(projectRoot: string, env: string): Set<ManagedStrategyKind> {
  const kinds = new Set<ManagedStrategyKind>();
  const componentsDir = path.join(projectRoot, 'components');
  if (!fs.existsSync(componentsDir)) return kinds;
  for (const name of fs.readdirSync(componentsDir)) {
    const infraPath = path.join(componentsDir, name, 'thonnas-infra.json');
    for (const slot of readStrategySlots(infraPath, env)) {
      const kind = slot.key ? STRATEGY_KEY_TO_KIND[slot.key] : undefined;
      if (kind && hasAnyCommand(slot.extras)) kinds.add(kind);
    }
  }
  return kinds;
}

