/**
 * Dependency Resolver Tests
 */

import { DependencyResolver, ResolutionError } from '../dependency-resolver';
import { RegistryClient, RegistryPackageMetadata, RegistryPackageDocument } from '../registry-client';
import nock from 'nock';

// Mock inquirer
jest.mock('inquirer', () => ({
  prompt: jest.fn(),
}));

import inquirer from 'inquirer';

/**
 * Helper to create a full package document from metadata
 * This is what GET /{package} returns for "latest" version requests
 */
function createPackageDocument(metadata: RegistryPackageMetadata): RegistryPackageDocument {
  return {
    name: metadata.name,
    'dist-tags': {
      latest: metadata.version,
    },
    versions: {
      [metadata.version]: metadata,
    },
    time: {
      created: new Date().toISOString(),
      modified: new Date().toISOString(),
      [metadata.version]: new Date().toISOString(),
    },
  };
}

describe('DependencyResolver', () => {
  let resolver: DependencyResolver;
  let registryClient: RegistryClient;
  const registryUrl = 'https://test-registry.thonnas.io';

  beforeAll(() => {
    nock.disableNetConnect();
  });

  afterAll(() => {
    nock.enableNetConnect();
  });

  beforeEach(() => {
    nock.cleanAll();
    registryClient = new RegistryClient({
      registryUrl,
      maxRetries: 1,
    });
    resolver = new DependencyResolver(registryClient, {
      interactive: false, // Non-interactive for tests
    });
    jest.clearAllMocks();
  });

  afterEach(() => {
    nock.cleanAll();
  });

  describe('Simple Dependency Resolution', () => {
    it('should resolve a package with no dependencies', async () => {
      const mockPackage: RegistryPackageMetadata = {
        name: '@thonnas/simple-package',
        version: '1.0.0',
        dist: {
          tarball: 'http://example.com/package.tgz',
          shasum: 'abc123',
          size: 1024,
        },
      };

      nock(registryUrl)
        .get('/registry/thonnas/simple-package')
        .reply(200, createPackageDocument(mockPackage));

      const result = await resolver.resolve('@thonnas/simple-package', 'latest');

      expect(result.packages).toHaveLength(1);
      expect(result.packages[0].name).toBe('@thonnas/simple-package');
      expect(result.packages[0].isRoot).toBe(true);
      expect(result.installOrder).toEqual(['@thonnas/simple-package']);
    });

    it('should not resolve optionalDependencies transitively', async () => {
      const rootPackage: RegistryPackageMetadata = {
        name: '@thonnas/tm-user',
        version: '1.0.0',
        dist: { tarball: '', shasum: '', size: 0 },
        dependencies: {
          '@thonnas/sdk-thonnas': '0.1.0',
        },
        optionalDependencies: {
          '@thonnas/mobile-flutter': '1.0.0',
        },
      };

      const sdkPackage: RegistryPackageMetadata = {
        name: '@thonnas/sdk-thonnas',
        version: '0.1.0',
        dist: { tarball: '', shasum: '', size: 0 },
      };

      nock(registryUrl)
        .get('/registry/thonnas/tm-user')
        .reply(200, createPackageDocument(rootPackage));

      nock(registryUrl)
        .get('/registry/thonnas/sdk-thonnas')
        .reply(200, createPackageDocument(sdkPackage));

      const result = await resolver.resolve('@thonnas/tm-user', 'latest');

      expect(result.packages.map((pkg) => pkg.name)).toEqual([
        '@thonnas/tm-user',
        '@thonnas/sdk-thonnas',
      ]);
      expect(result.packages.some((pkg) => pkg.name === '@thonnas/mobile-flutter')).toBe(false);
    });

    it('should resolve a package with one dependency', async () => {
      const rootPackage: RegistryPackageMetadata = {
        name: '@thonnas/root-package',
        version: '1.0.0',
        dist: { tarball: '', shasum: '', size: 0 },
        dependencies: {
          '@thonnas/dep-package': '1.0.0',
        },
      };

      const depPackage: RegistryPackageMetadata = {
        name: '@thonnas/dep-package',
        version: '1.0.0',
        dist: { tarball: '', shasum: '', size: 0 },
      };

      nock(registryUrl)
        .get('/registry/thonnas/root-package')
        .reply(200, createPackageDocument(rootPackage));

      nock(registryUrl)
        .get('/registry/thonnas/dep-package')
        .reply(200, createPackageDocument(depPackage));

      const result = await resolver.resolve('@thonnas/root-package', 'latest');

      expect(result.packages).toHaveLength(2);
      expect(result.installOrder).toEqual([
        '@thonnas/dep-package',
        '@thonnas/root-package',
      ]);
    });
  });

  describe('Topological Sort', () => {
    it('should install dependencies before dependents', async () => {
      // A → B → C (A depends on B, B depends on C)
      const packageA: RegistryPackageMetadata = {
        name: '@thonnas/package-a',
        version: '1.0.0',
        dist: { tarball: '', shasum: '', size: 0 },
        dependencies: {
          '@thonnas/package-b': '1.0.0',
        },
      };

      const packageB: RegistryPackageMetadata = {
        name: '@thonnas/package-b',
        version: '1.0.0',
        dist: { tarball: '', shasum: '', size: 0 },
        dependencies: {
          '@thonnas/package-c': '1.0.0',
        },
      };

      const packageC: RegistryPackageMetadata = {
        name: '@thonnas/package-c',
        version: '1.0.0',
        dist: { tarball: '', shasum: '', size: 0 },
      };

      nock(registryUrl)
        .get('/registry/thonnas/package-a')
        .reply(200, createPackageDocument(packageA));

      nock(registryUrl)
        .get('/registry/thonnas/package-b')
        .reply(200, createPackageDocument(packageB));

      nock(registryUrl)
        .get('/registry/thonnas/package-c')
        .reply(200, createPackageDocument(packageC));

      const result = await resolver.resolve('@thonnas/package-a', 'latest');

      expect(result.packages).toHaveLength(3);
      expect(result.installOrder).toEqual([
        '@thonnas/package-c',
        '@thonnas/package-b',
        '@thonnas/package-a',
      ]);
    });

    it('should handle diamond dependency pattern', async () => {
      // A → B, A → C, B → D, C → D
      const packageA: RegistryPackageMetadata = {
        name: '@thonnas/package-a',
        version: '1.0.0',
        dist: { tarball: '', shasum: '', size: 0 },
        dependencies: {
          '@thonnas/package-b': '1.0.0',
          '@thonnas/package-c': '1.0.0',
        },
      };

      const packageB: RegistryPackageMetadata = {
        name: '@thonnas/package-b',
        version: '1.0.0',
        dist: { tarball: '', shasum: '', size: 0 },
        dependencies: {
          '@thonnas/package-d': '1.0.0',
        },
      };

      const packageC: RegistryPackageMetadata = {
        name: '@thonnas/package-c',
        version: '1.0.0',
        dist: { tarball: '', shasum: '', size: 0 },
        dependencies: {
          '@thonnas/package-d': '1.0.0',
        },
      };

      const packageD: RegistryPackageMetadata = {
        name: '@thonnas/package-d',
        version: '1.0.0',
        dist: { tarball: '', shasum: '', size: 0 },
      };

      nock(registryUrl)
        .get('/registry/thonnas/package-a')
        .reply(200, createPackageDocument(packageA));

      nock(registryUrl)
        .get('/registry/thonnas/package-b')
        .reply(200, createPackageDocument(packageB));

      nock(registryUrl)
        .get('/registry/thonnas/package-c')
        .reply(200, createPackageDocument(packageC));

      nock(registryUrl)
        .get('/registry/thonnas/package-d')
        .times(2) // D is requested by both B and C
        .reply(200, createPackageDocument(packageD));

      const result = await resolver.resolve('@thonnas/package-a', 'latest');

      expect(result.packages).toHaveLength(4);
      // D must be before B and C, and B and C must be before A
      const order = result.installOrder;
      const dIndex = order.indexOf('@thonnas/package-d');
      const bIndex = order.indexOf('@thonnas/package-b');
      const cIndex = order.indexOf('@thonnas/package-c');
      const aIndex = order.indexOf('@thonnas/package-a');

      expect(dIndex).toBeLessThan(bIndex);
      expect(dIndex).toBeLessThan(cIndex);
      expect(bIndex).toBeLessThan(aIndex);
      expect(cIndex).toBeLessThan(aIndex);
    });
  });

  describe('Dependencies-One-Of Resolution', () => {
    it('should resolve dependencies-one-of with non-interactive default', async () => {
      const rootPackage: RegistryPackageMetadata = {
        name: '@thonnas/root-package',
        version: '1.0.0',
        dist: { tarball: '', shasum: '', size: 0 },
        'dependencies-one-of': {
          storage: ['@thonnas/storage-postgres', '@thonnas/storage-mongodb'],
        },
      };

      const storagePackage: RegistryPackageMetadata = {
        name: '@thonnas/storage-postgres',
        version: '1.0.0',
        dist: { tarball: '', shasum: '', size: 0 },
      };

      nock(registryUrl)
        .get('/registry/thonnas/root-package')
        .reply(200, createPackageDocument(rootPackage));

      nock(registryUrl)
        .get('/registry/thonnas/storage-postgres')
        .reply(200, createPackageDocument(storagePackage));

      const result = await resolver.resolve('@thonnas/root-package', 'latest');

      expect(result.packages).toHaveLength(2);
      expect(result.packages.some((p) => p.name === '@thonnas/storage-postgres')).toBe(true);
      expect(result.installOrder).toContain('@thonnas/storage-postgres');
    });

    it('should resolve dependencies-one-of with user preference', async () => {
      const resolverWithPref = new DependencyResolver(registryClient, {
        interactive: false,
        preferences: { storage: '@thonnas/storage-mongodb' },
      });

      const rootPackage: RegistryPackageMetadata = {
        name: '@thonnas/root-package',
        version: '1.0.0',
        dist: { tarball: '', shasum: '', size: 0 },
        'dependencies-one-of': {
          storage: ['@thonnas/storage-postgres', '@thonnas/storage-mongodb'],
        },
      };

      const storagePackage: RegistryPackageMetadata = {
        name: '@thonnas/storage-mongodb',
        version: '1.0.0',
        dist: { tarball: '', shasum: '', size: 0 },
      };

      nock(registryUrl)
        .get('/registry/thonnas/root-package')
        .reply(200, createPackageDocument(rootPackage));

      nock(registryUrl)
        .get('/registry/thonnas/storage-mongodb')
        .reply(200, createPackageDocument(storagePackage));

      const result = await resolverWithPref.resolve('@thonnas/root-package', 'latest');

      expect(result.packages).toHaveLength(2);
      expect(result.packages.some((p) => p.name === '@thonnas/storage-mongodb')).toBe(
        true
      );
    });

    it('should use first option in non-interactive mode without saving preference', async () => {
      const nonInteractiveResolver = new DependencyResolver(registryClient, {
        interactive: false,
      });

      const rootPackage: RegistryPackageMetadata = {
        name: '@thonnas/root-package',
        version: '1.0.0',
        dist: { tarball: '', shasum: '', size: 0 },
        'dependencies-one-of': {
          storage: ['@thonnas/storage-postgres', '@thonnas/storage-mongodb'],
        },
      };

      const storagePackage: RegistryPackageMetadata = {
        name: '@thonnas/storage-postgres',
        version: '1.0.0',
        dist: { tarball: '', shasum: '', size: 0 },
      };

      nock(registryUrl)
        .get('/registry/thonnas/root-package')
        .reply(200, createPackageDocument(rootPackage));

      nock(registryUrl)
        .get('/registry/thonnas/storage-postgres')
        .reply(200, createPackageDocument(storagePackage));

      const result = await nonInteractiveResolver.resolve('@thonnas/root-package', 'latest');

      // In non-interactive mode, first option is selected
      expect(result.packages.some((p) => p.name === '@thonnas/storage-postgres')).toBe(
        true
      );

      // Preference should NOT be saved in non-interactive mode (only saved when user explicitly selects)
      const prefs = nonInteractiveResolver.getPreferences();
      expect(prefs.storage).toBeUndefined();
    });
  });

  describe('Conflict Detection', () => {
    it('should detect version conflicts', async () => {
      const rootPackage: RegistryPackageMetadata = {
        name: '@thonnas/root-package',
        version: '1.0.0',
        dist: { tarball: '', shasum: '', size: 0 },
        dependencies: {
          '@thonnas/package-a': '1.0.0',
          '@thonnas/package-b': '1.0.0',
        },
      };

      const packageA: RegistryPackageMetadata = {
        name: '@thonnas/package-a',
        version: '1.0.0',
        dist: { tarball: '', shasum: '', size: 0 },
        dependencies: {
          '@thonnas/shared': '1.0.0',
        },
      };

      const packageB: RegistryPackageMetadata = {
        name: '@thonnas/package-b',
        version: '1.0.0',
        dist: { tarball: '', shasum: '', size: 0 },
        dependencies: {
          '@thonnas/shared': '2.0.0',
        },
      };

      const sharedV1: RegistryPackageMetadata = {
        name: '@thonnas/shared',
        version: '1.0.0',
        dist: { tarball: '', shasum: '', size: 0 },
      };

      const sharedV2: RegistryPackageMetadata = {
        name: '@thonnas/shared',
        version: '2.0.0',
        dist: { tarball: '', shasum: '', size: 0 },
      };

      nock(registryUrl)
        .get('/registry/thonnas/root-package')
        .reply(200, createPackageDocument(rootPackage));

      nock(registryUrl)
        .get('/registry/thonnas/package-a')
        .reply(200, createPackageDocument(packageA));

      nock(registryUrl)
        .get('/registry/thonnas/package-b')
        .reply(200, createPackageDocument(packageB));

      nock(registryUrl)
        .get('/registry/thonnas/shared')
        .reply(200, createPackageDocument(sharedV1));

      nock(registryUrl)
        .get('/registry/thonnas/shared')
        .reply(200, createPackageDocument(sharedV2));

      await expect(
        resolver.resolve('@thonnas/root-package', 'latest')
      ).rejects.toThrow(/conflict/i);
    });
  });

  describe('Preference Management', () => {
    it('should get preferences', () => {
      const prefs = { storage: '@thonnas/storage-postgres' };
      const resolverWithPrefs = new DependencyResolver(registryClient, {
        preferences: prefs,
        interactive: false,
      });

      const retrieved = resolverWithPrefs.getPreferences();

      expect(retrieved).toEqual(prefs);
    });

    it('should set preference', () => {
      resolver.setPreference('storage', '@thonnas/storage-mongodb');

      const prefs = resolver.getPreferences();

      expect(prefs.storage).toBe('@thonnas/storage-mongodb');
    });
  });

  describe('Circular dependencies', () => {
    it('fails on a caret-range cycle without re-fetching forever', async () => {
      const packageA: RegistryPackageMetadata = {
        name: '@thonnas/arch-thonnas',
        version: '0.3.0-beta.1',
        dist: { tarball: '', shasum: '', size: 0 },
        dependencies: {
          '@thonnas/cicd-github-actions': '^0.3.0-beta.6',
        },
      };
      const packageB: RegistryPackageMetadata = {
        name: '@thonnas/cicd-github-actions',
        version: '0.3.0-beta.6',
        dist: { tarball: '', shasum: '', size: 0 },
        dependencies: {
          '@thonnas/arch-thonnas': '^0.3.0-beta.1',
        },
      };

      nock(registryUrl)
        .get('/registry/thonnas/arch-thonnas')
        .reply(200, createPackageDocument(packageA));
      nock(registryUrl)
        .get('/registry/thonnas/cicd-github-actions')
        .reply(200, createPackageDocument(packageB));

      await expect(resolver.resolve('@thonnas/arch-thonnas', '^0.3.0-beta.1')).rejects.toThrow(
        'Circular dependency: @thonnas/arch-thonnas → @thonnas/cicd-github-actions → @thonnas/arch-thonnas',
      );
    });
  });

  describe('Root-only dependencies', () => {
    it('ignores nested thonnas.dependencies and only resolves root dependencies', async () => {
      const rootPackage: RegistryPackageMetadata = {
        name: '@thonnas/root-package',
        version: '1.0.0',
        dist: { tarball: '', shasum: '', size: 0 },
        dependencies: {
          '@thonnas/root-dep': '1.0.0',
        },
        thonnas: {
          dependencies: {
            '@thonnas/nested-dep': '1.0.0',
          },
        },
      };

      const rootDep: RegistryPackageMetadata = {
        name: '@thonnas/root-dep',
        version: '1.0.0',
        dist: { tarball: '', shasum: '', size: 0 },
      };

      nock(registryUrl)
        .get('/registry/thonnas/root-package')
        .reply(200, createPackageDocument(rootPackage));

      nock(registryUrl)
        .get('/registry/thonnas/root-dep')
        .reply(200, createPackageDocument(rootDep));

      const result = await resolver.resolve('@thonnas/root-package', 'latest');

      expect(result.packages).toHaveLength(2);
      expect(result.packages.some((p) => p.name === '@thonnas/root-dep')).toBe(true);
      expect(result.packages.some((p) => p.name === '@thonnas/nested-dep')).toBe(false);
    });
  });
});


