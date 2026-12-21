/**
 * Dependency Resolver - Resolve package dependencies and determine install order
 */

import { Logger } from './logger';
import { RegistryClient, RegistryPackageMetadata } from './registry-client';
import { ThonnasPackage } from './types';
import inquirer from 'inquirer';

/**
 * Resolved package information
 */
export interface ResolvedPackage {
  name: string;
  version: string;
  metadata: RegistryPackageMetadata;
  isRoot: boolean; // true if this is the initially requested package
}

/**
 * Dependency resolution result
 */
export interface ResolutionResult {
  packages: ResolvedPackage[];
  installOrder: string[]; // Package names in topological sort order
  conflicts: DependencyConflict[];
}

/**
 * Dependency conflict information
 */
export interface DependencyConflict {
  packageName: string;
  requestedVersions: Array<{ version: string; requiredBy: string }>;
}

/**
 * Error thrown when dependency resolution fails
 */
export class ResolutionError extends Error {
  constructor(message: string, public readonly packageName?: string) {
    super(message);
    this.name = 'ResolutionError';
  }
}

/**
 * Dependency Resolver - Resolves and validates package dependency trees
 */
export class DependencyResolver {
  private registryClient: RegistryClient;
  private preferences: Record<string, string>; // User preferences for dependencies-one-of
  private isInteractive: boolean;

  /**
   * Create a new dependency resolver
   * @param registryClient Registry client for fetching packages
   * @param options Resolver options
   */
  constructor(
    registryClient: RegistryClient,
    options: {
      preferences?: Record<string, string>;
      interactive?: boolean;
    } = {}
  ) {
    this.registryClient = registryClient;
    this.preferences = options.preferences || {};
    this.isInteractive = options.interactive !== false && process.stdin.isTTY;

    Logger.debug(
      `Dependency resolver initialized (interactive: ${this.isInteractive})`
    );
  }

  /**
   * Resolve dependencies for a package
   * @param packageName Package name to resolve
   * @param version Package version (or "latest")
   * @returns Resolution result with packages and install order
   * @throws ResolutionError if resolution fails
   */
  async resolve(
    packageName: string,
    version: string = 'latest'
  ): Promise<ResolutionResult> {
    Logger.info(`Resolving dependencies for ${packageName}@${version}`);

    const resolved = new Map<string, ResolvedPackage>();
    const versionRequests = new Map<string, Array<{ version: string; requiredBy: string }>>();
    const visiting: string[] = [];

    // Resolve the root package first
    await this.resolvePackage(
      packageName,
      version,
      'root',
      resolved,
      versionRequests,
      visiting,
    );

    // Check for conflicts
    const conflicts = this.detectConflicts(versionRequests);
    if (conflicts.length > 0) {
      this.logConflicts(conflicts);
      throw new ResolutionError(
        `Dependency conflicts detected for ${conflicts.map((c) => c.packageName).join(', ')}`
      );
    }

    // Determine install order using topological sort
    const installOrder = this.topologicalSort(resolved);

    Logger.info(
      `Resolved ${resolved.size} packages, install order: ${installOrder.join(' → ')}`
    );

    return {
      packages: Array.from(resolved.values()),
      installOrder,
      conflicts,
    };
  }

  /**
   * Resolve a single package and its dependencies recursively
   * @param name Package name
   * @param version Package version
   * @param requiredBy Package that requires this (for logging)
   * @param resolved Map of already resolved packages
   * @param versionRequests Map tracking version requests per package
   * @private
   */
  private async resolvePackage(
    name: string,
    version: string,
    requiredBy: string,
    resolved: Map<string, ResolvedPackage>,
    versionRequests: Map<string, Array<{ version: string; requiredBy: string }>>,
    visiting: string[],
  ): Promise<void> {
    Logger.debug(`Resolving ${name}@${version} (required by: ${requiredBy})`);

    // Track version requests for conflict detection
    if (!versionRequests.has(name)) {
      versionRequests.set(name, []);
    }
    versionRequests.get(name)!.push({ version, requiredBy });

    // @intent Fail the in-progress path immediately so range back-edges cannot spin
    if (visiting.includes(name)) {
      const cycleStart = visiting.indexOf(name);
      const cycle = [...visiting.slice(cycleStart), name];
      throw new ResolutionError(`Circular dependency: ${cycle.join(' → ')}`, name);
    }

    // Skip diamonds and completed nodes; do not re-walk even when the range differs
    if (resolved.has(name)) {
      const existing = resolved.get(name)!;
      Logger.debug(`Package ${name} already resolved as ${existing.version}`);
      return;
    }

    visiting.push(name);
    try {
      // Fetch package metadata
      const metadata = await this.registryClient.resolvePackage(name, version);

      // Add to resolved set
      resolved.set(name, {
        name,
        version: metadata.version,
        metadata,
        isRoot: requiredBy === 'root',
      });

      // @intent Resolve only root dependencies (never thonnas.dependencies)
      if (metadata.dependencies) {
        for (const [depName, depVersion] of Object.entries(metadata.dependencies)) {
          await this.resolvePackage(
            depName,
            String(depVersion),
            name,
            resolved,
            versionRequests,
            visiting,
          );
        }
      }

      // @intent Resolve dependencies-one-of only from package root
      if (metadata['dependencies-one-of']) {
        await this.resolveDependenciesOneOf(
          metadata['dependencies-one-of'],
          name,
          resolved,
          versionRequests,
          visiting,
        );
      }
    } finally {
      visiting.pop();
    }
  }

  /**
   * Resolve dependencies-one-of selections
   * @param oneOfDeps Dependencies-one-of object
   * @param requiredBy Package that requires these dependencies
   * @param resolved Map of already resolved packages
   * @param versionRequests Map tracking version requests
   * @private
   */
  private async resolveDependenciesOneOf(
    oneOfDeps: Record<string, string[]>,
    requiredBy: string,
    resolved: Map<string, ResolvedPackage>,
    versionRequests: Map<string, Array<{ version: string; requiredBy: string }>>,
    visiting: string[],
  ): Promise<void> {
    for (const [category, options] of Object.entries(oneOfDeps)) {
      Logger.debug(`Resolving one-of dependency for category: ${category}`);

      // Select one option
      const selected = await this.selectOneOf(category, options, requiredBy);

      Logger.info(`Selected ${selected} for ${category} (required by ${requiredBy})`);

      // Resolve the selected package
      await this.resolvePackage(
        selected,
        'latest',
        requiredBy,
        resolved,
        versionRequests,
        visiting,
      );
    }
  }

  /**
   * Select one option from dependencies-one-of
   * @param category Category name (e.g., "storage")
   * @param options Array of package options
   * @param requiredBy Package that requires this selection
   * @returns Selected package name
   * @private
   */
  private async selectOneOf(
    category: string,
    options: string[],
    requiredBy: string
  ): Promise<string> {
    // Check if any option is already resolved
    for (const option of options) {
      if (this.preferences[category]) {
        const preferred = this.preferences[category];
        if (options.includes(preferred)) {
          Logger.debug(`Using preference: ${preferred} for ${category}`);
          return preferred;
        }
      }
    }

    // Check if any option is already installed (in future, check local project)
    // For now, we'll skip this check

    // If interactive, prompt user
    if (this.isInteractive && options.length > 1) {
      const answer = await inquirer.prompt([
        {
          type: 'list',
          name: 'selection',
          message: `${requiredBy} requires a ${category} implementation. Choose one:`,
          choices: options,
        },
      ]);

      // Save preference
      this.preferences[category] = answer.selection;

      return answer.selection;
    }

    // Non-interactive: use first option
    Logger.debug(`Non-interactive mode: selecting first option for ${category}`);
    return options[0];
  }

  /**
   * Detect version conflicts in resolved packages
   * @param versionRequests Map of version requests per package
   * @returns Array of conflicts
   * @private
   */
  private detectConflicts(
    versionRequests: Map<string, Array<{ version: string; requiredBy: string }>>
  ): DependencyConflict[] {
    const conflicts: DependencyConflict[] = [];

    for (const [packageName, requests] of versionRequests.entries()) {
      // Get unique versions requested (excluding "latest")
      const versions = new Set(
        requests.filter((r) => r.version !== 'latest').map((r) => r.version)
      );

      // Conflict if more than one specific version requested
      if (versions.size > 1) {
        conflicts.push({
          packageName,
          requestedVersions: requests.filter((r) => r.version !== 'latest'),
        });
      }
    }

    return conflicts;
  }

  /**
   * Log detected conflicts
   * @param conflicts Array of conflicts
   * @private
   */
  private logConflicts(conflicts: DependencyConflict[]): void {
    Logger.error('Dependency conflicts detected:');
    for (const conflict of conflicts) {
      Logger.error(`\n  Package: ${conflict.packageName}`);
      Logger.error('  Conflicting versions:');
      for (const req of conflict.requestedVersions) {
        Logger.error(`    - ${req.version} (required by ${req.requiredBy})`);
      }
    }
  }

  /**
   * Perform topological sort to determine install order
   * @param resolved Map of resolved packages
   * @returns Array of package names in install order
   * @private
   */
  private topologicalSort(resolved: Map<string, ResolvedPackage>): string[] {
    const sorted: string[] = [];
    const visited = new Set<string>();
    const visiting = new Set<string>();

    // Build adjacency list (dependencies)
    const deps = new Map<string, string[]>();
    for (const [name, pkg] of resolved.entries()) {
      deps.set(name, []);

      // @intent Build edges from root dependencies only
      if (pkg.metadata.dependencies) {
        for (const depName of Object.keys(pkg.metadata.dependencies)) {
          if (resolved.has(depName)) {
            deps.get(name)!.push(depName);
          }
        }
      }

      // @intent Include selected root dependencies-one-of options in install order
      if (pkg.metadata['dependencies-one-of']) {
        const oneOfDeps = pkg.metadata['dependencies-one-of'];
        for (const options of Object.values(oneOfDeps)) {
          if (Array.isArray(options)) {
            for (const option of options) {
              if (resolved.has(option)) {
                deps.get(name)!.push(option);
                break; // Only one option should be resolved
              }
            }
          }
        }
      }
    }

    // DFS visit function
    const visit = (name: string): void => {
      if (visited.has(name)) return;

      if (visiting.has(name)) {
        throw new ResolutionError(
          `Circular dependency detected involving ${name}`,
          name
        );
      }

      visiting.add(name);

      // Visit dependencies first
      const packageDeps = deps.get(name) || [];
      for (const dep of packageDeps) {
        visit(dep);
      }

      visiting.delete(name);
      visited.add(name);
      sorted.push(name);
    };

    // Visit all packages
    for (const name of resolved.keys()) {
      visit(name);
    }

    return sorted;
  }

  /**
   * Get user preferences for dependencies-one-of
   * @returns User preferences
   */
  getPreferences(): Record<string, string> {
    return { ...this.preferences };
  }

  /**
   * Set user preference for a category
   * @param category Category name
   * @param package Package name to prefer
   */
  setPreference(category: string, packageName: string): void {
    this.preferences[category] = packageName;
    Logger.debug(`Set preference: ${category} → ${packageName}`);
  }
}


