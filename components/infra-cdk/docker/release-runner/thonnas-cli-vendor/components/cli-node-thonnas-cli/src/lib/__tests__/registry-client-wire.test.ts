/**
 * Wire-level test: RegistryClient against real local HTTP servers (no nock) confirms which
 * Authorization and X-Thonnas-Project headers actually arrive, and that neither ever reaches
 * another origin (AC-40.5, AC-35.2). Token precedence: THONNAS_REGISTRY_AUTH_TOKEN, stored
 * login, THONNAS_AUTH_TOKEN.
 *
 * @usecase Project@1.0.0
 * @action install
 */

import * as fs from 'fs-extra';
import * as http from 'http';
import { AddressInfo } from 'net';
import * as os from 'os';
import * as path from 'path';
import { AuthTokenStore } from '../auth-token-store';
import { PackageCache } from '../package-cache';
import { ProjectLinkStore } from '../project-link';
import { RegistryClient } from '../registry-client';

jest.mock('../logger', () => ({ Logger: { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), verbose: jest.fn(), error: jest.fn() } }));

const PROJECT_ID = 'a'.repeat(24);

interface Seen { url: string; authorization?: string; project?: string }

function startServer(handler: (req: http.IncomingMessage, res: http.ServerResponse) => void): Promise<{ server: http.Server; url: string; seen: Seen[] }> {
  const seen: Seen[] = [];
  const server = http.createServer((req, res) => {
    seen.push({
      url: req.url ?? '',
      authorization: req.headers.authorization,
      project: req.headers['x-thonnas-project'] as string | undefined,
    });
    handler(req, res);
  });
  return new Promise((resolve) =>
    server.listen(0, '127.0.0.1', () => resolve({ server, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, seen })),
  );
}

describe('RegistryClient on the wire', () => {
  let registry: Awaited<ReturnType<typeof startServer>>;
  let other: Awaited<ReturnType<typeof startServer>>;
  let root: string;
  let cwd: string;
  const env = { ...process.env };

  beforeEach(async () => {
    cwd = process.cwd();
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-wire-'));
    await fs.ensureDir(path.join(root, '.thonnas'));
    await fs.ensureDir(path.join(root, 'components'));
    process.chdir(root);
    delete process.env.THONNAS_REGISTRY_AUTH_TOKEN;
    delete process.env.THONNAS_AUTH_TOKEN;
    jest.spyOn(AuthTokenStore, 'getToken').mockResolvedValue(null);

    other = await startServer((_req, res) => {
      res.writeHead(200);
      res.end('other-bytes');
    });
    registry = await startServer((req, res) => {
      if (req.url?.startsWith('/registry/vendor/pkg')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(
          JSON.stringify({
            name: '@vendor/pkg',
            'dist-tags': { latest: '1.0.0' },
            versions: {
              '1.0.0': {
                name: '@vendor/pkg',
                version: '1.0.0',
                dist: { tarball: `${registry.url}/registry/vendor/pkg/-/pkg-1.0.0.tgz`, shasum: 'x', size: 1 },
              },
            },
          }),
        );
      }
      if (req.url?.startsWith('/registry/vendor/cross')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(
          JSON.stringify({
            name: '@vendor/cross',
            'dist-tags': { latest: '1.0.0' },
            versions: { '1.0.0': { name: '@vendor/cross', version: '1.0.0', dist: { tarball: `${other.url}/cross-1.0.0.tgz`, shasum: 'x', size: 1 } } },
          }),
        );
      }
      res.writeHead(200);
      res.end('tarball-bytes');
    });
    await ProjectLinkStore.write({ projectId: PROJECT_ID, projectName: 'P' }, root);
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    process.chdir(cwd);
    process.env = { ...env };
    await Promise.all([registry, other].map((s) => new Promise<void>((r) => s.server.close(() => r()))));
    await fs.remove(root);
  });

  const client = (extra: Record<string, unknown> = {}) =>
    new RegistryClient({ registryUrl: registry.url, cache: new PackageCache({ ttl: 1 }), maxRetries: 1, ...extra });

  it('sends the token and project header on registry, metadata and tarball requests', async () => {
    process.env.THONNAS_REGISTRY_AUTH_TOKEN = 'env-token';
    const c = client();
    const metadata = await c.resolvePackage('@vendor/pkg', '1.0.0');
    await c.downloadTarball(metadata.dist.tarball, path.join(root, 'out.tgz'));
    await c.search('pkg').catch(() => undefined);

    expect(registry.seen.length).toBeGreaterThanOrEqual(3);
    for (const s of registry.seen) {
      expect(s.authorization).toBe('Bearer env-token');
      expect(s.project).toBe(PROJECT_ID);
    }
    expect(registry.seen.some((s) => s.url.endsWith('.tgz'))).toBe(true);
  });

  it('never sends the token or project header to another origin (tarball host)', async () => {
    process.env.THONNAS_REGISTRY_AUTH_TOKEN = 'env-token';
    const c = client();
    const metadata = await c.resolvePackage('@vendor/cross', '1.0.0');
    await c.downloadTarball(metadata.dist.tarball, path.join(root, 'cross.tgz'));
    await c.downloadPackage('@vendor/cross', '1.0.0', path.join(root, 'cross2.tgz')).catch(() => undefined);

    expect(other.seen.length).toBeGreaterThanOrEqual(1);
    for (const s of other.seen) {
      expect(s.authorization).toBeUndefined();
      expect(s.project).toBeUndefined();
    }
    // the registry's own packument requests still carried both
    expect(registry.seen[0].authorization).toBe('Bearer env-token');
    expect(registry.seen[0].project).toBe(PROJECT_ID);
  });

  it('prefers THONNAS_REGISTRY_AUTH_TOKEN over the stored login over THONNAS_AUTH_TOKEN', async () => {
    process.env.THONNAS_AUTH_TOKEN = 'legacy-token';
    await client().resolvePackage('@vendor/pkg', '1.0.0');
    expect(registry.seen.pop()?.authorization).toBe('Bearer legacy-token');

    (AuthTokenStore.getToken as jest.Mock).mockResolvedValue('stored-token');
    await client().resolvePackage('@vendor/pkg', '1.0.0');
    expect(registry.seen.pop()?.authorization).toBe('Bearer stored-token');

    process.env.THONNAS_REGISTRY_AUTH_TOKEN = 'registry-env-token';
    await client().resolvePackage('@vendor/pkg', '1.0.0');
    expect(registry.seen.pop()?.authorization).toBe('Bearer registry-env-token');
  });

  it('sends no Authorization when there is no token anywhere', async () => {
    await client().resolvePackage('@vendor/pkg', '1.0.0');
    expect(registry.seen[0].authorization).toBeUndefined();
    expect(registry.seen[0].project).toBe(PROJECT_ID);
  });

  it('an explicit authToken option wins over every resolved token', async () => {
    process.env.THONNAS_REGISTRY_AUTH_TOKEN = 'env-token';
    await client({ authToken: 'explicit' }).resolvePackage('@vendor/pkg', '1.0.0');
    expect(registry.seen[0].authorization).toBe('Bearer explicit');
  });
});

