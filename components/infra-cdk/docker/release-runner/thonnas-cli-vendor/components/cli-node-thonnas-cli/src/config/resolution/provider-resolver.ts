import type { ConfigProviderRef, ConfigProviderSingleRef } from '../types';
import type { ComponentRegistry, ComponentPackageMetadata } from '../discovery/component-registry';
import { buildComponentInstanceKey } from '../utils/component-instance';
import type { StrategyMappingFile } from '../../lib/types';
import { findResolution } from '../../lib/strategy-mapping';

  // @intent Resolve provider descriptors (string or {type,key,alias}) to concrete component keys.
  // @intent Resolve config/secret import descriptors to concrete component keys using alias/key/type logic.
export class ProviderResolver {
  // @intent strategyMapping is optional so existing call sites/tests that never pass one keep working unchanged.
  constructor(
    private readonly registry: ComponentRegistry,
    private readonly strategyMapping?: StrategyMappingFile,
  ) {}

  // @intent Determine the exporting component key when a single provider is required (e.g. secret imports). Throws if multiple candidates.
  resolve(
    descriptor: ConfigProviderRef,
    contextComponentKey: string,
    contextComponentAlias?: string,
    env?: string,
  ): string {
    const candidates = this.resolveCandidates(descriptor, contextComponentKey, contextComponentAlias, env);
    if (candidates.length > 1) {
      throw new Error(
        `Ambiguous provider "${formatDescriptor(descriptor)}" for component "${contextComponentKey}". ` +
          `Resolved candidates: ${candidates.join(', ')}. Specify provider.key, provider.keyPattern, or provider.alias to disambiguate.`,
      );
    }
    return candidates[0];
  }

  // @intent Resolve provider descriptors into an ordered list of candidate instance keys.
  // @intent When strict is false, unresolved providers are warned and skipped; when true (default), throw.
  // @intent importName (FEAT-011): the requesting ConfigImportEntry.name, used as `purpose` for a
  // strategy-typed descriptor. Optional and only meaningful for that descriptor kind -- omitted call
  // sites simply fall back to using the strategy string itself as purpose.
  resolveCandidates(
    descriptor: ConfigProviderRef,
    contextComponentKey: string,
    contextComponentAlias?: string,
    env?: string,
    options?: { strict?: boolean },
    importName?: string,
  ): string[] {
    const strict = options?.strict !== false;
    const descriptors = Array.isArray(descriptor) ? descriptor : [descriptor];
    const candidates: string[] = [];
    const errors: Error[] = [];
    descriptors.forEach((single) => {
      try {
        const resolved = this.resolveDescriptor(single, contextComponentKey, contextComponentAlias, env, strict, importName);
        resolved.forEach((entry) => {
          if (!candidates.includes(entry)) {
            candidates.push(entry);
          }
        });
      } catch (error) {
        if (strict) {
          errors.push(error as Error);
        } else {
          console.warn(`[config-thonnas] ${(error as Error).message}`);
        }
      }
    });
    if (candidates.length === 0 && strict && errors.length > 0) {
      const detail = errors.length ? ` Last error: ${errors[errors.length - 1]?.message}` : '';
      throw new Error(
        `Unable to resolve provider array for component "${contextComponentKey}".${detail}`,
      );
    }
    if (candidates.length === 0 && !strict) {
      console.warn(
        `[config-thonnas] No providers resolved for component "${contextComponentKey}". Skipping.`,
      );
    }
    return candidates;
  }

  // @intent Resolve descriptors into ordered provider instance keys (handles logical providers like infra).
  // @intent For type-based providers (e.g. "web") return all matching candidates so the resolution engine can try each and pick one that provides the requested export.
  private resolveDescriptor(
    descriptor: ConfigProviderSingleRef,
    contextComponentKey: string,
    contextComponentAlias: string | undefined,
    env?: string,
    strict: boolean = true,
    importName?: string,
  ): string[] {
    if (this.isInfraDescriptor(descriptor)) {
      return this.resolveInfraCandidates(descriptor, env);
    }
    if (this.isStrategyDescriptor(descriptor)) {
      return this.resolveStrategyCandidates(descriptor, contextComponentKey, contextComponentAlias, importName, strict);
    }
    if (this.isConfigThonnasDescriptor(descriptor)) {
      return ['config-thonnas'];
    }
    if (this.isPreferencesDescriptor(descriptor)) {
      return ['preferences'];
    }
    const contextEntry = this.pickContextEntry(contextComponentKey, contextComponentAlias);
    const candidates = this.collectCandidates(descriptor, contextEntry);
    if (candidates.length === 0) {
      const message =
        `Unable to resolve provider "${formatDescriptor(descriptor)}" for component "${contextEntry.key}". ` +
        'Add provider.key, provider.keyPattern, or provider.alias, or ensure the referenced component exists.';
      if (strict) {
        throw new Error(message);
      }
      console.warn(`[config-thonnas] ${message} Skipping.`);
      return [];
    }
    const deduped = [
      ...new Map(candidates.map((entry) => [getEntryIdentifier(entry), entry])).values(),
    ];
    // Return all candidates in stable order (by key) so resolution engine can try each and use the first that provides the export
    deduped.sort((a, b) => buildComponentInstanceKey(a.key, a.componentAlias).localeCompare(buildComponentInstanceKey(b.key, b.componentAlias)));
    return deduped.map((entry) => buildComponentInstanceKey(entry.key, entry.componentAlias));
  }

  // @intent Resolve a single provider descriptor when a unique key is required (e.g. secret imports that use resolve() not resolveCandidates).
  private resolveSingle(
    descriptor: ConfigProviderSingleRef,
    contextComponentKey: string,
    contextComponentAlias?: string,
  ): string {
    const candidates = this.resolveDescriptor(
      Array.isArray(descriptor) ? descriptor[0] : descriptor,
      contextComponentKey,
      contextComponentAlias,
    );
    if (candidates.length > 1) {
      throw new Error(
        `Ambiguous provider "${formatDescriptor(descriptor)}" for component "${contextComponentKey}". ` +
          `Resolved candidates: ${candidates.join(', ')}. Specify provider.key, provider.keyPattern, or provider.alias to disambiguate.`,
      );
    }
    return candidates[0];
  }

  // @intent Select the metadata entry representing the requesting component + alias context.
  private pickContextEntry(
    componentKey: string,
    componentAlias?: string,
  ): ComponentPackageMetadata {
    const entries = this.registry.getByKey(componentKey);
    if (entries.length === 0) {
      throw new Error(`Unknown component key "${componentKey}"`);
    }
    if (!componentAlias) {
      return entries[0];
    }
    const lower = componentAlias.toLowerCase();
    const exact = entries.find((entry) => entry.componentAlias?.toLowerCase() === lower);
    return exact ?? entries[0];
  }

  // @intent Gather potential matches for the descriptor using alias/key/type/module fallbacks.
  private collectCandidates(
    descriptor: ConfigProviderSingleRef,
    contextEntry: ComponentPackageMetadata,
  ): ComponentPackageMetadata[] {
    if (typeof descriptor === 'string') {
      return this.resolveStringDescriptor(descriptor, contextEntry);
    }
    // @intent Filter order: alias → exact key OR regex keyPattern (mutually exclusive) → component type → module alias
    if (descriptor.key && descriptor.keyPattern) {
      throw new Error(
        `Provider descriptor for component "${contextEntry.key}" cannot set both key and keyPattern; use one or the other.`,
      );
    }
    let candidates = this.registry.list();
    if (descriptor.alias) {
      candidates = this.filterByAlias(candidates, descriptor.alias);
    }
    if (descriptor.key) {
      candidates = candidates.filter((entry) => entry.key === descriptor.key);
    } else if (descriptor.keyPattern) {
      const regex = compileProviderKeyPattern(descriptor.keyPattern, contextEntry.key);
      candidates = candidates.filter((entry) => regex.test(entry.key));
    }
    if (descriptor.type) {
      const lowerType = descriptor.type.toLowerCase();
      candidates = candidates.filter((entry) => entry.componentType.toLowerCase() === lowerType);
    }
    // @intent Filter by installed module - modules are discovered as aliases of their parent component
    if (descriptor.module) {
      candidates = this.filterByAlias(candidates, descriptor.module);
    }
    if (descriptor.alias && candidates.length === 0) {
      const localMatch = this.resolveLocalModuleAlias(descriptor.alias, contextEntry);
      if (localMatch) {
        return [localMatch];
      }
    }
    return candidates;
  }

  // @intent Detect infra descriptors that require special env-aware ordering
  private isInfraDescriptor(
    descriptor: ConfigProviderSingleRef,
  ): descriptor is Exclude<ConfigProviderSingleRef, string> {
    return (
      typeof descriptor === 'object' &&
      descriptor !== null &&
      typeof descriptor.type === 'string' &&
      descriptor.type.toLowerCase() === 'infra'
    );
  }

  // @intent Detect FEAT-011 strategy descriptors, resolved via .thonnas/strategy-mapping.json instead of key/alias/type.
  private isStrategyDescriptor(
    descriptor: ConfigProviderSingleRef,
  ): descriptor is Exclude<ConfigProviderSingleRef, string> {
    return typeof descriptor === 'object' && descriptor !== null && typeof descriptor.strategy === 'string';
  }

  // @intent Built-in provider for vars previously exported by config-thonnas (now inlined in CLI).
  private isConfigThonnasDescriptor(descriptor: ConfigProviderSingleRef): boolean {
    if (descriptor === 'config-thonnas') return true;
    return (
      typeof descriptor === 'object' &&
      descriptor !== null &&
      (descriptor.key === 'config-thonnas' || descriptor.alias === 'config-thonnas')
    );
  }

  // @intent Built-in provider for project/preferences/{key}.json (component/module/thonnas preference files).
  private isPreferencesDescriptor(descriptor: ConfigProviderSingleRef): boolean {
    if (descriptor === 'preferences') return true;
    return (
      typeof descriptor === 'object' &&
      descriptor !== null &&
      (descriptor.key === 'preferences' || descriptor.alias === 'preferences')
    );
  }

  // @intent Order infra providers using priority overrides and component env scopes
  private resolveInfraCandidates(
    descriptor: Exclude<ConfigProviderSingleRef, string>,
    env?: string,
  ): string[] {
    const infraEntries = this.registry.findByType('infra');
    if (infraEntries.length === 0) {
      throw new Error('No infra components installed. Cannot resolve provider type "infra".');
    }
    const ordered = this.orderInfraEntries(infraEntries, descriptor.priority, env);
    return ordered.map((entry) => buildComponentInstanceKey(entry.key, entry.componentAlias));
  }

  // @intent FEAT-011: resolve a strategy-typed descriptor via .thonnas/strategy-mapping.json.
  // config resolve never prompts or calls AI here -- resolution already happened at
  // `thonnas component/module install` (Phase 2); this only reads what was already committed.
  private resolveStrategyCandidates(
    descriptor: Exclude<ConfigProviderSingleRef, string>,
    contextComponentKey: string,
    contextComponentAlias: string | undefined,
    importName: string | undefined,
    strict: boolean,
  ): string[] {
    const strategy = descriptor.strategy!;
    const implementers = this.registry.list().filter((entry) => entry.implementsStrategies?.includes(strategy));

    const fail = (message: string): string[] => {
      if (strict) throw new Error(message);
      console.warn(`[config-thonnas] ${message} Skipping.`);
      return [];
    };

    if (implementers.length === 0) {
      return fail(`No installed component implements strategy "${strategy}".`);
    }

    const instanceKeys = implementers.map((entry) => buildComponentInstanceKey(entry.key, entry.componentAlias));
    if (instanceKeys.length === 1) {
      return instanceKeys;
    }

    // Ambiguous: must already be resolved by `thonnas install` (Phase 2) -- never guess here.
    const consumer = buildComponentInstanceKey(contextComponentKey, contextComponentAlias);
    const purpose = importName ?? strategy;
    const resolution = findResolution(
      this.strategyMapping ?? { schemaVersion: '1', resolutions: [] },
      consumer,
      purpose,
    );

    if (!resolution) {
      return fail(
        `Strategy "${strategy}" is ambiguous for "${consumer}" (purpose: ${purpose}) -- ${instanceKeys.length} ` +
          `candidates found (${instanceKeys.join(', ')}) but no resolution is recorded in ` +
          '.thonnas/strategy-mapping.json. Run `thonnas component install` (or `module install`) to resolve it.',
      );
    }

    if (!instanceKeys.includes(resolution.resolvedTo)) {
      // Fail closed (AC-3.3): the recorded decision no longer names a current implementer.
      return fail(
        `Strategy resolution for "${consumer}" (purpose: ${purpose}) points to "${resolution.resolvedTo}", which ` +
          `is no longer installed or no longer implements "${strategy}". Re-run thonnas install to re-resolve, or ` +
          'fix .thonnas/strategy-mapping.json directly.',
      );
    }

    return [resolution.resolvedTo];
  }

  // @intent Apply deterministic ordering to infra components (priority → env scope → defaults)
  private orderInfraEntries(
    entries: ComponentPackageMetadata[],
    priority: string[] | undefined,
    env?: string,
  ): ComponentPackageMetadata[] {
    const remaining = [...entries];
    const ordered: ComponentPackageMetadata[] = [];
    const normalize = (value: string) => value.toLowerCase();
    const drainMatches = (
      predicate: (entry: ComponentPackageMetadata) => boolean,
    ): ComponentPackageMetadata[] => {
      const matches: ComponentPackageMetadata[] = [];
      for (let i = 0; i < remaining.length; ) {
        const entry = remaining[i];
        if (predicate(entry)) {
          matches.push(entry);
          remaining.splice(i, 1);
        } else {
          i += 1;
        }
      }
      return matches;
    };

    if (priority?.length) {
      priority.forEach((token) => {
        const lower = normalize(token);
        const matches = drainMatches(
          (entry) =>
            entry.key.toLowerCase() === lower ||
            entry.packageName.toLowerCase() === lower ||
            entry.componentAlias?.toLowerCase() === lower,
        );
        ordered.push(...matches);
      });
    }

    if (env) {
      const envLower = normalize(env);
      ordered.push(
        ...drainMatches(
          (entry) =>
            entry.envScopes?.some((scope) => scope.toLowerCase() === envLower) ?? false,
        ),
      );
    }

    ordered.push(...drainMatches((entry) => !entry.envScopes || entry.envScopes.length === 0));

    remaining.sort((a, b) => a.key.localeCompare(b.key));
    ordered.push(...remaining);
    return ordered;
  }

  // @intent Resolve string descriptors (alias, key, type, package name, dependency group).
  // @intent Resolve legacy string descriptors (alias/key/type/package) to matching registry entries.
  private resolveStringDescriptor(
    descriptor: string,
    contextEntry: ComponentPackageMetadata,
  ): ComponentPackageMetadata[] {
    const lower = descriptor.toLowerCase();
    const aliasMatches = this.registry.findByAlias(lower);
    if (aliasMatches.length > 0) {
      return aliasMatches;
    }
    const keyMatches = this.registry.getByKey(descriptor);
    if (keyMatches.length > 0) {
      return keyMatches;
    }
    const packageMatch = this.registry.findByPackageName(descriptor);
    if (packageMatch) {
      return [packageMatch];
    }
    const typeMatches = this.registry.findByType(descriptor);
    if (typeMatches.length === 1) {
      return typeMatches;
    }
    const dependencyMatch = this.resolveDependenciesOneOf(descriptor, contextEntry);
    if (dependencyMatch.length > 0) {
      return dependencyMatch;
    }
    const localMatch = this.resolveLocalModuleAlias(descriptor, contextEntry);
    if (localMatch) {
      return [localMatch];
    }
    return typeMatches;
  }

  // @intent Look at the requesting component's dependencies-one-of to find a matching exporter.
  // @intent Resolve descriptor values that reference dependencies-one-of groups in thonnas-package.json.
  private resolveDependenciesOneOf(
    descriptor: string,
    contextEntry: ComponentPackageMetadata,
  ): ComponentPackageMetadata[] {
    const deps = contextEntry.dependenciesOneOf?.[descriptor];
    if (!deps || deps.length === 0) {
      return [];
    }
    const matches: ComponentPackageMetadata[] = [];
    deps.forEach((pkgName) => {
      const candidate = this.registry.findByPackageName(pkgName);
      if (candidate) {
        matches.push(candidate);
      }
    });
    return matches;
  }

  // @intent Filter candidate set to only entries that expose a specific alias.
  // @intent Filter candidate components down to those advertising a particular alias.
  private filterByAlias(
    candidates: ComponentPackageMetadata[],
    alias: string,
  ): ComponentPackageMetadata[] {
    const lower = alias.toLowerCase();
    return candidates.filter((entry) => entry.aliases.has(lower));
  }

  // @intent Allow components to reference their own module aliases (tm-config thonnas modules).
  // @intent Allow a component to reference its own module alias (tm-config-thonnas) without registry lookup.
  private resolveLocalModuleAlias(
    alias: string,
    contextEntry: ComponentPackageMetadata,
  ): ComponentPackageMetadata | undefined {
    const lower = alias.toLowerCase();
    if (contextEntry.aliases.has(lower)) {
      return contextEntry;
    }
    return undefined;
  }
}

// @intent Compile provider.keyPattern; throw with consumer context on invalid regex
const compileProviderKeyPattern = (pattern: string, contextComponentKey: string): RegExp => {
  try {
    return new RegExp(pattern);
  } catch (err) {
    const detail = err instanceof SyntaxError ? err.message : String(err);
    throw new Error(
      `Invalid provider.keyPattern for component "${contextComponentKey}": ${JSON.stringify(pattern)} (${detail})`,
    );
  }
};

const formatDescriptor = (descriptor: ConfigProviderRef): string => {
  if (Array.isArray(descriptor)) {
    return `[${descriptor.map((item) => formatDescriptor(item)).join(', ')}]`;
  }
  if (typeof descriptor === 'string') {
    return descriptor;
  }
  const parts = Object.entries(descriptor)
    .filter(([, value]) => value)
    .map(([key, value]) => `${key}=${value}`)
    .join(', ');
  return `{ ${parts} }`;
};

const getEntryIdentifier = (entry: ComponentPackageMetadata): string => {
  return `${entry.key}::${entry.componentAlias ?? ''}::${entry.directory}`;
};


