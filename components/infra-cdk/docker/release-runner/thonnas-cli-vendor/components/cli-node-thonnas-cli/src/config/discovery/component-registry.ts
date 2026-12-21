import fs from 'node:fs/promises';
import path from 'node:path';
import { normalizePath } from '../utils/fs-helpers';
import { discoverComponents, discoverModules, discoverLibs } from '../../lib/discovery';
import type { DiscoveredComponent, DiscoveredModule, DiscoveredLib } from '../../lib/discovery';
import { normalizeRequiresStrategies } from '../../lib/package-parser';
import type { NormalizedStrategyRequirement, RequiresStrategyEntry } from '../../lib/types';
import { buildComponentInstanceKey, buildModuleInstanceKey, buildLibInstanceKey } from '../utils/component-instance';

export interface DependenciesOneOf {
  [group: string]: string[];
}

export interface InfraDerivationConfig {
  /** Full command to run (e.g., "npm run generate:endpoints", "yarn generate", "python scripts/gen.py") */
  command: string;
  description?: string;
}

export interface ComponentPackageMetadata {
  key: string;
  packageName: string;
  componentType: string;
  directory: string;
  modulePath?: string;
  componentAlias?: string;
  aliases: Set<string>;
  dependenciesOneOf: DependenciesOneOf;
  envScopes?: string[];
  /** Infra components can declare a derivation script to generate config exports */
  infraDerivation?: InfraDerivationConfig;
  /** Strategies this installed instance implements (thonnas.implements_strategies). */
  implementsStrategies?: string[];
  /** Strategies this installed instance needs another instance to implement (thonnas.requires_strategies, shorthand expanded). */
  requiresStrategies?: NormalizedStrategyRequirement[];
}

/**
 * A module's own strategy participation, distinct from its parent component's.
 * Additive and separate from ComponentPackageMetadata/list() on purpose: ComponentRegistry has 12
 * other consumers (config resolution, rulesync, etc.) that assume every list() entry is a
 * standalone installable component -- folding modules in there would change behavior for all of
 * them. Only strategy-resolution code (classifyStrategyRequirements, buildInfraGraph) reads this.
 */
export interface ModuleStrategyParticipant {
  /** Directory basename under the parent component's module_path (matches the alias discoverModules already registers for it). */
  moduleKey: string;
  /** The owning component instance's key (buildComponentInstanceKey). */
  parentInstanceKey: string;
  /** This module's own compound instance key -- buildModuleInstanceKey(parentInstanceKey, moduleKey). */
  instanceKey: string;
  implementsStrategies: string[];
  requiresStrategies: NormalizedStrategyRequirement[];
}

function toModuleStrategyParticipant(mod: DiscoveredModule, parentInstanceKey: string): ModuleStrategyParticipant | null {
  const thonnas = mod.package.thonnas as Record<string, unknown> | undefined;
  const implementsStrategies = Array.isArray(thonnas?.implements_strategies)
    ? (thonnas.implements_strategies as unknown[]).filter((s): s is string => typeof s === 'string')
    : [];
  const requiresStrategies = normalizeRequiresStrategies(
    thonnas?.requires_strategies as RequiresStrategyEntry[] | undefined,
  );
  // @intent Skip modules that neither require nor implement anything -- nothing for the strategy
  // engine to do with them, and keeping the participant list free of no-op entries keeps
  // classifyStrategyRequirements's candidate pool (which iterates every participant) smaller.
  if (implementsStrategies.length === 0 && requiresStrategies.length === 0) {
    return null;
  }
  const moduleKey = path.basename(mod.path);
  return {
    moduleKey,
    parentInstanceKey,
    instanceKey: buildModuleInstanceKey(parentInstanceKey, moduleKey),
    implementsStrategies,
    requiresStrategies,
  };
}

/**
 * A lib's own strategy participation. Additive/separate from list(), same reasoning as
 * ModuleStrategyParticipant. Unlike modules, a lib has no parent component to nest under -- it's a
 * project-scoped singleton (installed once under .thonnas/libs/<key>), so its instance key is just
 * "lib:<key>" (matches the lib:<key> convention already used elsewhere, e.g. build-orchestrator.ts
 * and the install-time "Setup lib:<key>" log lines).
 */
export interface LibStrategyParticipant {
  libKey: string;
  instanceKey: string;
  implementsStrategies: string[];
  requiresStrategies: NormalizedStrategyRequirement[];
}

function toLibStrategyParticipant(lib: DiscoveredLib): LibStrategyParticipant | null {
  const thonnas = lib.package.thonnas as Record<string, unknown> | undefined;
  const implementsStrategies = Array.isArray(thonnas?.implements_strategies)
    ? (thonnas.implements_strategies as unknown[]).filter((s): s is string => typeof s === 'string')
    : [];
  const requiresStrategies = normalizeRequiresStrategies(
    thonnas?.requires_strategies as RequiresStrategyEntry[] | undefined,
  );
  // @intent Skip libs that neither require nor implement anything -- same reasoning as modules.
  if (implementsStrategies.length === 0 && requiresStrategies.length === 0) {
    return null;
  }
  return {
    libKey: lib.key,
    instanceKey: buildLibInstanceKey(lib.key),
    implementsStrategies,
    requiresStrategies,
  };
}

// @intent Build ComponentPackageMetadata from CLI lib DiscoveredComponent (avoids duplicate component scan).
function toComponentPackageMetadata(comp: DiscoveredComponent): ComponentPackageMetadata | null {
  const thonnas = comp.package.thonnas as Record<string, unknown> | undefined;
  const key = thonnas?.key;
  if (typeof key !== 'string' || !key.trim()) {
    return null;
  }
  const rawAlias =
    typeof thonnas?.alias === 'string' && (thonnas.alias as string).trim().length > 0
      ? (thonnas.alias as string).trim()
      : undefined;
  const rawEnvScope = thonnas?.env_scope;
  let envScopes: string[] | undefined;
  if (typeof rawEnvScope === 'string') {
    const trimmed = (rawEnvScope as string).trim();
    if (trimmed.length > 0) envScopes = [trimmed];
  } else if (Array.isArray(rawEnvScope)) {
    const filtered = (rawEnvScope as unknown[])
      .map((v) => (typeof v === 'string' ? v.trim() : ''))
      .filter((v) => v.length > 0);
    if (filtered.length > 0) envScopes = filtered as string[];
  }
  const rawInfra = thonnas?.infra_derivation as { command?: string; description?: string } | undefined;
  let infraDerivation: InfraDerivationConfig | undefined;
  if (rawInfra && typeof rawInfra.command === 'string') {
    infraDerivation = { command: rawInfra.command, description: rawInfra.description };
  }
  const aliases = new Set<string>();
  if (rawAlias) aliases.add(rawAlias.toLowerCase());
  const depsOneOf = (comp.package as { 'dependencies-one-of'?: DependenciesOneOf })['dependencies-one-of'] ?? {};
  const implementsStrategies = Array.isArray(thonnas?.implements_strategies)
    ? (thonnas.implements_strategies as unknown[]).filter((s): s is string => typeof s === 'string')
    : [];
  const requiresStrategies = normalizeRequiresStrategies(
    thonnas?.requires_strategies as RequiresStrategyEntry[] | undefined,
  );
  return {
    key,
    packageName: comp.package.name ?? '',
    componentType: (thonnas?.component_type as string) ?? 'unknown',
    directory: comp.path,
    modulePath: typeof thonnas?.module_path === 'string' ? (thonnas.module_path as string) : undefined,
    componentAlias: rawAlias,
    aliases,
    dependenciesOneOf: depsOneOf,
    envScopes,
    infraDerivation,
    implementsStrategies,
    requiresStrategies,
  };
}

export const LIB_CONFIG_OWNER_TYPE = 'lib';

const LIB_CONFIG_FILES = ['thonnas-config.json', 'thonnas-config.generated.json', 'thonnas-secrets.json', 'thonnas-secrets.generated.json'];

async function libHasConfigFiles(dir: string): Promise<boolean> {
  for (const name of LIB_CONFIG_FILES) {
    try {
      await fs.access(path.join(dir, name));
      return true;
    } catch {
      /* next */
    }
  }
  return false;
}

// @intent A lib as a config owner: keyed by its lib key (no alias, singleton per project), never a strategy participant here (libParticipants covers that)
function toLibConfigOwner(lib: DiscoveredLib): ComponentPackageMetadata {
  return {
    key: lib.key,
    packageName: lib.name,
    componentType: LIB_CONFIG_OWNER_TYPE,
    directory: lib.path,
    aliases: new Set<string>(),
    dependenciesOneOf: {},
    implementsStrategies: [],
    requiresStrategies: [],
  };
}

// @intent Central registry for all components/modules discovered in the project, enabling lookups by key/type/alias.
export class ComponentRegistry {
  private byKey = new Map<string, ComponentPackageMetadata[]>();
  private byDirectory = new Map<string, ComponentPackageMetadata>();
  private byAlias = new Map<string, Set<ComponentPackageMetadata>>();
  private byPackageName = new Map<string, ComponentPackageMetadata>();
  private byType = new Map<string, Set<ComponentPackageMetadata>>();
  private moduleParticipants: ModuleStrategyParticipant[] = [];
  private libParticipants: LibStrategyParticipant[] = [];
  // Kept out of byKey/byType/byAlias/byPackageName so lib keys can never shadow or collide with components in lookups.
  private libConfigOwners: ComponentPackageMetadata[] = [];

  // @intent Build registry using CLI lib discovery (single source for component/module/lib scan).
  static async load(rootDir: string): Promise<ComponentRegistry> {
    const registry = new ComponentRegistry();
    const components = await discoverComponents(rootDir);
    for (const comp of components) {
      const entry = toComponentPackageMetadata(comp);
      if (!entry) continue;
      registry.registerEntry(entry);
      const parentInstanceKey = buildComponentInstanceKey(entry.key, entry.componentAlias);
      const modules = await discoverModules(comp);
      for (const mod of modules) {
        registry.addAlias(entry.key, path.basename(mod.path).toLowerCase());
        const participant = toModuleStrategyParticipant(mod, parentInstanceKey);
        if (participant) {
          registry.moduleParticipants.push(participant);
        }
      }
    }
    const libs = await discoverLibs(rootDir);
    for (const lib of libs) {
      const participant = toLibStrategyParticipant(lib);
      if (participant) {
        registry.libParticipants.push(participant);
      }
      // @intent FEAT-018 phase 6: a lib that ships thonnas-config/secrets files takes part in config setup, doctor and secrets as a config owner
      if (await libHasConfigFiles(lib.path)) {
        registry.registerLibConfigOwner(toLibConfigOwner(lib));
      }
    }
    return registry;
  }

  // @intent Convenience helper for tests to seed the registry with fake entries.
  static fromEntries(
    entries: ComponentPackageMetadata[],
    moduleParticipants: ModuleStrategyParticipant[] = [],
    libParticipants: LibStrategyParticipant[] = [],
  ): ComponentRegistry {
    const registry = new ComponentRegistry();
    entries.forEach((entry) => {
      registry.registerEntry({
        ...entry,
        aliases: new Set(Array.from(entry.aliases ?? []).map((alias) => alias.toLowerCase())),
        dependenciesOneOf: entry.dependenciesOneOf ?? {},
        envScopes: entry.envScopes,
      });
    });
    registry.moduleParticipants = moduleParticipants;
    registry.libParticipants = libParticipants;
    return registry;
  }

  // @intent Return every component matching the provided key (aliases differentiate instances).
  // @intent Get every component that shares the specified key (aliases disambiguate instances).
  getByKey(key: string): ComponentPackageMetadata[] {
    return this.byKey.get(key) ?? [];
  }

  // @intent Locate all components that expose the supplied alias (module or component level).
  findByAlias(alias: string): ComponentPackageMetadata[] {
    const set = this.byAlias.get(alias);
    return set ? Array.from(set) : [];
  }

  // @intent Resolve a component by npm package name.
  findByPackageName(packageName: string): ComponentPackageMetadata | undefined {
    return this.byPackageName.get(packageName);
  }

  // @intent Return all components of a given component_type.
  findByType(componentType: string): ComponentPackageMetadata[] {
    const set = this.byType.get(componentType);
    return set ? Array.from(set) : [];
  }

  // @intent List all registered components (flattened for iteration). Libs that only own config files are not components (see listConfigOwners).
  list(): ComponentPackageMetadata[] {
    return Array.from(this.byKey.values()).flat();
  }

  // @intent Everything that may own thonnas-config/secrets files: components plus libs that ship them (FEAT-018 phase 6).
  listConfigOwners(): ComponentPackageMetadata[] {
    return [...this.list(), ...this.libConfigOwners];
  }

  // @intent List modules that declare their own requires_strategies/implements_strategies (FEAT-011).
  // Additive/separate from list() -- see ModuleStrategyParticipant's doc comment for why.
  listModuleParticipants(): ModuleStrategyParticipant[] {
    return [...this.moduleParticipants];
  }

  // @intent List libs that declare their own requires_strategies/implements_strategies (FEAT-011).
  // Additive/separate from list() -- see LibStrategyParticipant's doc comment for why.
  listLibParticipants(): LibStrategyParticipant[] {
    return [...this.libParticipants];
  }

  // @intent Walk up the directory tree to find which component owns the file.
  // @intent Walk up directories to determine which component owns a given file path.
  findOwnerByPath(filePath: string): ComponentPackageMetadata | undefined {
    let current = normalizePath(path.dirname(filePath));
    while (true) {
      const match = this.byDirectory.get(current);
      if (match) {
        return match;
      }
      const parent = normalizePath(path.dirname(current));
      if (parent === current) {
        return undefined;
      }
      current = parent;
    }
  }

  // @intent Register an alias (module name or user-provided) for every instance of a component key.
  addAlias(componentKey: string, alias: string): void {
    const entries = this.byKey.get(componentKey);
    const normalizedAlias = alias.toLowerCase();
    if (!entries || entries.length === 0) {
      return;
    }
    if (!this.byAlias.has(normalizedAlias)) {
      this.byAlias.set(normalizedAlias, new Set());
    }
    entries.forEach((entry) => {
      if (!entry.aliases.has(normalizedAlias)) {
        entry.aliases.add(normalizedAlias);
        this.byAlias.get(normalizedAlias)!.add(entry);
      }
    });
  }

  // @intent Lib config owners are reachable only by directory (findOwnerByPath) and listConfigOwners().
  private registerLibConfigOwner(entry: ComponentPackageMetadata): void {
    this.libConfigOwners.push(entry);
    this.byDirectory.set(normalizePath(entry.directory), entry);
  }

  // @intent Ingest a component entry into all the lookup maps.
  private registerEntry(entry: ComponentPackageMetadata): void {
    if (!this.byKey.has(entry.key)) {
      this.byKey.set(entry.key, []);
    }
    this.byKey.get(entry.key)!.push(entry);
    const dir = normalizePath(entry.directory);
    this.byDirectory.set(dir, entry);
    this.byPackageName.set(entry.packageName, entry);

    const type = entry.componentType.toLowerCase();
    if (!this.byType.has(type)) {
      this.byType.set(type, new Set());
    }
    this.byType.get(type)!.add(entry);

    entry.aliases.forEach((alias) => {
      const normalizedAlias = alias.toLowerCase();
      if (!this.byAlias.has(normalizedAlias)) {
        this.byAlias.set(normalizedAlias, new Set());
      }
      this.byAlias.get(normalizedAlias)!.add(entry);
    });
  }
}


