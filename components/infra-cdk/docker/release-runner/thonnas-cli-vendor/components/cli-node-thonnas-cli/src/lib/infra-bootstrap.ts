import { promises as fs } from 'node:fs';
import path from 'node:path';

const BOOTSTRAP_KEY = 'infra.bootstrap';
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'coverage', 'generated', '.thonnas-cache']);

export interface InfraBootstrapEntry {
  packageDir: string;
  infraFile: string;
  priority: number;
  command: string;
  applyStrategies: string[];
}

type JsonRecord = Record<string, unknown>;

const isRecord = (value: unknown): value is JsonRecord =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

// @intent Parse comma-separated strategy keys for filtered infra plan/apply/destroy
export function parseStrategyFilter(raw?: string | string[]): string[] | undefined {
  if (raw == null) return undefined;
  const parts = Array.isArray(raw) ? raw : raw.split(',');
  const keys = [...new Set(parts.map((part) => part.trim()).filter(Boolean))];
  return keys.length ? keys : undefined;
}

// @intent Union applyStrategies in priority order without duplicates
export function unionApplyStrategies(entries: InfraBootstrapEntry[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const entry of entries) {
    for (const key of entry.applyStrategies) {
      if (!seen.has(key)) {
        seen.add(key);
        out.push(key);
      }
    }
  }
  return out;
}

export function sortBootstrapEntries(entries: InfraBootstrapEntry[]): InfraBootstrapEntry[] {
  return [...entries].sort((a, b) => {
    if (a.priority !== b.priority) return a.priority - b.priority;
    return a.packageDir.localeCompare(b.packageDir);
  });
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0).map((item) => item.trim());
}

function mergeRequirement(base: JsonRecord | undefined, overlay: JsonRecord | undefined): JsonRecord | undefined {
  if (!base && !overlay) return undefined;
  const extrasBase = isRecord(base?.extras) ? base!.extras : {};
  const extrasOverlay = isRecord(overlay?.extras) ? overlay!.extras : {};
  return {
    ...(base ?? {}),
    ...(overlay ?? {}),
    extras: { ...extrasBase, ...extrasOverlay },
  };
}

function strategiesFromBlock(block: unknown): JsonRecord | undefined {
  if (!isRecord(block)) return undefined;
  return isRecord(block.strategies) ? block.strategies : undefined;
}

// @intent Read infra.bootstrap only (ignore bootstrap / infraBootstrap aliases)
export function parseInfraBootstrapEntry(
  spec: unknown,
  env: string,
  infraFile: string,
): InfraBootstrapEntry | null {
  if (!isRecord(spec)) return null;
  const defaultBlock = isRecord(spec.default) ? spec.default : spec;
  const defaultStrategies = strategiesFromBlock(defaultBlock) ?? {};
  const envSource = isRecord(spec.environments) ? spec.environments : spec;
  const envBlock = isRecord(envSource[env]) ? envSource[env] : undefined;
  const envStrategies = strategiesFromBlock(envBlock) ?? {};

  const merged = mergeRequirement(
    isRecord(defaultStrategies[BOOTSTRAP_KEY]) ? defaultStrategies[BOOTSTRAP_KEY] : undefined,
    isRecord(envStrategies[BOOTSTRAP_KEY]) ? envStrategies[BOOTSTRAP_KEY] : undefined,
  );
  if (!merged) return null;

  const key = typeof merged.key === 'string' ? merged.key : BOOTSTRAP_KEY;
  if (key !== BOOTSTRAP_KEY) return null;

  const extras = isRecord(merged.extras) ? merged.extras : {};
  const command = typeof extras.command === 'string' ? extras.command.trim() : '';
  if (!command) return null;

  const priorityRaw = extras.priority;
  const priority = typeof priorityRaw === 'number' && Number.isFinite(priorityRaw) ? priorityRaw : Number.MAX_SAFE_INTEGER;

  return {
    packageDir: path.dirname(infraFile),
    infraFile,
    priority,
    command,
    applyStrategies: asStringArray(extras.applyStrategies),
  };
}

async function walkForInfraFiles(dir: string, acc: string[]): Promise<void> {
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (entry.name.startsWith('.') && entry.name !== '.thonnas') continue;
    if (SKIP_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory() || entry.isSymbolicLink()) {
      if (entry.name === 'thonnas-infra.json') continue;
      await walkForInfraFiles(full, acc);
    } else if (entry.isFile() && entry.name === 'thonnas-infra.json') {
      acc.push(full);
    }
  }
}

// @intent Discover every thonnas-infra.json and collect infra.bootstrap entries for env
export async function collectInfraBootstrapEntries(
  projectRoot: string,
  env: string,
): Promise<InfraBootstrapEntry[]> {
  const files: string[] = [];
  await walkForInfraFiles(projectRoot, files);
  const entries: InfraBootstrapEntry[] = [];
  for (const infraFile of files) {
    let spec: unknown;
    try {
      spec = JSON.parse(await fs.readFile(infraFile, 'utf8'));
    } catch {
      continue;
    }
    const entry = parseInfraBootstrapEntry(spec, env, infraFile);
    if (entry) entries.push(entry);
  }
  return sortBootstrapEntries(entries);
}

