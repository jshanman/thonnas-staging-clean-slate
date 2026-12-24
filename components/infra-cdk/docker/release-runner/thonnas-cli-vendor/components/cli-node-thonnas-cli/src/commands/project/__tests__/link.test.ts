/**
 * Tests for `thonnas project link` and `thonnas project rename` (AC-35.1, AC-35.5): the project is found by the
 * manifest name alone, nothing is written to thonnas-package.json except by a rename the marketplace accepted, and a
 * failure leaves no local state.
 */

import { ProjectLinkError, ProjectLinkResult } from '../../../lib/project-link';
import { ProjectLinkDeps, defaultProjectLinkDeps, runProjectLink, runProjectRename } from '../link';
import { AuthTokenResolver } from '../../../lib/auth-token-resolver';

jest.mock('../../../lib/logger', () => ({ Logger: { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() } }));

const ID_A = 'a'.repeat(24);
const REGISTRY = 'https://market.example.test';
const ROOT = '/work/my-folder';

const result = (id: string, name: string, created: boolean): ProjectLinkResult => ({
  created,
  project: { id, name, status: 'active', createdAt: '2026-11-05T00:00:00.000Z', lastActiveAt: '2026-11-05T00:00:00.000Z' },
});

function makeDeps(over: Partial<ProjectLinkDeps> = {}, storeOver: Partial<ProjectLinkDeps['store']> = {}) {
  const write = jest.fn().mockResolvedValue(undefined);
  const writeManifestName = jest.fn().mockResolvedValue(undefined);
  const deps: ProjectLinkDeps = {
    getToken: jest.fn().mockResolvedValue('jwt'),
    getRegistryUrl: jest.fn().mockResolvedValue(REGISTRY),
    request: jest.fn().mockResolvedValue(result(ID_A, 'my-app', true)),
    rename: jest.fn().mockImplementation(async ({ name }: { name: string }) => result(ID_A, name, false).project),
    store: { write, writeManifestName, getRoot: () => ROOT, projectName: () => 'my-app', manifestName: () => 'my-app', hasLegacyManifestBlock: () => false, ...storeOver },
    out: { success: jest.fn(), info: jest.fn(), warning: jest.fn() },
    ...over,
  };
  return { deps, write, writeManifestName };
}

describe('runProjectLink', () => {
  it('asks for the project by the manifest name alone, caches the answer for that registry, and never writes the manifest (AC-35.1)', async () => {
    const { deps, write, writeManifestName } = makeDeps();
    const outcome = await runProjectLink({}, deps);
    expect(deps.request).toHaveBeenCalledWith({ registryUrl: REGISTRY, token: 'jwt', name: 'my-app' });
    expect(write).toHaveBeenCalledWith({ projectId: ID_A, projectName: 'my-app', forName: 'my-app' }, ROOT, REGISTRY);
    expect(writeManifestName).not.toHaveBeenCalled();
    expect(outcome).toMatchObject({ created: true, link: { projectId: ID_A } });
    expect(deps.out.success).toHaveBeenCalledWith(expect.stringContaining('Registered "my-app"'));
  });

  it('an existing project is shown, not registered again', async () => {
    const { deps } = makeDeps({ request: jest.fn().mockResolvedValue(result(ID_A, 'my-app', false)) });
    expect((await runProjectLink({}, deps)).created).toBe(false);
    expect(deps.out.success).toHaveBeenCalledWith(expect.stringContaining('This project is "my-app"'));
  });

  it('says that a block left by an older CLI is no longer used', async () => {
    const { deps } = makeDeps({}, { hasLegacyManifestBlock: () => true });
    await runProjectLink({}, deps);
    expect(deps.out.info).toHaveBeenCalledWith(expect.stringContaining('marketplace_project'));
  });

  it('a cache that cannot be written does not fail the command', async () => {
    const { deps } = makeDeps({}, { write: jest.fn().mockRejectedValue(new Error('read-only')) });
    expect((await runProjectLink({}, deps)).link?.projectId).toBe(ID_A);
  });

  it('offline or refused: the error surfaces and nothing is cached (AC-35.5)', async () => {
    const { deps, write } = makeDeps({ request: jest.fn().mockRejectedValue(new ProjectLinkError('unreachable', 'Could not reach the marketplace')) });
    await expect(runProjectLink({}, deps)).rejects.toMatchObject({ kind: 'unreachable' });
    expect(write).not.toHaveBeenCalled();
  });

  it('not logged in: stops before calling the marketplace', async () => {
    const { deps, write } = makeDeps({ getToken: jest.fn().mockResolvedValue(null) });
    await expect(runProjectLink({}, deps)).rejects.toMatchObject({ kind: 'not_authenticated', message: expect.stringContaining('thonnas login') });
    expect(deps.request).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
  });

  it('--dry-run reports what would happen and calls nothing, writes nothing', async () => {
    const { deps, write } = makeDeps();
    expect(await runProjectLink({ dryRun: true }, deps)).toEqual({ link: null, created: false, dryRun: true });
    expect(deps.request).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
    expect(deps.out.info).toHaveBeenCalledWith(expect.stringContaining('[dry run]'));
  });
});

describe('runProjectRename', () => {
  it('renames the project the old name resolves to, then the manifest, then caches the id under the new name', async () => {
    const order: string[] = [];
    const { deps, write, writeManifestName } = makeDeps({
      request: jest.fn().mockImplementation(async () => (order.push('resolve'), result(ID_A, 'my-app', false))),
      rename: jest.fn().mockImplementation(async ({ name }: { name: string }) => (order.push('rename'), result(ID_A, name, false).project)),
    });
    writeManifestName.mockImplementation(async () => void order.push('manifest'));
    const outcome = await runProjectRename({ name: '  shop-site ' }, deps);
    expect(order).toEqual(['resolve', 'rename', 'manifest']);
    expect(deps.request).toHaveBeenCalledWith({ registryUrl: REGISTRY, token: 'jwt', name: 'my-app' });
    expect(deps.rename).toHaveBeenCalledWith({ registryUrl: REGISTRY, token: 'jwt', projectId: ID_A, name: 'shop-site' });
    expect(writeManifestName).toHaveBeenCalledWith('shop-site', ROOT);
    expect(write).toHaveBeenCalledWith({ projectId: ID_A, projectName: 'shop-site', forName: 'shop-site' }, ROOT, REGISTRY);
    expect(outcome.link).toMatchObject({ projectId: ID_A, projectName: 'shop-site' });
  });

  it('a name the marketplace refuses leaves the manifest and the cache as they were', async () => {
    const { deps, write, writeManifestName } = makeDeps({ rename: jest.fn().mockRejectedValue(new ProjectLinkError('duplicate_name', 'You already have a project named "shop-site". Choose another name.', 409)) });
    await expect(runProjectRename({ name: 'shop-site' }, deps)).rejects.toMatchObject({ kind: 'duplicate_name' });
    expect(writeManifestName).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
  });

  it('a marketplace that already has the new name (the manifest was left behind) only updates the manifest', async () => {
    const { deps, writeManifestName } = makeDeps({ request: jest.fn().mockResolvedValue(result(ID_A, 'shop-site', false)) });
    await runProjectRename({ name: 'shop-site' }, deps);
    expect(deps.rename).not.toHaveBeenCalled();
    expect(writeManifestName).toHaveBeenCalledWith('shop-site', ROOT);
  });

  it('refuses an empty name, a manifest without a name and a signed-out user before anything is sent', async () => {
    await expect(runProjectRename({ name: '   ' }, makeDeps().deps)).rejects.toMatchObject({ kind: 'invalid_request' });
    const noName = makeDeps({}, { manifestName: () => null });
    await expect(runProjectRename({ name: 'x' }, noName.deps)).rejects.toMatchObject({ kind: 'invalid_request' });
    const signedOut = makeDeps({ getToken: jest.fn().mockResolvedValue(null) });
    await expect(runProjectRename({ name: 'x' }, signedOut.deps)).rejects.toMatchObject({ kind: 'not_authenticated' });
    for (const d of [noName, signedOut]) {
      expect(d.deps.request).not.toHaveBeenCalled();
      expect(d.writeManifestName).not.toHaveBeenCalled();
    }
  });

  it('--dry-run says what would change and calls nothing, writes nothing', async () => {
    const { deps, writeManifestName } = makeDeps();
    expect(await runProjectRename({ name: 'shop-site', dryRun: true }, deps)).toMatchObject({ dryRun: true });
    expect(deps.request).not.toHaveBeenCalled();
    expect(deps.rename).not.toHaveBeenCalled();
    expect(writeManifestName).not.toHaveBeenCalled();
  });
});

describe('defaultProjectLinkDeps', () => {
  it('takes the token from the standard resolver (THONNAS_REGISTRY_AUTH_TOKEN, then thonnas login)', async () => {
    const spy = jest.spyOn(AuthTokenResolver, 'resolveToken').mockResolvedValue('from-resolver');
    expect(await defaultProjectLinkDeps().getToken()).toBe('from-resolver');
    spy.mockRestore();
  });
});

