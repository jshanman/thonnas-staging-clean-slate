/**
 * Integration: `thonnas project link` / `rename` against a real HTTP server that keys projects by name the way the
 * shared contract fixture says, a real project folder on disk, and a real RegistryClient (AC-35.1, AC-35.2, AC-35.5).
 * No mocks for the network or the filesystem.
 */

import * as fs from 'fs-extra';
import * as http from 'http';
import { AddressInfo } from 'net';
import * as os from 'os';
import * as path from 'path';
import contract from '../fixtures/contracts/project-link.contract.json';
import { defaultProjectLinkDeps, runProjectLink, runProjectRename } from '../../src/commands/project/link';
import { PackageCache } from '../../src/lib/package-cache';
import { ProjectLinkStore } from '../../src/lib/project-link';
import { resetAutoLinkAttempts } from '../../src/lib/project-link/auto-link';
import { RegistryClient } from '../../src/lib/registry-client';

jest.mock('../../src/lib/logger', () => ({ Logger: { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), verbose: jest.fn(), error: jest.fn() } }));

const GOOD_TOKEN = 'good-token';
const view = contract.cases.createByName.response.body.project;
const key = (name: string) => name.trim().replace(/\s+/g, ' ').toLowerCase();

interface SeenRequest { method: string; path: string; headers: http.IncomingHttpHeaders; body?: any }

describe('thonnas project link and rename (integration, contract-driven)', () => {
  let server: http.Server;
  let registryUrl: string;
  let root: string;
  const seen: SeenRequest[] = [];
  /** The one account's projects on this marketplace: name key -> { id, name }. */
  const projects = new Map<string, { id: string; name: string }>();
  let nextId = 1;

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        const raw = Buffer.concat(chunks).toString();
        const body = raw ? JSON.parse(raw) : undefined;
        seen.push({ method: req.method ?? '', path: req.url ?? '', headers: req.headers, body });
        const send = (status: number, payload: unknown) => {
          res.writeHead(status, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(payload));
        };
        const authed = req.headers.authorization === `Bearer ${GOOD_TOKEN}`;
        if (req.url === contract.endpoint.path && req.method === 'POST') {
          if (!authed) return send(401, { message: 'Unauthorized' });
          const existing = projects.get(key(body.name));
          if (existing) return send(200, { project: { ...view, ...existing }, created: false });
          const made = { id: String(nextId++).padStart(24, '0'), name: body.name };
          projects.set(key(body.name), made);
          return send(201, { project: { ...view, ...made }, created: true });
        }
        const patch = req.method === 'PATCH' && req.url?.match(/^\/api\/v1\/projects\/([0-9a-f]{24})$/);
        if (patch) {
          if (!authed) return send(401, { message: 'Unauthorized' });
          const entry = [...projects.entries()].find(([, p]) => p.id === patch[1]);
          if (!entry) return send(404, { success: false, error: { code: 'project_not_found', message: 'Project not found' } });
          const clash = projects.get(key(body.name));
          if (clash && clash.id !== patch[1]) return send(409, { success: false, error: { code: 'project_name_taken', message: `You already have a project named "${body.name}". Choose another name.` } });
          projects.delete(entry[0]);
          projects.set(key(body.name), { id: patch[1], name: body.name });
          return send(200, { ...view, id: patch[1], name: body.name });
        }
        if (req.url?.startsWith('/-/v1/search')) return send(200, { objects: [] });
        if (req.url?.endsWith('.tgz')) return send(200, {});
        return send(404, {});
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    registryUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

  const newCheckout = async (name = 'shop-site') => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-link-int-'));
    await fs.ensureDir(path.join(dir, '.thonnas'));
    await fs.ensureDir(path.join(dir, 'components'));
    await fs.writeJson(path.join(dir, 'thonnas-package.json'), { name, thonnas: { package_type: 'project' } }, { spaces: 2 });
    return dir;
  };
  const manifest = (dir = root) => fs.readJson(path.join(dir, 'thonnas-package.json'));

  beforeEach(async () => {
    seen.length = 0;
    projects.clear();
    resetAutoLinkAttempts();
    root = await newCheckout();
  });
  afterEach(() => fs.remove(root));

  const deps = (token: string | null = GOOD_TOKEN, url: string = registryUrl, dir: string = root) => ({
    ...defaultProjectLinkDeps(),
    getToken: async () => token,
    getRegistryUrl: async () => url,
    store: {
      write: ProjectLinkStore.write,
      writeManifestName: ProjectLinkStore.writeManifestName,
      projectName: ProjectLinkStore.projectName,
      manifestName: ProjectLinkStore.manifestName,
      hasLegacyManifestBlock: ProjectLinkStore.hasLegacyManifestBlock,
      getRoot: () => dir,
    },
    out: { success: jest.fn(), info: jest.fn(), warning: jest.fn() },
  });

  it('registers the project by the manifest name, writes nothing to the manifest, and later registry requests carry X-Thonnas-Project', async () => {
    const before = await fs.readFile(path.join(root, 'thonnas-package.json'), 'utf8');
    const outcome = await runProjectLink({}, deps());
    expect(outcome.created).toBe(true);
    expect(seen[0].body).toEqual({ name: 'shop-site' });
    expect(await fs.readFile(path.join(root, 'thonnas-package.json'), 'utf8')).toBe(before);
    const id = projects.get('shop-site')!.id;
    expect(ProjectLinkStore.readSync(root, registryUrl)).toMatchObject({ projectId: id, projectName: 'shop-site' });

    // AC-35.2: a later registry call from this local project carries the id.
    const cwd = process.cwd();
    process.chdir(root);
    try {
      await new RegistryClient({ registryUrl, cache: new PackageCache({ ttl: 1 }), authToken: GOOD_TOKEN, maxRetries: 1 }).search('anything');
    } finally {
      process.chdir(cwd);
    }
    const search = seen.find((s) => s.path.startsWith('/-/v1/search'));
    expect(search?.headers[contract.headerOnLaterRequests.name.toLowerCase()]).toBe(id);
  });

  it('a second checkout of the same name, and the same checkout with its cache deleted, get the same project: the checkout holds no id to lose', async () => {
    const first = await runProjectLink({}, deps());
    const clone = await newCheckout('Shop-Site');
    try {
      const second = await runProjectLink({}, deps(GOOD_TOKEN, registryUrl, clone));
      expect(second).toMatchObject({ created: false, link: { projectId: first.link?.projectId } });
    } finally {
      await fs.remove(clone);
    }
    await fs.remove(path.join(root, '.thonnas', 'cache'));
    expect((await runProjectLink({}, deps())).link?.projectId).toBe(first.link?.projectId);
    expect(projects.size).toBe(1);
  });

  it('a block left in the manifest by an older CLI is not used: a foreign id in it changes nothing', async () => {
    await fs.writeJson(path.join(root, 'thonnas-package.json'), { name: 'shop-site', thonnas: { marketplace_project: { id: 'f'.repeat(24), name: 'someone-elses' } } });
    const outcome = await runProjectLink({}, deps());
    expect(seen[0].body).toEqual({ name: 'shop-site' });
    expect(outcome.link?.projectId).toBe(projects.get('shop-site')!.id);
  });

  it('a signed-in install (a package download) resolves the project by name on its own; a search does not create one', async () => {
    const cwd = process.cwd();
    process.chdir(root);
    try {
      const client = new RegistryClient({ registryUrl, cache: new PackageCache({ ttl: 1 }), authToken: GOOD_TOKEN, maxRetries: 1 });
      await client.search('anything');
      expect(projects.size).toBe(0);
      await client.downloadTarball(`${registryUrl}/registry/vendor/pkg/-/pkg-1.0.0.tgz`, path.join(root, 'out.tgz'));
    } finally {
      process.chdir(cwd);
    }
    const id = projects.get('shop-site')?.id;
    expect(id).toBeDefined();
    expect(seen.find((s) => s.path.endsWith('.tgz'))?.headers['x-thonnas-project']).toBe(id);
    expect(await manifest()).toEqual({ name: 'shop-site', thonnas: { package_type: 'project' } });
  });

  it('rename changes the marketplace project and the manifest together, and the project keeps its id', async () => {
    const first = await runProjectLink({}, deps());
    await runProjectRename({ name: 'storefront' }, deps());
    expect((await manifest()).name).toBe('storefront');
    expect([...projects.values()]).toEqual([{ id: first.link?.projectId, name: 'storefront' }]);
    expect((await runProjectLink({}, deps())).link?.projectId).toBe(first.link?.projectId);
  });

  it('a rename the marketplace refuses changes neither side', async () => {
    await runProjectLink({}, deps());
    const other = await newCheckout('taken');
    try {
      await runProjectLink({}, deps(GOOD_TOKEN, registryUrl, other));
    } finally {
      await fs.remove(other);
    }
    const error = await runProjectRename({ name: 'Taken' }, deps()).catch((e) => e);
    expect(error.kind).toBe('duplicate_name');
    expect((await manifest()).name).toBe('shop-site');
    expect(projects.get('shop-site')).toBeDefined();
  });

  it('renaming only the manifest resolves to a new project, which is why rename exists', async () => {
    const first = await runProjectLink({}, deps());
    await ProjectLinkStore.writeManifestName('edited-by-hand', root);
    const second = await runProjectLink({}, deps());
    expect(second.created).toBe(true);
    expect(second.link?.projectId).not.toBe(first.link?.projectId);
  });

  it('an invalid token is rejected with login guidance and nothing is cached (AC-35.5)', async () => {
    const error = await runProjectLink({}, deps('expired')).catch((e) => e);
    expect(error.kind).toBe('not_authenticated');
    expect(error.message).toContain('thonnas login');
    expect(ProjectLinkStore.readSync(root, registryUrl)).toBeNull();
  });

  it('an unreachable marketplace fails clearly and nothing is cached (AC-35.5)', async () => {
    const error = await runProjectLink({}, deps(GOOD_TOKEN, 'http://127.0.0.1:1')).catch((e) => e);
    expect(error.kind).toBe('unreachable');
    expect(error.message).toContain('http://127.0.0.1:1');
    expect(ProjectLinkStore.readSync(root)).toBeNull();
  });
});

