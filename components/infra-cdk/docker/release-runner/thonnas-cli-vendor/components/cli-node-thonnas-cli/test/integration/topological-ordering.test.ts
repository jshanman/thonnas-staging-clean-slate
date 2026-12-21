/**
 * Integration Tests: Topological Ordering
 * 
 * Tests that verify packages are installed in the correct topological order
 * based on their dependency relationships. This is CRITICAL for Thonnas because
 * some packages modify files created by their dependencies.
 * 
 * Example: docker-compose orchestration must install BEFORE api-nest so that
 *          api-nest can modify the docker-compose.yml file created by docker-compose.
 */

import * as fs from 'fs-extra';
import * as path from 'path';
import { DependencyResolver, ResolutionError } from '../../src/lib/dependency-resolver';
import { RegistryClient } from '../../src/lib/registry-client';
import { Logger } from '../../src/lib/logger';
import { TestWorkspace } from '../helpers/test-workspace';
import { PackageSourceConfigManager } from '../../src/lib/package-source-config';

// Mock RegistryClient for testing
class MockRegistryClient extends RegistryClient {
  private mockPackages: Map<string, any>;

  constructor(mockPackages: Record<string, any>) {
    super({ registryUrl: 'http://mock' });
    this.mockPackages = new Map(Object.entries(mockPackages));
  }

  async resolvePackage(name: string, version: string): Promise<any> {
    const key = version === 'latest' ? name : `${name}@${version}`;
    
    // Check if exact version exists
    if (this.mockPackages.has(key)) {
      return this.mockPackages.get(key);
    }
    
    // Check if package name exists (for latest)
    if (this.mockPackages.has(name)) {
      return this.mockPackages.get(name);
    }

    throw new Error(`Package not found: ${key}`);
  }
}

describe('Integration: Topological Ordering', () => {
  let workspace: TestWorkspace;

  beforeEach(async () => {
    // @intent Force local package mode for tests
    PackageSourceConfigManager.getInstance().useLocalPackages();
    
    // @intent Suppress logger output during tests for cleaner test results
    jest.spyOn(Logger, 'info').mockImplementation();
    jest.spyOn(Logger, 'debug').mockImplementation();
    jest.spyOn(Logger, 'error').mockImplementation();

    workspace = await TestWorkspace.create({ withGit: true });
  });

  afterEach(async () => {
    await workspace.cleanup();
    jest.restoreAllMocks();
  });

  describe('Test 1: Dependencies Install Before Dependents', () => {
    it('should install package-B before package-A when A depends on B', async () => {
      // @intent Verify basic dependency ordering: B must install before A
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
          dependencies: {},
          thonnas: {},
        },
      };

      const registryClient = new MockRegistryClient(mockPackages);
      const resolver = new DependencyResolver(registryClient, { interactive: false });

      // @intent Resolve dependency graph starting from package-A
      const result = await resolver.resolve('@thonnas/package-A', '1.0.0');

      // @intent Verify both packages are in the resolution
      expect(result.packages).toHaveLength(2);
      expect(result.packages.map((p) => p.name)).toContain('@thonnas/package-A');
      expect(result.packages.map((p) => p.name)).toContain('@thonnas/package-B');

      // @intent Verify installation order: B must come before A
      expect(result.installOrder).toEqual([
        '@thonnas/package-B',
        '@thonnas/package-A',
      ]);

      // @intent Find index positions to verify ordering
      const indexB = result.installOrder.indexOf('@thonnas/package-B');
      const indexA = result.installOrder.indexOf('@thonnas/package-A');
      expect(indexB).toBeLessThan(indexA);
    });

    it('should install docker-compose before api-nest in real-world scenario', async () => {
      // @intent Test critical real-world ordering: api-nest modifies docker-compose files
      const mockPackages = {
        '@thonnas/api-nest': {
          name: '@thonnas/api-nest',
          version: '1.0.0',
          dependencies: {
              '@thonnas/infra-docker': '1.0.0',
              '@thonnas/dbt-postgres': '1.0.0',
            },
          thonnas: {},
        },
        '@thonnas/infra-docker': {
          name: '@thonnas/infra-docker',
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

      const result = await resolver.resolve('@thonnas/api-nest', '1.0.0');

      // @intent Verify all 3 packages are resolved
      expect(result.packages).toHaveLength(3);

      // @intent Verify api-nest is LAST (depends on infra-docker and dbt-postgres)
      expect(result.installOrder[result.installOrder.length - 1]).toBe('@thonnas/api-nest');

      // @intent Verify infra-docker comes before api-nest (CRITICAL)
      const dockerComposeIndex = result.installOrder.indexOf('@thonnas/infra-docker');
      const apiNestIndex = result.installOrder.indexOf('@thonnas/api-nest');
      expect(dockerComposeIndex).toBeLessThan(apiNestIndex);
    });
  });

  describe('Test 2: Deep Dependency Chains (A→B→C→D)', () => {
    it('should install packages in order: D, C, B, A for chain A→B→C→D', async () => {
      // @intent Test deep transitive dependency resolution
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

      const result = await resolver.resolve('@thonnas/package-A', '1.0.0');

      // @intent Verify all 4 packages resolved
      expect(result.packages).toHaveLength(4);

      // @intent Verify exact installation order: deepest dependency first
      expect(result.installOrder).toEqual([
        '@thonnas/package-D',
        '@thonnas/package-C',
        '@thonnas/package-B',
        '@thonnas/package-A',
      ]);
    });

    it('should handle 5-level deep dependencies', async () => {
      // @intent Test very deep dependency chains (E→D→C→B→A)
      const mockPackages = {
        '@thonnas/package-E': {
          name: '@thonnas/package-E',
          version: '1.0.0',
          dependencies: { '@thonnas/package-D': '1.0.0' },
          thonnas: {},
        },
        '@thonnas/package-D': {
          name: '@thonnas/package-D',
          version: '1.0.0',
          dependencies: { '@thonnas/package-C': '1.0.0' },
          thonnas: {},
        },
        '@thonnas/package-C': {
          name: '@thonnas/package-C',
          version: '1.0.0',
          dependencies: { '@thonnas/package-B': '1.0.0' },
          thonnas: {},
        },
        '@thonnas/package-B': {
          name: '@thonnas/package-B',
          version: '1.0.0',
          dependencies: { '@thonnas/package-A': '1.0.0' },
          thonnas: {},
        },
        '@thonnas/package-A': {
          name: '@thonnas/package-A',
          version: '1.0.0',
          dependencies: {},
          thonnas: {},
        },
      };

      const registryClient = new MockRegistryClient(mockPackages);
      const resolver = new DependencyResolver(registryClient, { interactive: false });

      const result = await resolver.resolve('@thonnas/package-E', '1.0.0');

      // @intent Verify all 5 packages resolved
      expect(result.packages).toHaveLength(5);

      // @intent Verify deepest package (A) installs first
      expect(result.installOrder[0]).toBe('@thonnas/package-A');

      // @intent Verify root package (E) installs last
      expect(result.installOrder[4]).toBe('@thonnas/package-E');

      // @intent Verify complete order
      expect(result.installOrder).toEqual([
        '@thonnas/package-A',
        '@thonnas/package-B',
        '@thonnas/package-C',
        '@thonnas/package-D',
        '@thonnas/package-E',
      ]);
    });
  });

  describe('Test 3: Diamond Dependencies', () => {
    it('should handle diamond dependency pattern (A→B,C; B→D; C→D)', async () => {
      // @intent Test diamond pattern: shared dependency should install first
      //
      //       A
      //      / \
      //     B   C
      //      \ /
      //       D
      //
      // Expected order: D first, then B and C (any order), then A last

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
          dependencies: {},
          thonnas: {},
        },
      };

      const registryClient = new MockRegistryClient(mockPackages);
      const resolver = new DependencyResolver(registryClient, { interactive: false });

      const result = await resolver.resolve('@thonnas/package-A', '1.0.0');

      // @intent Verify all 4 packages resolved (D not duplicated)
      expect(result.packages).toHaveLength(4);

      // @intent Verify D is installed first
      expect(result.installOrder[0]).toBe('@thonnas/package-D');

      // @intent Verify A is installed last
      expect(result.installOrder[3]).toBe('@thonnas/package-A');

      // @intent Verify B and C are in middle (after D, before A)
      const indexD = result.installOrder.indexOf('@thonnas/package-D');
      const indexB = result.installOrder.indexOf('@thonnas/package-B');
      const indexC = result.installOrder.indexOf('@thonnas/package-C');
      const indexA = result.installOrder.indexOf('@thonnas/package-A');

      expect(indexD).toBe(0);
      expect(indexB).toBeGreaterThan(indexD);
      expect(indexB).toBeLessThan(indexA);
      expect(indexC).toBeGreaterThan(indexD);
      expect(indexC).toBeLessThan(indexA);
    });

    it('should handle complex diamond with multiple shared dependencies', async () => {
      // @intent Test complex diamond:
      //       A
      //      /|\
      //     B C D
      //     |X|X|  (all depend on E and F)
      //      E F
      //
      // E and F must install first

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
              '@thonnas/package-F': '1.0.0',
            },
          thonnas: {},
        },
        '@thonnas/package-C': {
          name: '@thonnas/package-C',
          version: '1.0.0',
          dependencies: {
              '@thonnas/package-E': '1.0.0',
              '@thonnas/package-F': '1.0.0',
            },
          thonnas: {},
        },
        '@thonnas/package-D': {
          name: '@thonnas/package-D',
          version: '1.0.0',
          dependencies: {
              '@thonnas/package-E': '1.0.0',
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

      // @intent Verify all 6 packages resolved (no duplicates)
      expect(result.packages).toHaveLength(6);

      // @intent Verify E and F are in first two positions
      expect(result.installOrder.slice(0, 2)).toContain('@thonnas/package-E');
      expect(result.installOrder.slice(0, 2)).toContain('@thonnas/package-F');

      // @intent Verify A is last
      expect(result.installOrder[5]).toBe('@thonnas/package-A');

      // @intent Verify B, C, D come after E and F, before A
      const indexE = result.installOrder.indexOf('@thonnas/package-E');
      const indexF = result.installOrder.indexOf('@thonnas/package-F');
      const indexB = result.installOrder.indexOf('@thonnas/package-B');
      const indexC = result.installOrder.indexOf('@thonnas/package-C');
      const indexD = result.installOrder.indexOf('@thonnas/package-D');
      const indexA = result.installOrder.indexOf('@thonnas/package-A');

      expect(indexB).toBeGreaterThan(Math.max(indexE, indexF));
      expect(indexC).toBeGreaterThan(Math.max(indexE, indexF));
      expect(indexD).toBeGreaterThan(Math.max(indexE, indexF));

      expect(indexB).toBeLessThan(indexA);
      expect(indexC).toBeLessThan(indexA);
      expect(indexD).toBeLessThan(indexA);
    });
  });

  describe('Error Cases: Circular Dependencies', () => {
    it('should detect and reject circular dependency (A→B→A)', async () => {
      // @intent Verify circular dependency detection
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

      // @intent Expect ResolutionError when circular dependency detected
      await expect(
        resolver.resolve('@thonnas/package-A', '1.0.0')
      ).rejects.toThrow(ResolutionError);

      await expect(
        resolver.resolve('@thonnas/package-A', '1.0.0')
      ).rejects.toThrow(/circular dependency/i);
    });

    it('should detect circular dependency in longer chains (A→B→C→A)', async () => {
      // @intent Test circular dependency detection in deeper chains
      const mockPackages = {
        '@thonnas/package-A': {
          name: '@thonnas/package-A',
          version: '1.0.0',
          dependencies: { '@thonnas/package-B': '1.0.0' },
          thonnas: {},
        },
        '@thonnas/package-B': {
          name: '@thonnas/package-B',
          version: '1.0.0',
          dependencies: { '@thonnas/package-C': '1.0.0' },
          thonnas: {},
        },
        '@thonnas/package-C': {
          name: '@thonnas/package-C',
          version: '1.0.0',
          dependencies: { '@thonnas/package-A': '1.0.0' },
          thonnas: {},
        },
      };

      const registryClient = new MockRegistryClient(mockPackages);
      const resolver = new DependencyResolver(registryClient, { interactive: false });

      // @intent Expect error for 3-package circular chain
      await expect(
        resolver.resolve('@thonnas/package-A', '1.0.0')
      ).rejects.toThrow(/circular dependency/i);
    });
  });
});


