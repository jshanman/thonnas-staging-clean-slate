/**
 * dependencies-one-of normalization and supported_components filtering.
 */
import type { LoadedPackage } from './package-loader';
import { parseScopedPackageName } from './package-naming';

export interface OneOfChoice {
  group: string;
  options: string[];
  versions?: Record<string, string>;
}

// @intent Map scoped package names to component folder keys
export function packageNameToComponentKey(packageName: string): string {
  const { bareName } = parseScopedPackageName(packageName);
  if (bareName.startsWith('component-')) {
    return bareName.slice('component-'.length);
  }
  return bareName;
}

// @intent Normalize array or object-map one-of groups into package name lists
export function normalizeOneOfGroup(
  value: unknown,
): { options: string[]; versions?: Record<string, string> } | null {
  if (Array.isArray(value)) {
    const options = value.filter((option): option is string => typeof option === 'string' && option.length > 0);
    return options.length > 0 ? { options } : null;
  }

  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const options = Object.keys(record).filter((name) => name.startsWith('@'));
    const versions: Record<string, string> = {};
    for (const [name, version] of Object.entries(record)) {
      if (typeof version === 'string' && version.trim()) {
        versions[name] = version;
      }
    }
    return options.length > 0 ? { options, versions } : null;
  }

  return null;
}

// @intent Build normalized one-of choices from raw thonnas-package.json groups
export function buildOneOfChoices(raw: Record<string, unknown>): OneOfChoice[] {
  const choices: OneOfChoice[] = [];
  for (const [group, value] of Object.entries(raw)) {
    const normalized = normalizeOneOfGroup(value);
    if (!normalized) {
      continue;
    }
    choices.push({
      group,
      options: normalized.options,
      versions: normalized.versions,
    });
  }
  return choices;
}

// @intent Produce array-form one-of map for metadata persistence
export function normalizeOneOfDependenciesRecord(
  raw: Record<string, unknown>,
): Record<string, string[]> {
  const normalized: Record<string, string[]> = {};
  for (const [group, value] of Object.entries(raw)) {
    const groupOptions = normalizeOneOfGroup(value);
    if (groupOptions) {
      normalized[group] = groupOptions.options;
    }
  }
  return normalized;
}

// @intent Restrict one-of options to thonnas.supported_components when declared
export function filterOneOfOptionsBySupportedComponents(
  loaded: LoadedPackage,
  options: string[],
): string[] {
  const supported = loaded.thonnasPackage.thonnas?.supported_components;
  if (!Array.isArray(supported) || supported.length === 0) {
    return options;
  }

  const supportedSet = new Set(supported.map((entry) => String(entry)));
  const filtered = options.filter((option) => supportedSet.has(packageNameToComponentKey(option)));
  return filtered.length > 0 ? filtered : options;
}

// @intent Treat legacy component-* package names as aliases of canonical names
export function getOneOfOptionAliases(option: string): string[] {
  const aliases = new Set<string>([option]);
  const legacyPrefixMatch = option.match(/^@thonnas\/(?:component|module|lib)-(.+)$/);
  if (legacyPrefixMatch?.[1]) {
    aliases.add(`@thonnas/${legacyPrefixMatch[1]}`);
  }
  return [...aliases];
}

// @intent Find planned packages that satisfy one-of options, including legacy aliases
export function findPlannedOneOfOption<T extends { name: string }>(
  options: string[],
  nodes: T[],
): { choice: string; requestedOption: string } | null {
  for (const option of options) {
    const aliases = getOneOfOptionAliases(option);
    const planned = nodes.find((node) => aliases.includes(node.name));
    if (planned) {
      return { choice: planned.name, requestedOption: option };
    }
  }
  return null;
}

