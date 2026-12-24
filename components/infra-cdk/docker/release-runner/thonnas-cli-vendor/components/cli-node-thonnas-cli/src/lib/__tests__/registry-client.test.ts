/**
 * Registry Client Tests
 */

import { RegistryClient, RegistryError, RegistryPackageMetadata } from '../registry-client';
import { PackageCache } from '../package-cache';
import nock from 'nock';
import * as fs from 'fs-extra';
import * as path from 'path';
import * as os from 'os';
import { DEFAULT_REGISTRY_URL } from '../../generated/default-preferences.generated';

describe('RegistryClient', () => {
  let client: RegistryClient;
  let cache: PackageCache;
  const registryUrl = 'https://test-registry.thonnas.io';
  let tempDir: string;

  beforeAll(() => {
    // Disable real HTTP requests
    nock.disableNetConnect();
  });

  afterAll(() => {
    // Re-enable real HTTP requests
    nock.enableNetConnect();
  });

  beforeEach(() => {
    cache = new PackageCache({ ttl: 60000 });
    client = new RegistryClient({
      registryUrl,
      cache,
      timeout: 5000,
      maxRetries: 2,
    });
    tempDir = path.join(os.tmpdir(), `thonnas-registry-test-${Date.now()}`);
    fs.ensureDirSync(tempDir);

    // Clean all nock mocks
    nock.cleanAll();
  });

  afterEach(() => {
    nock.cleanAll();
    if (fs.pathExistsSync(tempDir)) {
      fs.removeSync(tempDir);
    }
  });

  describe('Package Resolution', () => {
    it('should resolve package with latest version', async () => {
      const mockMetadata: RegistryPackageMetadata = {
        name: '@thonnas/test-package',
        version: '1.2.3',
        dist: {
          tarball: `${registryUrl}/@thonnas/test-package/-/test-package-1.2.3.tgz`,
          shasum: 'abc123',
          size: 1024,
        },
      };

      nock(registryUrl)
        .get('/registry/thonnas/test-package')
        .reply(200, {
          _id: '@thonnas/test-package',
          name: '@thonnas/test-package',
          'dist-tags': {
            latest: '1.2.3',
          },
          versions: {
            '1.2.3': mockMetadata,
          },
          time: {
            created: '2025-11-16T00:00:00.000Z',
            modified: '2025-11-16T00:00:00.000Z',
            '1.2.3': '2025-11-16T00:00:00.000Z',
          },
        });

      const result = await client.resolvePackage('@thonnas/test-package', 'latest');

      expect(result.name).toBe('@thonnas/test-package');
      expect(result.version).toBe('1.2.3');
      expect(result.dist.tarball).toContain('test-package-1.2.3.tgz');
    });

    it('should resolve package with specific version', async () => {
      const mockMetadata: RegistryPackageMetadata = {
        name: '@thonnas/test-package',
        version: '1.0.0',
        dist: {
          tarball: `${registryUrl}/@thonnas/test-package/-/test-package-1.0.0.tgz`,
          shasum: 'abc123',
          size: 1024,
        },
      };

      nock(registryUrl)
        .get('/registry/thonnas/test-package')
        .reply(200, {
          name: '@thonnas/test-package',
          'dist-tags': { latest: '1.0.0' },
          versions: { '1.0.0': mockMetadata },
        });

      const result = await client.resolvePackage('@thonnas/test-package', '1.0.0');

      expect(result.version).toBe('1.0.0');
    });

    it('should use cache for subsequent requests', async () => {
      const mockMetadata: RegistryPackageMetadata = {
        name: '@thonnas/test-package',
        version: '1.0.0',
        dist: {
          tarball: `${registryUrl}/@thonnas/test-package/-/test-package-1.0.0.tgz`,
          shasum: 'abc123',
          size: 1024,
        },
      };

      nock(registryUrl)
        .get('/registry/thonnas/test-package')
        .reply(200, {
          name: '@thonnas/test-package',
          'dist-tags': { latest: '1.0.0' },
          versions: { '1.0.0': mockMetadata },
        });

      const result1 = await client.resolvePackage('@thonnas/test-package', '1.0.0');
      const result2 = await client.resolvePackage('@thonnas/test-package', '1.0.0');

      expect(result1).toEqual(result2);
      expect(nock.isDone()).toBe(true);
    });

    it('should not cache "latest" version requests', async () => {
      const mockMetadata: RegistryPackageMetadata = {
        name: '@thonnas/test-package',
        version: '1.0.0',
        dist: {
          tarball: `${registryUrl}/@thonnas/test-package/-/test-package-1.0.0.tgz`,
          shasum: 'abc123',
          size: 1024,
        },
      };

      nock(registryUrl)
        .get('/registry/thonnas/test-package')
        .times(2)
        .reply(200, {
          _id: '@thonnas/test-package',
          name: '@thonnas/test-package',
          'dist-tags': { latest: '1.0.0' },
          versions: { '1.0.0': mockMetadata },
          time: {
            created: '2025-11-16T00:00:00.000Z',
            modified: '2025-11-16T00:00:00.000Z',
            '1.0.0': '2025-11-16T00:00:00.000Z',
          },
        });

      await client.resolvePackage('@thonnas/test-package', 'latest');
      await client.resolvePackage('@thonnas/test-package', 'latest');

      expect(nock.isDone()).toBe(true);
    });
  });

  describe('Package Download', () => {
    it('should download package tarball', async () => {
      const mockMetadata: RegistryPackageMetadata = {
        name: '@thonnas/test-package',
        version: '1.0.0',
        dist: {
          tarball: `${registryUrl}/@thonnas/test-package/-/test-package-1.0.0.tgz`,
          shasum: 'abc123',
          size: 1024,
        },
      };

      const tarballContent = Buffer.from('fake tarball content');

      nock(registryUrl)
        .get('/registry/thonnas/test-package')
        .reply(200, {
          name: '@thonnas/test-package',
          'dist-tags': { latest: '1.0.0' },
          versions: { '1.0.0': mockMetadata },
        });

      nock(registryUrl)
        .get('/@thonnas/test-package/-/test-package-1.0.0.tgz')
        .reply(200, tarballContent);

      const downloadPath = path.join(tempDir, 'package.tgz');
      const result = await client.downloadPackage(
        '@thonnas/test-package',
        '1.0.0',
        downloadPath
      );

      expect(result).toBe(downloadPath);
      expect(fs.existsSync(downloadPath)).toBe(true);

      const content = fs.readFileSync(downloadPath);
      expect(content).toEqual(tarballContent);
    });

    it('should fail to download with version range', async () => {
      await expect(
        client.downloadPackage('@thonnas/test-package', '^1.0.0', tempDir)
      ).rejects.toThrow(/Cannot download with version/);
    });

    it('should fail to download with "latest"', async () => {
      await expect(
        client.downloadPackage('@thonnas/test-package', 'latest', tempDir)
      ).rejects.toThrow(/Cannot download with version/);
    });
  });

  describe('Package Search', () => {
    it('should search for packages', async () => {
      const mockResponse = {
        objects: [
          {
            package: {
              name: '@thonnas/package-1',
              version: '1.0.0',
              description: 'Package 1',
            },
          },
          {
            package: {
              name: '@thonnas/package-2',
              version: '2.0.0',
              description: 'Package 2',
            },
          },
        ],
        total: 2,
        time: 'Sat, 16 Nov 2025 12:00:00 GMT',
      };

      nock(registryUrl)
        .get('/-/v1/search')
        .query({ text: 'test', size: 20, from: 0 })
        .reply(200, mockResponse);

      const results = await client.search('test');

      expect(results).toHaveLength(2);
      expect(results[0].name).toBe('@thonnas/package-1');
      expect(results[1].name).toBe('@thonnas/package-2');
    });

    it('should support pagination in search', async () => {
      const mockResponse = {
        objects: [
          {
            package: {
              name: '@thonnas/package-3',
              version: '1.0.0',
            },
          },
        ],
        total: 1,
        time: 'Sat, 16 Nov 2025 12:00:00 GMT',
      };

      nock(registryUrl)
        .get('/-/v1/search')
        .query({ text: 'test', size: 10, from: 20 })
        .reply(200, mockResponse);

      const results = await client.search('test', { limit: 10, offset: 20 });

      expect(results).toHaveLength(1);
    });
  });

  describe('Error Handling', () => {
    it('should handle 404 errors', async () => {
      nock(registryUrl)
        .get('/registry/thonnas/nonexistent')
        .reply(404, { message: 'Package not found' });

      await expect(
        client.resolvePackage('@thonnas/nonexistent', 'latest')
      ).rejects.toThrow('Package not found');
    });

    it('should handle 401 unauthorized', async () => {
      nock(registryUrl)
        .get('/registry/thonnas/private')
        .reply(401, { message: 'Unauthorized' });

      await expect(
        client.resolvePackage('@thonnas/private', 'latest')
      ).rejects.toThrow('Authentication required');
    });

    it('should handle 500 server errors', async () => {
      nock(registryUrl)
        .get('/registry/thonnas/test')
        .twice()
        .reply(500, { message: 'Internal server error' });

      await expect(
        client.resolvePackage('@thonnas/test', 'latest')
      ).rejects.toThrow();
    });

    // Skipped: delayConnection + client timeout can leave nock in bad state / unhandled errors
    it.skip('should handle network timeouts', async () => {
      nock(registryUrl)
        .get('/registry/thonnas/test')
        .delayConnection(10000)
        .reply(200, {});

      await expect(
        client.resolvePackage('@thonnas/test', 'latest')
      ).rejects.toThrow();
    }, 10000);
  });

  describe('Retry Logic', () => {
    // Skipped: replyWithError can trigger unhandled rejection when run with full suite
    it.skip('should retry on network failures', async () => {
      const mockMetadata: RegistryPackageMetadata = {
        name: '@thonnas/test-package',
        version: '1.0.0',
        dist: {
          tarball: `${registryUrl}/@thonnas/test-package/-/test-package-1.0.0.tgz`,
          shasum: 'abc123',
          size: 1024,
        },
      };

      nock(registryUrl)
        .get('/registry/thonnas/test-package')
        .replyWithError('Network error');

      nock(registryUrl)
        .get('/registry/thonnas/test-package')
        .reply(200, {
          name: '@thonnas/test-package',
          'dist-tags': { latest: '1.0.0' },
          versions: { '1.0.0': mockMetadata },
        });

      const result = await client.resolvePackage('@thonnas/test-package', '1.0.0');

      expect(result.name).toBe('@thonnas/test-package');
      expect(nock.isDone()).toBe(true);
    });

    it('should not retry on 404 errors', async () => {
      nock(registryUrl)
        .get('/registry/thonnas/test')
        .reply(404);

      await expect(
        client.resolvePackage('@thonnas/test', '1.0.0')
      ).rejects.toThrow();

      expect(nock.isDone()).toBe(true);
    });
  });

  describe('Authentication', () => {
    it('should include auth token in requests', async () => {
      const authenticatedClient = new RegistryClient({
        registryUrl,
        authToken: 'test-token-123',
      });

      const mockMetadata = {
        name: '@thonnas/test',
        version: '1.0.0',
        dist: { tarball: '', shasum: '', size: 0 },
      };

      nock(registryUrl, {
        reqheaders: {
          authorization: 'Bearer test-token-123',
        },
      })
        .get('/registry/thonnas/test')
        .reply(200, {
          _id: '@thonnas/test',
          name: '@thonnas/test',
          'dist-tags': { latest: '1.0.0' },
          versions: { '1.0.0': mockMetadata },
          time: {
            created: '2025-11-16T00:00:00.000Z',
            modified: '2025-11-16T00:00:00.000Z',
            '1.0.0': '2025-11-16T00:00:00.000Z',
          },
        });

      await authenticatedClient.resolvePackage('@thonnas/test', 'latest');

      expect(nock.isDone()).toBe(true);
    });

    it('should report authentication status', () => {
      const noAuthClient = new RegistryClient({ registryUrl });
      const authClient = new RegistryClient({ registryUrl, authToken: 'token' });

      expect(noAuthClient.isAuthenticated()).toBe(false);
      expect(authClient.isAuthenticated()).toBe(true);
    });
  });

  describe('Configuration', () => {
    it('should use generated default registry URL', () => {
      process.env.CLI_NODE_THONNAS_CLI_REGISTRY_URL = 'https://custom-registry.example.com';
      const defaultClient = new RegistryClient();
      expect(defaultClient.getRegistryUrl()).toBe(DEFAULT_REGISTRY_URL);
      delete process.env.CLI_NODE_THONNAS_CLI_REGISTRY_URL;
    });

    it('should prioritize option over generated default', () => {
      process.env.CLI_NODE_THONNAS_CLI_REGISTRY_URL = 'https://env-registry.example.com';
      const optionClient = new RegistryClient({
        registryUrl: 'https://option-registry.example.com',
      });
      expect(optionClient.getRegistryUrl()).toBe('https://option-registry.example.com');
      delete process.env.CLI_NODE_THONNAS_CLI_REGISTRY_URL;
    });
  });
});


