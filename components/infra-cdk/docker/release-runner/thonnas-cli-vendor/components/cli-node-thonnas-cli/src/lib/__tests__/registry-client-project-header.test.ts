/**
 * RegistryClient attaches X-Thonnas-Project for the linked project (AC-35.2), and only to the
 * registry the project was linked against.
 */

import nock from 'nock';
import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { PackageCache } from '../package-cache';
import { RegistryClient, isTarballDownload } from '../registry-client';
import { ProjectLinkStore } from '../project-link';
import { resetAutoLinkAttempts } from '../project-link/auto-link';

jest.mock('../logger', () => ({ Logger: { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), verbose: jest.fn(), error: jest.fn() } }));

const REGISTRY = 'https://header-registry.thonnas.io';
const PROJECT_ID = 'c'.repeat(24);

describe('RegistryClient project header', () => {
  let root: string;
  let cwd: string;

  beforeAll(() => nock.disableNetConnect());
  afterAll(() => nock.enableNetConnect());

  beforeEach(async () => {
    cwd = process.cwd();
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-header-'));
    await fs.ensureDir(path.join(root, '.thonnas'));
    await fs.ensureDir(path.join(root, 'components'));
    process.chdir(root);
    nock.cleanAll();
  });

  afterEach(async () => {
    process.chdir(cwd);
    nock.cleanAll();
    await fs.remove(root);
  });

  const link = (registryUrl: string) =>
    ProjectLinkStore.write({ projectId: PROJECT_ID, projectName: 'P' }, root);
  const newClient = (extra: Record<string, unknown> = {}) =>
    new RegistryClient({ registryUrl: REGISTRY, cache: new PackageCache({ ttl: 1 }), maxRetries: 1, authToken: 't', ...extra });

  it('sends the linked project id on registry requests', async () => {
    await link(REGISTRY);
    const scope = nock(REGISTRY, { reqheaders: { 'x-thonnas-project': PROJECT_ID, authorization: 'Bearer t' } })
      .get('/-/v1/search')
      .query(true)
      .reply(200, { objects: [] });
    await newClient().search('pkg-a');
    expect(scope.isDone()).toBe(true);
  });

  it('sends no project header when the project is not linked', async () => {
    const scope = nock(REGISTRY, { badheaders: ['x-thonnas-project'] })
      .get('/-/v1/search')
      .query(true)
      .reply(200, { objects: [] });
    await newClient().search('pkg-a');
    expect(scope.isDone()).toBe(true);
  });


  it('an explicit projectId option wins over the local link', async () => {
    await link(REGISTRY);
    const scope = nock(REGISTRY, { reqheaders: { 'x-thonnas-project': 'd'.repeat(24) } })
      .get('/-/v1/search')
      .query(true)
      .reply(200, { objects: [] });
    await newClient({ projectId: 'd'.repeat(24) }).search('pkg-a');
    expect(scope.isDone()).toBe(true);
  });

  it('sends the project id on tarball downloads from the same registry, not from another host', async () => {
    await link(REGISTRY);
    const same = nock(REGISTRY, { reqheaders: { 'x-thonnas-project': PROJECT_ID } }).get('/tarballs/a.tgz').reply(200, 'data');
    const other = nock('https://cdn.example.test', { badheaders: ['x-thonnas-project'] }).get('/a.tgz').reply(200, 'data');
    const client = newClient();
    const dest = path.join(root, 'out.tgz');
    await client.downloadTarball(`${REGISTRY}/tarballs/a.tgz`, dest);
    await client.downloadTarball('https://cdn.example.test/a.tgz', dest).catch(() => undefined);
    expect(same.isDone()).toBe(true);
    expect(other.isDone()).toBe(true);
  });

  describe('a signed-in user in a project that is not resolved yet', () => {
    let fetchSpy: jest.SpyInstance;
    beforeEach(async () => {
      resetAutoLinkAttempts();
      await fs.writeJson(path.join(root, 'thonnas-package.json'), { name: 'shop-site' });
      fetchSpy = jest
        .spyOn(globalThis, 'fetch')
        .mockImplementation(async () => new Response(JSON.stringify({ project: { id: PROJECT_ID, name: 'shop-site', status: 'active', createdAt: '', lastActiveAt: '' }, created: true }), { status: 201 }));
    });
    afterEach(() => fetchSpy.mockRestore());

    it('searching and reading never ask the marketplace for a project, so they never create one', async () => {
      const scope = nock(REGISTRY, { badheaders: ['x-thonnas-project'] }).get('/-/v1/search').query(true).reply(200, { objects: [] });
      await newClient().search('pkg-a');
      expect(scope.isDone()).toBe(true);
      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('a package download resolves the project by the manifest name once and sends its id, leaving the manifest alone', async () => {
      const scope = nock(REGISTRY, { reqheaders: { 'x-thonnas-project': PROJECT_ID } }).get('/tarballs/a.tgz').twice().reply(200, 'data');
      const client = newClient();
      await client.downloadTarball(`${REGISTRY}/tarballs/a.tgz`, path.join(root, 'out.tgz'));
      await client.downloadTarball(`${REGISTRY}/tarballs/a.tgz`, path.join(root, 'out.tgz'));
      expect(scope.isDone()).toBe(true);
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
      expect(url).toBe(`${REGISTRY}/api/v1/project-links`);
      expect(JSON.parse(String(init.body))).toEqual({ name: 'shop-site' });
      expect(await fs.readJson(path.join(root, 'thonnas-package.json'))).toEqual({ name: 'shop-site' });
    });
  });

  it('isTarballDownload: only a GET of a .tgz', () => {
    expect(isTarballDownload('get', `${REGISTRY}/registry/thonnas/pkg/-/pkg-1.0.0.tgz`)).toBe(true);
    expect(isTarballDownload(undefined, `${REGISTRY}/a.TGZ?x=1`)).toBe(true);
    expect(isTarballDownload('put', `${REGISTRY}/a.tgz`)).toBe(false);
    expect(isTarballDownload('get', `${REGISTRY}/registry/thonnas/pkg`)).toBe(false);
    expect(isTarballDownload('get', 'not a url')).toBe(false);
  });
});

