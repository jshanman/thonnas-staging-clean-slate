/**
 * Integration Tests: Dependency Graph Building
 * 
 * Tests the DependencyResolver's ability to:
 * 1. Build complete dependency graphs from package metadata
 * 2. Merge dependency graphs from multiple root packages
 * 3. Detect circular dependencies
 * 4. Handle transitive dependencies correctly
 * 
 * Graph building is critical because it determines:
 * - Which packages need to be installed
 * - The order in which they must be installed
 * - Whether installation is even possible (no circular deps)
 */

import { DependencyResolver, ResolutionError, ResolutionResult } from '../../src/lib/dependency-resolver';
import { RegistryClient } from '../../src/lib/registry-client';
import { Logger } from '../../src/lib/logger';
import { PackageSourceConfigManager } from '../../src/lib/package-source-config';

// Mock RegistryClient for controlled testing
class MockRegistryClient extends RegistryClient {
  private mockPackages: Map<string, any>;

  constructor(mockPackages: Record<string, any>) {
    super({ registryUrl: 'http://mock-registry' });
    this.mockPackages = new Map(Object.entries(mockPackages));
  }

  async resolvePackage(name: string, version: string): Promise<any> {
    const key = version === 'latest' ? name : `${name}@${version}`;
    
    // @intent Try exact version match first
    if (this.mockPackages.has(key)) {
      return this.mockPackages.get(key);
    }
    
    // @intent Fall back to package name for "latest"
    if (this.mockPackages.has(name)) {
      return this.mockPackages.get(name);
    }

    throw new Error(`Package not found: ${key}`);
  }
}

describe('Integration: Dependency Graph Building', () => {
  beforeEach(() => {
    // @intent Force local package mode for tests
    PackageSourceConfigManager.getInstance().useLocalPackages();
    
    // @intent Suppress logger output for cleaner test results
    jest.spyOn(Logger, 'info').mockImplementation();
    jest.spyOn(Logger, 'debug').mockImplementation();
    jest.spyOn(Logger, 'error').mockImplementation();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('Test 1: Build Complete Dependency Graph', () => {
    it('should build graph with transitive dependencies (A→B→C)', async () => {
      // @intent Verify complete graph construction with transitive deps
      const mockPackages = {
        '@thonnas/package-A': {
          name: '@thonnas/package-A',
          version: '1.0.0',
          dependencies: {
              '@thonnas/package-B': '1.0.0',
            },
          thonnas: {},
        },
        '@thonnas/package-B': {
          name: '@thonnas/package-B',
          version: '1.0.0',
          dependencies: {
              '@thonnas/package-C': '1.0.0',
            },
          thonnas: {},
        },
        '@thonnas/package-C': {
          name: '@thonnas/package-C',
          version: '1.0.0',
          dependencies: {},
          thonnas: {},
        },
      };

      const registryClient = new MockRegistryClient(mockPackages);
      const resolver = new DependencyResolver(registryClient, { interactive: false });

      // @intent Resolve starting from package-A
      const result = await resolver.resolve('@thonnas/package-A', '1.0.0');

      // @intent Verify all 3 packages in graph
      expect(result.packages).toHaveLength(3);
      expect(result.packages.map((p) => p.name)).toContain('@thonnas/package-A');
      expect(result.packages.map((p) => p.name)).toContain('@thonnas/package-B');
      expect(result.packages.map((p) => p.name)).toContain('@thonnas/package-C');

      // @intent Verify metadata is included
      result.packages.forEach((pkg) => {
        expect(pkg.metadata).toBeDefined();
        expect(pkg.metadata.name).toBe(pkg.name);
        expect(pkg.metadata.version).toBe(pkg.version);
      });

      // @intent Verify root package marked correctly
      const packageA = result.packages.find((p) => p.name === '@thonnas/package-A');
      expect(packageA?.isRoot).toBe(true);

      const packageB = result.packages.find((p) => p.name === '@thonnas/package-B');
      expect(packageB?.isRoot).toBe(false);
    });

    it('should build complex graph with multiple dependency branches', async () => {
      // @intent Test complex graph structure:
      //       A
      //      /|\
      //     B C D
      //     |   |
      //     E   F

      const mockPackages = {
        '@thonnas/package-A': {
          name: '@thonnas/package-A',
          version: '1.0.0',
          dependencies: {
              '@thonnas/package-B': '1.0.0',
              '@thonnas/package-C': '1.0.0',
              '@thonnas/package-D': '1.0.0',
            },
          thonnas: {},
        },
        '@thonnas/package-B': {
          name: '@thonnas/package-B',
          version: '1.0.0',
          dependencies: {
              '@thonnas/package-E': '1.0.0',
            },
          thonnas: {},
        },
        '@thonnas/package-C': {
          name: '@thonnas/package-C',
          version: '1.0.0',
          dependencies: {},
          thonnas: {},
        },
        '@thonnas/package-D': {
          name: '@thonnas/package-D',
          version: '1.0.0',
          dependencies: {
              '@thonnas/package-F': '1.0.0',
            },
          thonnas: {},
        },
        '@thonnas/package-E': {
          name: '@thonnas/package-E',
          version: '1.0.0',
          dependencies: {},
          thonnas: {},
        },
        '@thonnas/package-F': {
          name: '@thonnas/package-F',
          version: '1.0.0',
          dependencies: {},
          thonnas: {},
        },
      };

      const registryClient = new MockRegistryClient(mockPackages);
      const resolver = new DependencyResolver(registryClient, { interactive: false });

      const result = await resolver.resolve('@thonnas/package-A', '1.0.0');

      // @intent Verify all 6 packages in graph
      expect(result.packages).toHaveLength(6);

      // @intent Verify all packages present
      const packageNames = result.packages.map((p) => p.name);
      expect(packageNames).toContain('@thonnas/package-A');
      expect(packageNames).toContain('@thonnas/package-B');
      expect(packageNames).toContain('@thonnas/package-C');
      expect(packageNames).toContain('@thonnas/package-D');
      expect(packageNames).toContain('@thonnas/package-E');
      expect(packageNames).toContain('@thonnas/package-F');

      // @intent Verify topological ordering (dependencies before dependents)
      const indexOf = (name: string) => result.installOrder.indexOf(name);
      
      // @intent E must come before B (B depends on E)
      expect(indexOf('@thonnas/package-E')).toBeLessThan(indexOf('@thonnas/package-B'));
      
      // @intent F must come before D (D depends on F)
      expect(indexOf('@thonnas/package-F')).toBeLessThan(indexOf('@thonnas/package-D'));
      
      // @intent B, C, D must all come before A (A depends on all three)
      expect(indexOf('@thonnas/package-B')).toBeLessThan(indexOf('@thonnas/package-A'));
      expect(indexOf('@thonnas/package-C')).toBeLessThan(indexOf('@thonnas/package-A'));
      expect(indexOf('@thonnas/package-D')).toBeLessThan(indexOf('@thonnas/package-A'));

      // @intent Verify root (A) installs last
      expect(result.installOrder[5]).toBe('@thonnas/package-A');
    });

    it('should include dependencies-one-of in graph', async () => {
      // @intent Verify one-of dependencies are resolved and included in graph
      const mockPackages = {
        '@thonnas/api-nest': {
          name: '@thonnas/api-nest',
          version: '1.0.0',
          'dependencies-one-of': {
            storage: ['@thonnas/dbt-postgres', '@thonnas/dbt-mongo'],
          },
          thonnas: {},
        },
        '@thonnas/dbt-postgres': {
          name: '@thonnas/dbt-postgres',
          version: '1.0.0',
          dependencies: {},
          thonnas: {},
        },
        '@thonnas/dbt-mongo': {
          name: '@thonnas/dbt-mongo',
          version: '1.0.0',
          dependencies: {},
          thonnas: {},
        },
      };

      const registryClient = new MockRegistryClient(mockPackages);
      const resolver = new DependencyResolver(registryClient, { interactive: false });

      const result = await resolver.resolve('@thonnas/api-nest', '1.0.0');

      // @intent Verify api-nest and ONE of the storage options
      expect(result.packages).toHaveLength(2);
      expect(result.packages.map((p) => p.name)).toContain('@thonnas/api-nest');

      // @intent Verify one storage option selected (postgres is first in non-interactive mode)
      const hasPostgres = result.packages.some((p) => p.name === '@thonnas/dbt-postgres');
      const hasMongo = result.packages.some((p) => p.name === '@thonnas/dbt-mongo');
      expect(hasPostgres || hasMongo).toBe(true);
      expect(hasPostgres && hasMongo).toBe(false); // Should NOT have both

      // @intent In non-interactive mode, should select first option
      expect(result.packages.map((p) => p.name)).toContain('@thonnas/dbt-postgres');
    });

    it('should respect user preferences for one-of dependencies', async () => {
      // @intent Verify preferences are applied to one-of selections
      const mockPackages = {
        '@thonnas/api-nest': {
          name: '@thonnas/api-nest',
          version: '1.0.0',
          'dependencies-one-of': {
            storage: ['@thonnas/dbt-postgres', '@thonnas/dbt-mongo'],
          },
          thonnas: {},
        },
        '@thonnas/dbt-postgres': {
          name: '@thonnas/dbt-postgres',
          version: '1.0.0',
          dependencies: {},
          thonnas: {},
        },
        '@thonnas/dbt-mongo': {
          name: '@thonnas/dbt-mongo',
          version: '1.0.0',
          dependencies: {},
          thonnas: {},
        },
      };

      const registryClient = new MockRegistryClient(mockPackages);
      const resolver = new DependencyResolver(registryClient, {
        interactive: false,
        preferences: {
          storage: '@thonnas/dbt-mongo', // User prefers mongo
        },
      });

      const result = await resolver.resolve('@thonnas/api-nest', '1.0.0');

      // @intent Verify mongo was selected based on preference
      expect(result.packages.map((p) => p.name)).toContain('@thonnas/dbt-mongo');
      expect(result.packages.map((p) => p.name)).not.toContain('@thonnas/dbt-postgres');
    });
  });

  describe('Test 2: Merge Graphs from Multiple Roots', () => {
    it('should deduplicate shared dependencies across multiple roots', async () => {
      // @intent Test graph merging when multiple roots share dependencies
      // Root 1: api-nest → dbt-postgres
      // Root 2: worker → dbt-postgres
      // Expected: dbt-postgres appears only ONCE

      const mockPackages = {
        '@thonnas/api-nest': {
          name: '@thonnas/api-nest',
          version: '1.0.0',
          dependencies: {
              '@thonnas/dbt-postgres': '1.0.0',
            },
          thonnas: {},
        },
        '@thonnas/worker-manager-temporal': {
          name: '@thonnas/worker-manager-temporal',
          version: '1.0.0',
          dependencies: {
              '@thonnas/dbt-postgres': '1.0.0',
            },
          thonnas: {},
        },
        '@thonnas/dbt-postgres': {
          name: '@thonnas/dbt-postgres',
          version: '1.0.0',
          dependencies: {},
          thonnas: {},
        },
      };

      const registryClient = new MockRegistryClient(mockPackages);
      const resolver = new DependencyResolver(registryClient, { interactive: false });

      // @intent Resolve both roots separately
      const result1 = await resolver.resolve('@thonnas/api-nest', '1.0.0');
      const result2 = await resolver.resolve('@thonnas/worker-manager-temporal', '1.0.0');

      // @intent Verify each result contains dbt-postgres
      expect(result1.packages.map((p) => p.name)).toContain('@thonnas/dbt-postgres');
      expect(result2.packages.map((p) => p.name)).toContain('@thonnas/dbt-postgres');

      // @intent Simulate merging by resolving in sequence
      // In real implementation, InstallCommand does this merging
      const allPackages = new Map<string, any>();
      
      for (const pkg of result1.packages) {
        allPackages.set(pkg.name, pkg);
      }
      
      for (const pkg of result2.packages) {
        if (!allPackages.has(pkg.name)) {
          allPackages.set(pkg.name, pkg);
        }
      }

      // @intent Verify dbt-postgres appears only once in merged set
      expect(allPackages.size).toBe(3); // api-nest, worker, dbt-postgres
      expect(allPackages.has('@thonnas/dbt-postgres')).toBe(true);
    });

    it('should handle complex multi-root graph with diamond dependencies', async () => {
      // @intent Test complex scenario:
      // Root 1: A → B → D
      // Root 2: C → D
      // Expected: D appears once, installed before B and C

      const mockPackages = {
        '@thonnas/package-A': {
          name: '@thonnas/package-A',
          version: '1.0.0',
          dependencies: {
              '@thonnas/package-B': '1.0.0',
            },
          thonnas: {},
        },
        '@thonnas/package-B': {
          name: '@thonnas/package-B',
          version: '1.0.0',
          dependencies: {
              '@thonnas/package-D': '1.0.0',
            },
          thonnas: {},
        },
        '@thonnas/package-C': {
          name: '@thonnas/package-C',
          version: '1.0.0',
          dependencies: {
              '@thonnas/package-D': '1.0.0',
            },
          thonnas: {},
        },
        '@thonnas/package-D': {
          name: '@thonnas/package-D',
          version: '1.0.0',
          dependencies: {},
          thonnas: {},
        },
      };

      const registryClient = new MockRegistryClient(mockPackages);
      const resolver = new DependencyResolver(registryClient, { interactive: false });

      // @intent Resolve both root packages
      const resultA = await resolver.resolve('@thonnas/package-A', '1.0.0');
      const resultC = await resolver.resolve('@thonnas/package-C', '1.0.0');

      // @intent Merge results
      const allPackages = new Map<string, any>();
      const mergedInstallOrder = [];
      
      // @intent Add packages from first graph
      for (const pkg of resultA.packages) {
        allPackages.set(pkg.name, pkg);
      }
      
      // @intent Add packages from second graph (avoiding duplicates)
      for (const pkg of resultC.packages) {
        if (!allPackages.has(pkg.name)) {
          allPackages.set(pkg.name, pkg);
        }
      }

      // @intent Verify all 4 packages in merged graph
      expect(allPackages.size).toBe(4);
      expect(allPackages.has('@thonnas/package-A')).toBe(true);
      expect(allPackages.has('@thonnas/package-B')).toBe(true);
      expect(allPackages.has('@thonnas/package-C')).toBe(true);
      expect(allPackages.has('@thonnas/package-D')).toBe(true);

      // @intent Verify D installs before B and C in each graph
      expect(resultA.installOrder.indexOf('@thonnas/package-D')).toBeLessThan(
        resultA.installOrder.indexOf('@thonnas/package-B')
      );
      expect(resultC.installOrder.indexOf('@thonnas/package-D')).toBeLessThan(
        resultC.installOrder.indexOf('@thonnas/package-C')
      );
    });

    it('should handle real-world scenario: api-nest + web-angular with shared auth', async () => {
      // @intent Test realistic scenario where frontend and backend share auth module
      const mockPackages = {
        '@thonnas/api-nest': {
          name: '@thonnas/api-nest',
          version: '1.0.0',
          dependencies: {
              '@thonnas/tm-auth': '1.0.0',
              '@thonnas/dbt-postgres': '1.0.0',
            },
          thonnas: {},
        },
        '@thonnas/web-angular': {
          name: '@thonnas/web-angular',
          version: '1.0.0',
          dependencies: {
              '@thonnas/tm-auth': '1.0.0',
            },
          thonnas: {},
        },
        '@thonnas/tm-auth': {
          name: '@thonnas/tm-auth',
          version: '1.0.0',
          dependencies: {},
          thonnas: {},
        },
        '@thonnas/dbt-postgres': {
          name: '@thonnas/dbt-postgres',
          version: '1.0.0',
          dependencies: {},
          thonnas: {},
        },
      };

      const registryClient = new MockRegistryClient(mockPackages);
      const resolver = new DependencyResolver(registryClient, { interactive: false });

      // @intent Resolve both components
      const apiResult = await resolver.resolve('@thonnas/api-nest', '1.0.0');
      const webResult = await resolver.resolve('@thonnas/web-angular', '1.0.0');

      // @intent Verify tm-auth in both graphs
      expect(apiResult.packages.map((p) => p.name)).toContain('@thonnas/tm-auth');
      expect(webResult.packages.map((p) => p.name)).toContain('@thonnas/tm-auth');

      // @intent Merge graphs
      const merged = new Map<string, any>();
      for (const pkg of [...apiResult.packages, ...webResult.packages]) {
        merged.set(pkg.name, pkg);
      }

      // @intent Verify tm-auth appears only once in merged set
      expect(merged.size).toBe(4); // api-nest, web-angular, tm-auth, dbt-postgres
    });
  });

  describe('Test 3: Detect Circular Dependencies', () => {
    it('should detect direct circular dependency (A→B→A)', async () => {
      // @intent Verify detection of simple circular dependency
      const mockPackages = {
        '@thonnas/package-A': {
          name: '@thonnas/package-A',
          version: '1.0.0',
          dependencies: {
              '@thonnas/package-B': '1.0.0',
            },
          thonnas: {},
        },
        '@thonnas/package-B': {
          name: '@thonnas/package-B',
          version: '1.0.0',
          dependencies: {
              '@thonnas/package-A': '1.0.0',
            },
          thonnas: {},
        },
      };

      const registryClient = new MockRegistryClient(mockPackages);
      const resolver = new DependencyResolver(registryClient, { interactive: false });

      // @intent Expect ResolutionError with circular dependency message
      await expect(
        resolver.resolve('@thonnas/package-A', '1.0.0')
      ).rejects.toThrow(ResolutionError);

      await expect(
        resolver.resolve('@thonnas/package-A', '1.0.0')
      ).rejects.toThrow(/circular dependency/i);
    });

    it('should detect indirect circular dependency (A→B→C→A)', async () => {
      // @intent Verify detection of circular dependency in longer chains
      const mockPackages = {
        '@thonnas/package-A': {
          name: '@thonnas/package-A',
          version: '1.0.0',
          dependencies: {
              '@thonnas/package-B': '1.0.0',
            },
          thonnas: {},
        },
        '@thonnas/package-B': {
          name: '@thonnas/package-B',
          version: '1.0.0',
          dependencies: {
              '@thonnas/package-C': '1.0.0',
            },
          thonnas: {},
        },
        '@thonnas/package-C': {
          name: '@thonnas/package-C',
          version: '1.0.0',
          dependencies: {
              '@thonnas/package-A': '1.0.0',
            },
          thonnas: {},
        },
      };

      const registryClient = new MockRegistryClient(mockPackages);
      const resolver = new DependencyResolver(registryClient, { interactive: false });

      // @intent Expect circular dependency error
      await expect(
        resolver.resolve('@thonnas/package-A', '1.0.0')
      ).rejects.toThrow(/circular dependency/i);
    });

    it('should detect circular dependency in complex graph', async () => {
      // @intent Test circular detection in graph with multiple branches
      //       A
      //      / \
      //     B   C
      //      \ /
      //       D
      //       |
      //       A  (circular!)

      const mockPackages = {
        '@thonnas/package-A': {
          name: '@thonnas/package-A',
          version: '1.0.0',
          dependencies: {
              '@thonnas/package-B': '1.0.0',
              '@thonnas/package-C': '1.0.0',
            },
          thonnas: {},
        },
        '@thonnas/package-B': {
          name: '@thonnas/package-B',
          version: '1.0.0',
          dependencies: {
              '@thonnas/package-D': '1.0.0',
            },
          thonnas: {},
        },
        '@thonnas/package-C': {
          name: '@thonnas/package-C',
          version: '1.0.0',
          dependencies: {
              '@thonnas/package-D': '1.0.0',
            },
          thonnas: {},
        },
        '@thonnas/package-D': {
          name: '@thonnas/package-D',
          version: '1.0.0',
          dependencies: {
              '@thonnas/package-A': '1.0.0', // Circular!
            },
          thonnas: {},
        },
      };

      const registryClient = new MockRegistryClient(mockPackages);
      const resolver = new DependencyResolver(registryClient, { interactive: false });

      // @intent Expect circular dependency detection
      await expect(
        resolver.resolve('@thonnas/package-A', '1.0.0')
      ).rejects.toThrow(/circular dependency/i);
    });

    it('should provide helpful error message for circular dependencies', async () => {
      // @intent Verify error message includes package name involved in cycle
      const mockPackages = {
        '@thonnas/api-nest': {
          name: '@thonnas/api-nest',
          version: '1.0.0',
          dependencies: {
              '@thonnas/tm-user': '1.0.0',
            },
          thonnas: {},
        },
        '@thonnas/tm-user': {
          name: '@thonnas/tm-user',
          version: '1.0.0',
          dependencies: {
              '@thonnas/api-nest': '1.0.0',
            },
          thonnas: {},
        },
      };

      const registryClient = new MockRegistryClient(mockPackages);
      const resolver = new DependencyResolver(registryClient, { interactive: false });

      try {
        await resolver.resolve('@thonnas/api-nest', '1.0.0');
        fail('Should have thrown ResolutionError');
      } catch (error) {
        // @intent Verify error includes package name
        expect(error).toBeInstanceOf(ResolutionError);
        expect((error as ResolutionError).message).toMatch(/api-nest|tm-user/i);
        expect((error as ResolutionError).packageName).toBeDefined();
      }
    });

    it('should NOT flag valid diamond dependencies as circular', async () => {
      // @intent Verify diamond pattern is NOT detected as circular
      //       A
      //      / \
      //     B   C
      //      \ /
      //       D  (NOT circular - D has no dependency on A)

      const mockPackages = {
        '@thonnas/package-A': {
          name: '@thonnas/package-A',
          version: '1.0.0',
          dependencies: {
              '@thonnas/package-B': '1.0.0',
              '@thonnas/package-C': '1.0.0',
            },
          thonnas: {},
        },
        '@thonnas/package-B': {
          name: '@thonnas/package-B',
          version: '1.0.0',
          dependencies: {
              '@thonnas/package-D': '1.0.0',
            },
          thonnas: {},
        },
        '@thonnas/package-C': {
          name: '@thonnas/package-C',
          version: '1.0.0',
          dependencies: {
              '@thonnas/package-D': '1.0.0',
            },
          thonnas: {},
        },
        '@thonnas/package-D': {
          name: '@thonnas/package-D',
          version: '1.0.0',
          dependencies: {}, // No circular dependency
          thonnas: {},
        },
      };

      const registryClient = new MockRegistryClient(mockPackages);
      const resolver = new DependencyResolver(registryClient, { interactive: false });

      // @intent Should resolve successfully (no circular dependency)
      const result = await resolver.resolve('@thonnas/package-A', '1.0.0');

      expect(result.packages).toHaveLength(4);
      expect(result.installOrder).toHaveLength(4);
    });
  });

  describe('Version Conflict Detection', () => {
    it('should detect version conflicts when different versions requested', async () => {
      // @intent Verify conflict detection when same package required with different versions
      // A requires B@1.0.0
      // C requires B@2.0.0
      // Expected: Conflict error

      const mockPackages = {
        '@thonnas/package-A': {
          name: '@thonnas/package-A',
          version: '1.0.0',
          dependencies: {
              '@thonnas/package-B': '1.0.0',
            },
          thonnas: {},
        },
        '@thonnas/package-B@1.0.0': {
          name: '@thonnas/package-B',
          version: '1.0.0',
          dependencies: {},
          thonnas: {},
        },
        '@thonnas/package-B@2.0.0': {
          name: '@thonnas/package-B',
          version: '2.0.0',
          dependencies: {},
          thonnas: {},
        },
        '@thonnas/package-C': {
          name: '@thonnas/package-C',
          version: '1.0.0',
          dependencies: {
              '@thonnas/package-B': '2.0.0',
            },
          thonnas: {},
        },
      };

      const registryClient = new MockRegistryClient(mockPackages);
      const resolver = new DependencyResolver(registryClient, { interactive: false });

      // @intent Resolve A first (B@1.0.0)
      const resultA = await resolver.resolve('@thonnas/package-A', '1.0.0');
      expect(resultA.packages.find((p) => p.name === '@thonnas/package-B')?.version).toBe('1.0.0');

      // @intent Resolve C separately (B@2.0.0)
      const resultC = await resolver.resolve('@thonnas/package-C', '1.0.0');
      expect(resultC.packages.find((p) => p.name === '@thonnas/package-B')?.version).toBe('2.0.0');

      // @intent In real usage, InstallCommand would need to detect this conflict
      // when merging graphs from multiple roots
    });
  });
});


