import fs from 'node:fs';
import path from 'node:path';
import { canonicalEnvName } from '../../lib/canonical-env';
import type { ReleaseTarget } from './target';

type StrategySlot = { key?: string; extras?: Record<string, unknown> };

// @intent Resolve package dir and runtime strategy key from thonnas-infra.json

export function findTargetDirectory(repoRoot: string, target: ReleaseTarget): string {
  if (target.kind === 'component') {
    const dir = path.join(repoRoot, 'components', target.key);
    if (fs.existsSync(path.join(dir, 'thonnas-package.json'))) return dir;
    throw new Error(`Component "${target.key}" not found under components/.`);
  }
  if (target.kind === 'lib') {
    const dir = path.join(repoRoot, '.thonnas', 'libs', target.key);
    if (fs.existsSync(path.join(dir, 'thonnas-package.json'))) return dir;
    throw new Error(`Lib "${target.key}" not found under .thonnas/libs/.`);
  }
  const componentsDir = path.join(repoRoot, 'components');
  if (fs.existsSync(componentsDir)) {
    for (const name of fs.readdirSync(componentsDir)) {
      const dir = path.join(componentsDir, name, 'modules', target.key);
      if (fs.existsSync(path.join(dir, 'thonnas-package.json'))) return dir;
    }
  }
  throw new Error(`Module "${target.key}" not found under components/*/modules/.`);
}

export function resolveRuntimeStrategyKey(packageDir: string, env: string): string | undefined {
  const infraPath = path.join(packageDir, 'thonnas-infra.json');
  if (!fs.existsSync(infraPath)) return undefined;
  const doc = JSON.parse(fs.readFileSync(infraPath, 'utf8')) as Record<string, unknown>;
  const envKey = canonicalEnvName(env);
  const envBlock = (doc[envKey] ?? (doc.environments as Record<string, unknown> | undefined)?.[envKey]) as
    | Record<string, unknown>
    | undefined;
  const defaultBlock = (doc.default ?? doc) as Record<string, unknown>;
  const merged = mergeStrategyMaps(defaultBlock, envBlock);
  if (Object.keys(merged).length > 0) {
    return pickStrategyKey(merged);
  }
  return pickStrategyKey(strategyMap(envBlock) ?? {}) ?? pickStrategyKey(strategyMap(defaultBlock) ?? {});
}

function strategyMap(block: unknown): Record<string, StrategySlot> | undefined {
  if (!block || typeof block !== 'object') return undefined;
  const strategies = (block as { strategies?: Record<string, StrategySlot> }).strategies;
  return strategies && typeof strategies === 'object' ? strategies : undefined;
}

// @intent Merge default+env slots so staging website.static is not shadowed by default simple-vm
function mergeStrategyMaps(
  defaultBlock: Record<string, unknown> | undefined,
  envBlock: Record<string, unknown> | undefined,
): Record<string, StrategySlot> {
  const base = strategyMap(defaultBlock) ?? {};
  const overlay = strategyMap(envBlock) ?? {};
  const keys = new Set([...Object.keys(base), ...Object.keys(overlay)]);
  const merged: Record<string, StrategySlot> = {};
  for (const key of keys) {
    const fromBase = base[key];
    const fromEnv = overlay[key];
    if (fromBase && fromEnv) {
      merged[key] = {
        key: fromEnv.key ?? fromBase.key,
        extras: { ...(fromBase.extras ?? {}), ...(fromEnv.extras ?? {}) },
      };
    } else {
      merged[key] = (fromEnv ?? fromBase) as StrategySlot;
    }
  }
  return merged;
}

// @intent Prefer website.static over default simple-vm when both exist (same order as infra-cdk)
function pickStrategyKey(strategies: Record<string, StrategySlot>): string | undefined {
  const slots = Object.values(strategies).filter((slot): slot is StrategySlot => Boolean(slot));
  const order = [
    slots.find((slot) => slot.key === 'infra.website.static'),
    slots.find((slot) => slot.key === 'infra.api.storage-temp-url'),
    slots.find((slot) => slot.key === 'infra.artifact.deploy'),
    slots.find((slot) => slot.key === 'infra.container.managed-host'),
    slots.find((slot) => slot.key === 'infra.container.simple-vm'),
    // FEAT-010 phase 5b: a scheduler component releases its Lambda through the same lambda-alias binding
    slots.find((slot) => slot.key === 'infra.scheduled-job'),
    strategies.staticSite,
    strategies.runtime,
  ];
  for (const slot of order) {
    if (typeof slot?.key === 'string' && slot.key) return slot.key;
  }
  return undefined;
}

