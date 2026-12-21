/**
 * Tests for the project store (uncommitted cache), header helper, resolve-by-name client and requireLinkedProject().
 * The client cases are driven from the shared contract fixture (AC-35.1, AC-35.5).
 */

import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import contract from '../../../../test/fixtures/contracts/project-link.contract.json';
import { PROJECT_HEADER, getProjectHeaders } from '../project-headers';
import { ProjectLinkError, describeNetworkError, requestProjectLink, requestProjectRename } from '../project-link-client';
import { PROJECT_LINK_CACHE_FILE, ProjectLink, ProjectLinkStore } from '../project-link-store';
import { ensureLinkedProject, findLinkedProject } from '../ensure-linked';
import { LINK_GUIDANCE, ProjectNotLinkedError, requireLinkedProject } from '../require-linked-project';

jest.mock('../../logger', () => ({ Logger: { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() } }));

const REGISTRY = 'https://market.example.test';
const OTHER = 'https://prod.example.test';
const link: ProjectLink = {
  projectId: contract.cases.createByName.response.body.project.id,
  projectName: 'My App',
};

let root: string;
beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-project-link-'));
});
afterEach(async () => {
  await fs.remove(root);
});

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

const manifestFile = () => path.join(root, 'thonnas-package.json');

describe('ProjectLinkStore', () => {
  it('keeps the id in the uncommitted cache and never touches thonnas-package.json', async () => {
    const manifest = { name: 'my-app', dependencies: { a: '1' }, thonnas: { package_type: 'project' } };
    await fs.writeJson(manifestFile(), manifest);
    const before = await fs.readFile(manifestFile(), 'utf8');
    await ProjectLinkStore.write(link, root, REGISTRY);
    expect(await ProjectLinkStore.read(root, REGISTRY)).toEqual(link);
    expect(await fs.readFile(manifestFile(), 'utf8')).toBe(before);
    expect(await fs.pathExists(path.join(root, PROJECT_LINK_CACHE_FILE))).toBe(true);
    expect(PROJECT_LINK_CACHE_FILE.split(path.sep).slice(0, 2)).toEqual(['.thonnas', 'cache']);
    expect(ProjectLinkStore.manifestName(root)).toBe('my-app');
  });

  it('does not read the block an older CLI wrote into the manifest, and only reports that it is there', async () => {
    await fs.writeJson(manifestFile(), { name: 'my-app', thonnas: { marketplace_project: { id: link.projectId, name: 'My App' } } });
    expect(await ProjectLinkStore.read(root, REGISTRY)).toBeNull();
    expect(ProjectLinkStore.hasLegacyManifestBlock(root)).toBe(true);
    await fs.writeJson(manifestFile(), { name: 'my-app' });
    expect(ProjectLinkStore.hasLegacyManifestBlock(root)).toBe(false);
  });

  it('keeps one answer per registry, however the registry is spelled', async () => {
    await ProjectLinkStore.write(link, root, REGISTRY);
    await ProjectLinkStore.write({ projectId: 'c'.repeat(24), projectName: 'My App' }, root, OTHER);
    expect(ProjectLinkStore.readSync(root, `${REGISTRY.toUpperCase()}/`)?.projectId).toBe(link.projectId);
    expect(ProjectLinkStore.readSync(root, OTHER)?.projectId).toBe('c'.repeat(24));
    expect(ProjectLinkStore.readSync(root, 'https://third.example.test')).toBeNull();
    // with two registries cached, a read that names none cannot pick one
    expect(ProjectLinkStore.readSync(root)).toBeNull();
  });

  it('ignores an entry that was resolved for another name: renaming the manifest is a different project', async () => {
    await fs.writeJson(manifestFile(), { name: 'my-app' });
    await ProjectLinkStore.write({ ...link, forName: 'my-app' }, root, REGISTRY);
    expect(ProjectLinkStore.readSync(root, REGISTRY)?.projectId).toBe(link.projectId);
    await fs.writeJson(manifestFile(), { name: 'My  APP' });
    expect(ProjectLinkStore.readSync(root, REGISTRY)).toBeNull();
    await fs.writeJson(manifestFile(), { name: 'MY-APP ' });
    expect(ProjectLinkStore.readSync(root, REGISTRY)?.projectId).toBe(link.projectId); // case and spacing are not a rename
  });

  it('returns null when nothing is cached, and treats a malformed or wrong-shaped cache as nothing', async () => {
    expect(await ProjectLinkStore.read(root)).toBeNull();
    const file = path.join(root, PROJECT_LINK_CACHE_FILE);
    await fs.outputFile(file, '{not json');
    expect(await ProjectLinkStore.read(root, REGISTRY)).toBeNull();
    await fs.outputJson(file, { [REGISTRY]: { id: 'nope', name: 'x' } });
    expect(await ProjectLinkStore.read(root, REGISTRY)).toBeNull();
  });

  it('the name is the manifest name, else the folder name', async () => {
    expect(ProjectLinkStore.projectName(root)).toBe(path.basename(root));
    await fs.writeJson(manifestFile(), { name: ' shop-site ' });
    expect(ProjectLinkStore.projectName(root)).toBe('shop-site');
  });

  it('clears the cache', async () => {
    await ProjectLinkStore.write(link, root);
    await ProjectLinkStore.clear(root);
    expect(await ProjectLinkStore.read(root)).toBeNull();
  });

  it('writeManifestName changes only the name and leaves no temp files', async () => {
    await fs.writeJson(manifestFile(), { name: 'old', dependencies: { a: '1' }, thonnas: { package_type: 'project' } });
    await ProjectLinkStore.writeManifestName('new-name', root);
    expect(await fs.readJson(manifestFile())).toEqual({ name: 'new-name', dependencies: { a: '1' }, thonnas: { package_type: 'project' } });
    expect((await fs.readdir(root)).filter((n) => n.endsWith('.tmp'))).toEqual([]);
  });
});

describe('getProjectHeaders (AC-35.2)', () => {
  it('is empty when the project has not been resolved', () => {
    expect(getProjectHeaders(REGISTRY, root)).toEqual({});
  });

  it('carries X-Thonnas-Project for the registry the project was resolved at, however it is spelled, and for no other', async () => {
    await ProjectLinkStore.write(link, root, REGISTRY);
    expect(getProjectHeaders(REGISTRY, root)).toEqual({ [PROJECT_HEADER]: link.projectId });
    expect(getProjectHeaders(`${REGISTRY.toUpperCase()}/`, root)).toEqual({ [PROJECT_HEADER]: link.projectId });
    expect(getProjectHeaders(OTHER, root)).toEqual({});
    expect(contract.headerOnLaterRequests.name).toBe(PROJECT_HEADER);
  });
});

describe('requireLinkedProject (AC-35.4)', () => {
  it('stops a project that is not resolved with sign-in guidance and the package name', () => {
    let error: unknown;
    try {
      requireLinkedProject({ packageName: '@vendor/paid', root });
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(ProjectNotLinkedError);
    const message = (error as Error).message;
    expect(message).toContain('@vendor/paid is a paid package');
    expect(message).toContain('thonnas login');
    expect(message).toContain(LINK_GUIDANCE);
  });

  it('works without a package name', () => {
    expect(() => requireLinkedProject({ root })).toThrow(/This project has not been matched/);
  });

  it('returns the project when it is cached', async () => {
    await ProjectLinkStore.write(link, root);
    expect(requireLinkedProject({ packageName: '@vendor/paid', root })).toEqual(link);
  });
});

describe('ensureLinkedProject', () => {
  const ok = (name: string, id = link.projectId) => ({ project: { id, name, status: 'active', createdAt: '', lastActiveAt: '' }, created: false });

  it('asks by the manifest name alone (never an id), caches the answer, and asks no more for that registry', async () => {
    await fs.writeJson(manifestFile(), { name: 'shop-site' });
    const before = await fs.readFile(manifestFile(), 'utf8');
    const request = jest.fn(async ({ name }: { name: string }) => ok(name));
    const made = await ensureLinkedProject({ root, registryUrl: REGISTRY, token: 't', request });
    expect(request).toHaveBeenCalledWith({ registryUrl: REGISTRY, token: 't', name: 'shop-site' });
    expect(made).toEqual({ projectId: link.projectId, projectName: 'shop-site', forName: 'shop-site' });
    expect(await ensureLinkedProject({ root, registryUrl: `${REGISTRY}/`, token: 't', request })).toEqual(made);
    expect(request).toHaveBeenCalledTimes(1);
    expect(await fs.readFile(manifestFile(), 'utf8')).toBe(before);
  });

  it('uses the folder name when the manifest has no name', async () => {
    const request = jest.fn(async ({ name }: { name: string }) => ok(name));
    await ensureLinkedProject({ root, registryUrl: REGISTRY, token: 't', request });
    expect(request.mock.calls[0][0].name).toBe(path.basename(root));
  });

  it('each marketplace instance is asked by the same name and may answer its own id', async () => {
    await fs.writeJson(manifestFile(), { name: 'shop-site' });
    const request = jest.fn(async ({ name, registryUrl }: { name: string; registryUrl: string }) => ok(name, registryUrl === REGISTRY ? 'a'.repeat(24) : 'b'.repeat(24)));
    expect((await ensureLinkedProject({ root, registryUrl: REGISTRY, token: 't', request })).projectId).toBe('a'.repeat(24));
    expect((await ensureLinkedProject({ root, registryUrl: OTHER, token: 't', request })).projectId).toBe('b'.repeat(24));
    expect(request.mock.calls.map(([r]) => [r.registryUrl, r.name])).toEqual([
      [REGISTRY, 'shop-site'],
      [OTHER, 'shop-site'],
    ]);
    expect(getProjectHeaders(REGISTRY, root)).toEqual({ [PROJECT_HEADER]: 'a'.repeat(24) });
  });

  it('a deleted cache or a renamed manifest only costs one more request: the marketplace decides the project, not the checkout', async () => {
    await fs.writeJson(manifestFile(), { name: 'shop-site' });
    const request = jest.fn(async ({ name }: { name: string }) => ok(name, name === 'shop-site' ? 'a'.repeat(24) : 'b'.repeat(24)));
    await ensureLinkedProject({ root, registryUrl: REGISTRY, token: 't', request });
    await ProjectLinkStore.clear(root);
    expect((await ensureLinkedProject({ root, registryUrl: REGISTRY, token: 't', request })).projectId).toBe('a'.repeat(24));
    await fs.writeJson(manifestFile(), { name: 'other-site' });
    expect((await ensureLinkedProject({ root, registryUrl: REGISTRY, token: 't', request })).projectId).toBe('b'.repeat(24));
    expect(request.mock.calls.map(([r]) => r.name)).toEqual(['shop-site', 'shop-site', 'other-site']);
  });

  it('caches nothing when the marketplace refuses or cannot be reached', async () => {
    const request = jest.fn().mockRejectedValue(new ProjectLinkError('unreachable', 'down'));
    await expect(ensureLinkedProject({ root, registryUrl: REGISTRY, token: 't', request })).rejects.toBeInstanceOf(ProjectLinkError);
    expect(ProjectLinkStore.readSync(root, REGISTRY)).toBeNull();
  });

  it('still answers when the cache cannot be written', async () => {
    const request = jest.fn(async ({ name }: { name: string }) => ok(name));
    const store = { readSync: () => null, projectName: () => 'x', write: jest.fn().mockRejectedValue(new Error('read-only')) };
    expect((await ensureLinkedProject({ root, registryUrl: REGISTRY, token: 't', request, store })).projectId).toBe(link.projectId);
  });
});

describe('findLinkedProject (steps that must never fail a release)', () => {
  const ok = (name: string) => ({ project: { id: link.projectId, name, status: 'active', createdAt: '', lastActiveAt: '' }, created: false });

  it('answers from the cache without a token or a request', async () => {
    await ProjectLinkStore.write(link, root, REGISTRY);
    const request = jest.fn();
    const resolveToken = jest.fn();
    expect(await findLinkedProject({ root, registryUrl: REGISTRY, resolveToken, request })).toEqual(link);
    expect(resolveToken).not.toHaveBeenCalled();
    expect(request).not.toHaveBeenCalled();
  });

  it('with no cache it asks when signed in, and is null when signed out or when the marketplace fails', async () => {
    const request = jest.fn(async ({ name }: { name: string }) => ok(name));
    expect(await findLinkedProject({ root, registryUrl: REGISTRY, resolveToken: async () => null, request })).toBeNull();
    expect(request).not.toHaveBeenCalled();
    const failing = jest.fn().mockRejectedValue(new Error('boom'));
    expect(await findLinkedProject({ root, registryUrl: REGISTRY, token: 't', request: failing })).toBeNull();
    expect((await findLinkedProject({ root, registryUrl: REGISTRY, token: 't', request }))?.projectId).toBe(link.projectId);
  });
});

describe('requestProjectLink against the contract fixture', () => {
  const base = { registryUrl: `${REGISTRY}/`, token: 'jwt-token' };

  it('create by name: posts the fixture request with the bearer token and returns the project (201)', async () => {
    const c = contract.cases.createByName;
    const fetchImpl = jest.fn().mockResolvedValue(jsonResponse(c.response.status, c.response.body));
    const result = await requestProjectLink({ ...base, name: c.request.name, fetchImpl });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe(`${REGISTRY}${contract.endpoint.path}`);
    expect(init.method).toBe('POST');
    expect(init.headers.Authorization).toBe('Bearer jwt-token');
    expect(JSON.parse(init.body)).toEqual(c.request);
    expect(result.created).toBe(true);
    expect(result.project.id).toBe(c.response.body.project.id);
  });

  it('the same name again: the same project, created is false (200)', async () => {
    const c = contract.cases.resolveExistingByName;
    const fetchImpl = jest.fn().mockResolvedValue(jsonResponse(c.response.status, c.response.body));
    const result = await requestProjectLink({ ...base, name: c.request.name, fetchImpl });
    expect(JSON.parse(fetchImpl.mock.calls[0][1].body)).toEqual(c.request);
    expect(result.created).toBe(false);
    expect(result.project.id).toBe(contract.cases.createByName.response.body.project.id);
  });

  it('not authenticated (401): says to log in and that nothing was created (AC-35.5)', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(jsonResponse(401, { message: 'Unauthorized' }));
    const error = await requestProjectLink({ ...base, name: 'x', fetchImpl }).catch((e) => e);
    expect(error.kind).toBe('not_authenticated');
    expect(error.message).toContain('thonnas login');
    expect(error.message).toContain('No project was created or linked');
  });

  it('unreachable marketplace: clear message naming the registry, nothing created (AC-35.5)', async () => {
    const fetchImpl = jest.fn().mockRejectedValue(Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } }));
    const error = await requestProjectLink({ ...base, name: 'x', fetchImpl }).catch((e) => e);
    expect(error.kind).toBe('unreachable');
    expect(error.message).toContain(base.registryUrl);
    expect(error.message).toContain('ECONNREFUSED');
    expect(error.message).toContain('No project was created or linked');
  });

  it('names the real network cause, including one nested in an AggregateError and timeouts', () => {
    expect(describeNetworkError(Object.assign(new TypeError('fetch failed'), { cause: { errors: [{ code: 'ECONNREFUSED' }] } }))).toBe('ECONNREFUSED');
    expect(describeNetworkError(Object.assign(new Error('x'), { name: 'TimeoutError' }))).toBe('timed out');
    expect(describeNetworkError(Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } }))).toBe('ENOTFOUND');
    expect(describeNetworkError(new Error('weird'))).toBe('network error');
  });

  it('not owned (404) and invalid (400) pass the API message through', async () => {
    const notFound = jest.fn().mockResolvedValue(jsonResponse(404, { error: { code: 'project_not_found', message: 'Project not found' } }));
    expect((await requestProjectLink({ ...base, projectId: 'a'.repeat(24), fetchImpl: notFound }).catch((e) => e)).kind).toBe('not_found');
    const bad = jest.fn().mockResolvedValue(jsonResponse(400, { error: { code: 'invalid_project_link', message: 'Provide exactly one' } }));
    const error = await requestProjectLink({ ...base, name: 'x', fetchImpl: bad }).catch((e) => e);
    expect(error.kind).toBe('invalid_request');
    expect(error.message).toBe('Provide exactly one');
  });

  it('server errors do not leak internals and say nothing was linked', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(new Response('<html>boom</html>', { status: 502 }));
    const error = await requestProjectLink({ ...base, name: 'x', fetchImpl }).catch((e) => e);
    expect(error.kind).toBe('server_error');
    expect(error.message).toContain('HTTP 502');
    expect(error.message).not.toContain('boom');
  });

  it('an unexpected 200 body is rejected rather than trusted', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(jsonResponse(200, { ok: true }));
    const error = await requestProjectLink({ ...base, name: 'x', fetchImpl }).catch((e) => e);
    expect(error.kind).toBe('bad_response');
  });

  it('refuses a request with neither a name nor a projectId before any request', async () => {
    const fetchImpl = jest.fn();
    await expect(requestProjectLink({ ...base, fetchImpl })).rejects.toMatchObject({ kind: 'invalid_request' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

});

describe('requestProjectRename', () => {
  const base = { registryUrl: `${REGISTRY}/`, token: 'jwt-token', projectId: link.projectId, name: 'New Name' };
  const view = { id: link.projectId, name: 'New Name', status: 'active', createdAt: '', lastActiveAt: '' };

  it('patches the project with the new name and the bearer token, and returns the view', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(jsonResponse(200, view));
    expect(await requestProjectRename({ ...base, fetchImpl })).toEqual(view);
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe(`${REGISTRY}/api/v1/projects/${link.projectId}`);
    expect(init.method).toBe('PATCH');
    expect(init.headers.Authorization).toBe('Bearer jwt-token');
    expect(JSON.parse(init.body)).toEqual({ name: 'New Name' });
  });

  it('a taken name, a project that is not the account\'s, a signed-out user and an odd answer are each their own error', async () => {
    const taken = jest.fn().mockResolvedValue(jsonResponse(409, { error: { code: 'project_name_taken', message: 'You already have a project named "New Name". Choose another name.' } }));
    await expect(requestProjectRename({ ...base, fetchImpl: taken })).rejects.toMatchObject({ kind: 'duplicate_name', message: expect.stringContaining('Choose another name') });
    await expect(requestProjectRename({ ...base, fetchImpl: jest.fn().mockResolvedValue(jsonResponse(404, {})) })).rejects.toMatchObject({ kind: 'not_found' });
    await expect(requestProjectRename({ ...base, fetchImpl: jest.fn().mockResolvedValue(jsonResponse(401, {})) })).rejects.toMatchObject({ kind: 'not_authenticated' });
    await expect(requestProjectRename({ ...base, fetchImpl: jest.fn().mockResolvedValue(jsonResponse(200, { ok: true })) })).rejects.toMatchObject({ kind: 'bad_response' });
    await expect(requestProjectRename({ ...base, fetchImpl: jest.fn().mockRejectedValue(new TypeError('fetch failed')) })).rejects.toMatchObject({ kind: 'unreachable' });
  });
});

