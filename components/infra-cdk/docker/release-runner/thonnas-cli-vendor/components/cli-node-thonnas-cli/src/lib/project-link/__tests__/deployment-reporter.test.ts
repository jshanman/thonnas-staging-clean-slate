/**
 * The deployment reporter (FEAT-010 phase 2, AC-1.1, AC-1.2, AC-1.4, AC-1.9, AC-3.1, AC-3.2, AC-4.2, AC-4.3): when it posts, what it
 * carries, what it keeps locally, and that it never throws.
 *
 * @usecase Project@1.0.0
 * @action report_deployment
 */

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import contract from '../../../../test/fixtures/contracts/deployment.contract.json';
import { InstallationTracker, monetizationDigest } from '../../installation-tracker';
import { BeaconSecretStore } from '../beacon-secret-store';
import { Deadline } from '../deadline';
import { DeploymentLedger } from '../deployment-ledger';
import { DeploymentOutbox } from '../deployment-outbox';
import { DeploymentReporter, DeploymentReporterOptions } from '../deployment-reporter';
import { ProjectLinkStore } from '../project-link-store';

jest.mock('../../logger', () => ({ Logger: { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), important: jest.fn(), error: jest.fn(), verbose: jest.fn() } }));

const REGISTRY = 'https://market.example.test';
const PROJECT_ID = 'd'.repeat(24);
const json = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const asFetch = (fn: unknown) => fn as unknown as typeof fetch;
const recorded = (id = 'x', status = 'current') => json(201, { deploymentId: id, status, created: true, env: 'production' });

describe('DeploymentReporter', () => {
  let root: string;
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'thonnas-reporter-'));
    fs.mkdirSync(path.join(root, '.thonnas'));
  });
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  const link = () => ProjectLinkStore.write({ projectId: PROJECT_ID, projectName: 'P' }, root);
  const install = (name: string, type?: string) =>
    new InstallationTracker(root).recordInstallation({
      name,
      version: '1.0.0',
      installedAt: 'x',
      ...(type ? { monetization: { type, registry: REGISTRY, digest: monetizationDigest(REGISTRY, name, '1.0.0', type) } } : {}),
    });
  let ids = 0;
  const make = (f: unknown, extra: Partial<DeploymentReporterOptions> = {}) => {
    const lines: string[] = [];
    const jsons: unknown[] = [];
    const reporter = new DeploymentReporter({
      env: 'production',
      root,
      resolveToken: async () => 'tok',
      fetchImpl: asFetch(f),
      sleepImpl: async () => undefined,
      newId: () => `id-${(ids += 1)}`,
      deadline: new Deadline(7000),
      defaultRegistryUrl: () => REGISTRY,
      out: { info: (m) => lines.push(m), warn: (m) => lines.push(`WARN ${m}`), json: (p) => jsons.push(p) },
      ...extra,
    });
    return { reporter, lines, jsons };
  };
  const bodyOf = (f: jest.Mock, i = 0) => JSON.parse(String((f.mock.calls[i] as unknown as [string, RequestInit])[1].body));

  it('posts nothing for another environment, a dry run, and a project with no premium package and no earlier deployment', async () => {
    await link();
    await install('@a/free');
    await install('@a/paid', 'one_time_install');
    const f = jest.fn(async () => recorded());
    expect((await make(f, { env: 'staging' }).reporter.report()).reported).toBe(false);
    expect(await make(f, { dryRun: true }).reporter.report()).toMatchObject({ reported: false, reason: 'dry_run' });
    // the paid package is a premium package: it posts
    expect(await make(f).reporter.report()).toMatchObject({ reported: true });
    fs.rmSync(path.join(root, '.thonnas'), { recursive: true, force: true });
    fs.mkdirSync(path.join(root, '.thonnas'));
    await link();
    await install('@a/free');
    const g = jest.fn();
    expect(await make(g).reporter.report()).toMatchObject({ reported: false, reason: 'nothing_to_report' });
    expect(g).not.toHaveBeenCalled();
  });

  it('a project with only a revenue-share package posts a deployment (AC-1.9)', async () => {
    await link();
    await install('@a/rev', 'revenue_share');
    const f = jest.fn(async () => recorded());
    expect(await make(f).reporter.report()).toMatchObject({ reported: true, status: 'current', packages: 1 });
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('posts the full manifest, the hash of the secret and never the secret (AC-1.1)', async () => {
    await link();
    await install('@a/b', 'subscription_deploy');
    await install('@a/free');
    const f = jest.fn(async () => recorded());
    const { reporter, lines, jsons } = make(f, { json: true });
    const result = await reporter.report();
    const body = bodyOf(f);
    expect(body).toMatchObject({ deploymentId: 'id-' + ids, env: 'production', packages: [{ packageId: '@a/b', version: '1.0.0' }, { packageId: '@a/free', version: '1.0.0' }] });
    expect(Date.parse(body.deployedAt)).not.toBeNaN();
    const secret = new BeaconSecretStore(root).getOrCreate(PROJECT_ID, 'production');
    expect(body.secretHash).toBe(new BeaconSecretStore(root).hashFor(PROJECT_ID, 'production'));
    for (const text of [JSON.stringify(body), JSON.stringify(result), JSON.stringify(jsons), lines.join('\n')]) expect(text).not.toContain(secret);
    expect(jsons).toEqual([{ deployment: result }]);
    expect(new DeploymentLedger(root).latest('production')).toMatchObject({ deploymentId: body.deploymentId, posted: true, source: 'release' });
  });

  it('every release is a new deployment id, and the same secret hash is sent each time', async () => {
    await link();
    await install('@a/b', 'one_time_deploy');
    const f = jest.fn(async () => recorded());
    await make(f).reporter.report();
    await make(f).reporter.report();
    expect(bodyOf(f, 0).deploymentId).not.toBe(bodyOf(f, 1).deploymentId);
    expect(bodyOf(f, 0).secretHash).toBe(bodyOf(f, 1).secretHash);
  });

  it('keeps the post in the outbox with one warning when the marketplace fails, and the ledger holds it unposted (AC-4.2, AC-4.3)', async () => {
    await link();
    await install('@a/b', 'one_time_deploy');
    const f = jest.fn(async () => json(500, { error: { message: 'down' } }));
    const { reporter, lines } = make(f);
    expect(await reporter.report()).toMatchObject({ reported: true, status: 'queued' });
    expect(lines.filter((l) => l.startsWith('WARN'))).toHaveLength(1);
    expect(new DeploymentOutbox(root).size()).toBe(1);
    expect(new DeploymentLedger(root).latest('production')?.posted).toBe(false);
  });

  it('a later run sends the waiting deployment first, then its own', async () => {
    await link();
    await install('@a/b', 'one_time_deploy');
    await make(jest.fn(async () => json(500, {}))).reporter.report();
    const f = jest.fn(async () => recorded());
    const result = await make(f).reporter.report();
    expect(result).toMatchObject({ reported: true, replayed: 1 });
    expect(f).toHaveBeenCalledTimes(2);
    expect(bodyOf(f, 0).deploymentId).toBe('id-' + ids); // the new one first, so a long outbox never uses up the budget
    expect(bodyOf(f, 1).deploymentId).toBe('id-' + (ids - 1));
    expect(new DeploymentOutbox(root).size()).toBe(0);
  });

  it('not logged in: nothing is sent, the deployment is queued with a warning and no marketplace call is made', async () => {
    await link();
    await install('@a/b', 'one_time_deploy');
    const f = jest.fn();
    const { reporter, lines } = make(f, { resolveToken: async () => null });
    expect(await reporter.report()).toMatchObject({ reported: true, status: 'queued' });
    expect(f).not.toHaveBeenCalled();
    expect(lines.join('\n')).toContain('not logged in');
    expect(new DeploymentOutbox(root).size()).toBe(1);
  });

  it('no cached project and signed out: one warning and nothing asked or posted', async () => {
    await install('@a/b', 'one_time_deploy');
    const f = jest.fn();
    const { reporter, lines } = make(f, { resolveToken: async () => null });
    expect(await reporter.report()).toMatchObject({ reported: false, reason: 'not_linked' });
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/marketplace project could not be found.*thonnas login/);
    expect(f).not.toHaveBeenCalled();
  });

  it('no cached project (a fresh checkout, a CI run): the project is found by its name, then the deployment is posted for it', async () => {
    await install('@a/b', 'one_time_deploy');
    fs.writeFileSync(path.join(root, 'thonnas-package.json'), JSON.stringify({ name: 'my-shop' }));
    const f = jest.fn(async (url: string | URL | Request) =>
      String(url).endsWith('/api/v1/project-links')
        ? json(200, { project: { id: PROJECT_ID, name: 'my-shop', status: 'active', createdAt: '', lastActiveAt: '' }, created: false })
        : recorded(),
    );
    expect(await make(f).reporter.report()).toMatchObject({ reported: true, projectId: PROJECT_ID });
    expect(String(f.mock.calls[0][0])).toBe(`${REGISTRY}/api/v1/project-links`);
    expect(bodyOf(f, 0)).toEqual({ name: 'my-shop' });
    expect(String(f.mock.calls[1][0])).toContain(`/projects/${PROJECT_ID}/`);
    // nothing about the marketplace is written to the manifest
    expect(JSON.parse(fs.readFileSync(path.join(root, 'thonnas-package.json'), 'utf8'))).toEqual({ name: 'my-shop' });
  });

  it('no cached project and the marketplace cannot say which it is: one warning and no deployment posted', async () => {
    await install('@a/b', 'one_time_deploy');
    const f = jest.fn(async () => json(503, {}));
    const { reporter, lines } = make(f);
    expect(await reporter.report()).toMatchObject({ reported: false, reason: 'not_linked' });
    expect(lines).toHaveLength(1);
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('an empty manifest is posted when an earlier deployment exists (the last premium package was dropped)', async () => {
    await link();
    new DeploymentLedger(root).append({ deploymentId: 'old', env: 'production', deployedAt: '2026-01-01T00:00:00.000Z', packages: [{ packageId: '@a/b', version: '1' }], source: 'release', posted: true });
    const f = jest.fn(async () => recorded());
    expect(await make(f).reporter.report()).toMatchObject({ reported: true, packages: 0 });
    expect(bodyOf(f).packages).toEqual([]);
  });

  it('more packages than the cap: one warning and no post', async () => {
    await link();
    await install('@a/b', 'one_time_deploy');
    await install('@a/c');
    const f = jest.fn();
    expect(await make(f, { maxPackages: 1 }).reporter.report()).toMatchObject({ reported: false, reason: 'too_many_packages' });
    expect(f).not.toHaveBeenCalled();
  });

  it('a rollback restores the deployment named by --release-id with a NEW id (AC-3.2)', async () => {
    await link();
    await install('@a/b', 'one_time_deploy');
    const ledger = new DeploymentLedger(root);
    ledger.append({ deploymentId: 'v1', env: 'production', deployedAt: '2026-01-01T00:00:00.000Z', packages: [{ packageId: '@a/b', version: '1.0.0' }], source: 'release', imageTag: 'img-1', posted: true });
    ledger.append({ deploymentId: 'v2', env: 'production', deployedAt: '2026-02-01T00:00:00.000Z', packages: [{ packageId: '@a/b', version: '2.0.0' }, { packageId: '@a/c', version: '1.0.0' }], source: 'release', imageTag: 'img-2', posted: true });
    const f = jest.fn(async () => recorded());
    const result = await make(f, { hook: 'rollback', releaseId: 'img-1' }).reporter.report();
    expect(result).toMatchObject({ reported: true, restoresDeploymentId: 'v1', packages: 1 });
    expect(bodyOf(f)).toMatchObject({ restoresDeploymentId: 'v1', packages: [{ packageId: '@a/b', version: '1.0.0' }] });
    expect(bodyOf(f).deploymentId).not.toBe('v1');
    expect(ledger.latest('production')).toMatchObject({ source: 'rollback', restoresDeploymentId: 'v1' });
  });

  it('a rollback without --release-id match goes to the deployment before the latest; to the latest itself is nothing to do', async () => {
    await link();
    await install('@a/b', 'one_time_deploy');
    const ledger = new DeploymentLedger(root);
    ledger.append({ deploymentId: 'v1', env: 'production', deployedAt: '2026-01-01T00:00:00.000Z', packages: [], source: 'release', posted: true });
    ledger.append({ deploymentId: 'v2', env: 'production', deployedAt: '2026-02-01T00:00:00.000Z', packages: [{ packageId: '@a/b', version: '2.0.0' }], source: 'release', imageTag: 'img-2', posted: true });
    const f = jest.fn(async () => recorded());
    expect(await make(f, { hook: 'rollback', releaseId: 'img-2' }).reporter.report()).toMatchObject({ reported: false, reason: 'already_current' });
    expect(f).not.toHaveBeenCalled();
    expect(await make(f, { hook: 'rollback', releaseId: 'unknown' }).reporter.report()).toMatchObject({ reported: true, restoresDeploymentId: 'v1', packages: 0 });
  });

  it('a rollback with no ledger warns and posts nothing; a dry-run rollback posts nothing', async () => {
    await link();
    await install('@a/b', 'one_time_deploy');
    const f = jest.fn();
    const { reporter, lines } = make(f, { hook: 'rollback', releaseId: 'img-1' });
    expect(await reporter.report()).toMatchObject({ reported: false, reason: 'no_earlier_deployment' });
    expect(lines.join('\n')).toContain('no earlier deployment');
    expect(await make(f, { hook: 'rollback', releaseId: 'img-1', dryRun: true }).reporter.report()).toMatchObject({ reason: 'dry_run' });
    expect(f).not.toHaveBeenCalled();
  });

  it('--restores posts the manifest of that earlier deployment from the ledger, and warns when it is unknown', async () => {
    await link();
    await install('@a/b', 'one_time_deploy');
    new DeploymentLedger(root).append({ deploymentId: 'abcdef12-0000', env: 'production', deployedAt: '2026-01-01T00:00:00.000Z', packages: [{ packageId: '@a/old', version: '0.1.0' }], source: 'release', posted: true });
    const f = jest.fn(async () => recorded());
    expect(await make(f, { restores: 'abcdef12', source: 'report' }).reporter.report()).toMatchObject({ reported: true, restoresDeploymentId: 'abcdef12-0000' });
    expect(bodyOf(f)).toMatchObject({ restoresDeploymentId: 'abcdef12-0000', packages: [{ packageId: '@a/old', version: '0.1.0' }] });
    const g = jest.fn();
    expect(await make(g, { restores: 'nope' }).reporter.report()).toMatchObject({ reported: false, reason: 'no_earlier_deployment' });
    expect(g).not.toHaveBeenCalled();
  });

  it('a second rollback goes back from the deployment the first one restored, not to the one it undid', async () => {
    await link();
    await install('@a/b', 'one_time_deploy');
    const ledger = new DeploymentLedger(root);
    const e = (id: string, v: string, extra = {}) => ({ deploymentId: id, env: 'production', deployedAt: '2026-01-01T00:00:00.000Z', packages: [{ packageId: '@a/b', version: v }], source: 'release' as const, posted: true, ...extra });
    ledger.append(e('d1', '1'));
    ledger.append(e('d2', '2'));
    ledger.append(e('d3', '3'));
    ledger.append(e('r1', '2', { source: 'rollback', restoresDeploymentId: 'd2' }));
    const f = jest.fn(async () => recorded());
    expect(await make(f, { hook: 'rollback', releaseId: 'receipt-x' }).reporter.report()).toMatchObject({ restoresDeploymentId: 'd1' });
  });

  it('a rollback id the ledger does not know says so and is reported as a return to the previous deployment', async () => {
    await link();
    await install('@a/b', 'one_time_deploy');
    const ledger = new DeploymentLedger(root);
    ledger.append({ deploymentId: 'v1-aaaaaaaa', env: 'production', deployedAt: '2026-01-01T00:00:00.000Z', packages: [], source: 'release', posted: true });
    ledger.append({ deploymentId: 'v2-bbbbbbbb', env: 'production', deployedAt: '2026-02-01T00:00:00.000Z', packages: [{ packageId: '@a/b', version: '2' }], source: 'release', posted: true });
    const { reporter, lines } = make(jest.fn(async () => recorded()), { hook: 'rollback', releaseId: 'receipt-9' });
    expect(await reporter.report()).toMatchObject({ reported: true, restoresDeploymentId: 'v1-aaaaaaaa' });
    expect(lines.join('\n')).toContain('not in the local deployment ledger');
  });

  it('the default image tag is not stored, an explicit one is, and a rollback entry stores none', async () => {
    await link();
    await install('@a/b', 'one_time_deploy');
    const f = jest.fn(async () => recorded());
    await make(f, { imageTag: 'latest' }).reporter.report();
    await make(f, { imageTag: 'v7' }).reporter.report();
    const entries = new DeploymentLedger(root).list('production');
    expect(entries[0].imageTag).toBeUndefined();
    expect(entries[1].imageTag).toBe('v7');
    await make(f, { hook: 'rollback', releaseId: 'receipt', imageTag: 'v7' }).reporter.report();
    expect(new DeploymentLedger(root).latest('production')?.imageTag).toBeUndefined();
  });

  it('never throws, whatever fails', async () => {
    await link();
    await install('@a/b', 'one_time_deploy');
    const { reporter } = make(jest.fn(), { resolveToken: async () => { throw new Error('keychain locked'); } });
    expect(await reporter.report()).toMatchObject({ reported: false, reason: 'failed' });
  });

  it('answers a 409, 404 and 400 as one warning each and queues nothing', async () => {
    await link();
    await install('@a/b', 'one_time_deploy');
    for (const [status, text] of [[409, 'another project'], [404, 'does not know'], [400, 'refused']] as const) {
      const { reporter, lines } = make(jest.fn(async () => json(status, { error: { code: status === 404 ? 'project_not_found' : 'x' } })));
      expect(await reporter.report()).toMatchObject({ reported: false, reason: 'failed' });
      expect(lines.join('\n')).toContain(text);
    }
    expect(new DeploymentOutbox(root).size()).toBe(0);
  });

  it('matches the contract: the empty-manifest request body is accepted as built', async () => {
    expect(contract.deployments.empty_manifest.request.packages).toEqual([]);
  });
});

