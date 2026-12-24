/**
 * PackageInstaller builds its RegistryClient from the configured registry URL (not the built-in
 * default) and the requests carry the token and project header (AC-35.2, T-2.36). Wire-level:
 * a real local HTTP server stands in for the configured registry.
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
import { PackageInstaller } from '../package-installer';
import { PackageSourceConfigManager } from '../package-source-config';
import { ProjectLinkStore } from '../project-link';

jest.mock('../logger', () => ({ Logger: { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), verbose: jest.fn(), error: jest.fn() } }));
jest.mock('../output-formatter');

const PROJECT_ID = 'b'.repeat(24);

describe('PackageInstaller registry wiring', () => {
  let server: http.Server;
  let url: string;
  let root: string;
  let cwd: string;
  const seen: Array<{ url: string; authorization?: string; project?: string }> = [];
  const env = { ...process.env };

  beforeEach(async () => {
    seen.length = 0;
    server = http.createServer((req, res) => {
      seen.push({ url: req.url ?? '', authorization: req.headers.authorization, project: req.headers['x-thonnas-project'] as string });
      if (req.url === '/registry/vendor/pkg') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(
          JSON.stringify({
            name: '@vendor/pkg',
            'dist-tags': { latest: '1.0.0' },
            versions: { '1.0.0': { name: '@vendor/pkg', version: '1.0.0', dist: { tarball: `${url}/registry/vendor/pkg/-/pkg-1.0.0.tgz`, shasum: 'x', size: 1 } } },
          }),
        );
      }
      res.writeHead(200);
      res.end('not-a-real-tarball');
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    cwd = process.cwd();
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-installer-reg-'));
    await fs.ensureDir(path.join(root, '.thonnas'));
    await fs.ensureDir(path.join(root, 'components'));
    process.chdir(root);
    await ProjectLinkStore.write({ projectId: PROJECT_ID, projectName: 'P' }, root);
    jest.spyOn(AuthTokenStore, 'getToken').mockResolvedValue(null);
    process.env.THONNAS_REGISTRY_AUTH_TOKEN = 'installer-token';
    process.env.CLI_NODE_THONNAS_CLI_REGISTRY_URL = url;
    delete process.env.THONNAS_USE_LOCAL_PACKAGES;
    PackageSourceConfigManager.getInstance().reset();
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    process.chdir(cwd);
    process.env = { ...env };
    PackageSourceConfigManager.getInstance().reset();
    await new Promise<void>((r) => server.close(() => r()));
    await fs.remove(root);
  });

  it('fetches metadata and tarball from the configured registry with token and project header', async () => {
    const installer = new PackageInstaller({ projectRoot: root });
    // extraction of the fake tarball fails after the download; only the requests matter here
    await installer.installPackage('@vendor/pkg', '1.0.0').catch(() => undefined);

    expect(seen.map((s) => s.url)).toContain('/registry/vendor/pkg');
    expect(seen.some((s) => s.url.endsWith('pkg-1.0.0.tgz') || s.url.includes('/-/'))).toBe(true);
    for (const s of seen) {
      expect(s.authorization).toBe('Bearer installer-token');
      expect(s.project).toBe(PROJECT_ID);
    }
  });

  it('an explicit registryUrl option overrides the configured one', async () => {
    process.env.CLI_NODE_THONNAS_CLI_REGISTRY_URL = 'http://127.0.0.1:9';
    PackageSourceConfigManager.getInstance().reset();
    const installer = new PackageInstaller({ projectRoot: root, registryUrl: url });
    await installer.installPackage('@vendor/pkg', '1.0.0').catch(() => undefined);
    expect(seen.length).toBeGreaterThan(0);
  });
});

