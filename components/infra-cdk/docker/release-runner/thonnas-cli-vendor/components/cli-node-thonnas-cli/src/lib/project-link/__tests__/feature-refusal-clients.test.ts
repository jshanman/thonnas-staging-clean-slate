/**
 * The marketplace's `403 feature_unavailable` in the three clients (FEAT-005 T-8.8): the plan route, the deploy authorization, and the shared
 * deploy gate that re-reads the gates once and shows the refusal (AC-9.7, AC-9.10, AC-15.1, AC-15.2).
 *
 * @usecase MonetizationFeatureGate@1.0.0
 */

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { FeatureUnavailableError } from '../../monetization-gates';
import { InstallationTracker, monetizationDigest } from '../../installation-tracker';
import { requestDeployAuthorization } from '../deploy-authorization-client';
import { DeployGate } from '../deploy-gate';
import { requestPurchasePlan } from '../purchase-plan-client';
import { ProjectLinkStore } from '../project-link-store';

jest.mock('../../logger', () => ({ Logger: { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn(), verbose: jest.fn() } }));

const REGISTRY = 'https://market.example.test';
const PROJECT_ID = 'e'.repeat(24);
const asFetch = (fn: unknown) => fn as unknown as typeof fetch;
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
// the real marketplace also adds timestamp, path and method to the details: the client must ignore them
const refusal = (feature: string, packageId?: string, message = 'Not available right now.') => ({
  error: { code: 'feature_unavailable', message, details: { feature, ...(packageId ? { packageId } : {}), timestamp: 'now', path: '/x', method: 'POST' } },
});

describe('purchase plan route', () => {
  const ask = (fetchImpl: unknown) => requestPurchasePlan({ registryUrl: REGISTRY, projectId: PROJECT_ID, token: 'tok', packageIds: ['@v/p'], fetchImpl: asFetch(fetchImpl) });

  it('a 403 feature_unavailable is its own outcome with the server message, the feature and the package', async () => {
    const outcome = await ask(jest.fn().mockResolvedValue(json(403, refusal('pay_on_install', '@v/p', '@v/p: Paying is off.'))));
    expect(outcome.kind).toBe('feature_unavailable');
    const error = (outcome as { error: FeatureUnavailableError }).error;
    expect(error.feature).toBe('pay_on_install');
    expect(error.packageId).toBe('@v/p');
    expect(error.message).toBe('[feature_unavailable] @v/p: Paying is off.');
    expect(error.fromServer).toBe(true);
  });

  it('is never read as a purchases_unavailable or a payment problem', async () => {
    const outcome = await ask(jest.fn().mockResolvedValue(json(403, refusal('subscribe_on_install'))));
    expect(outcome.kind).not.toBe('purchases_unavailable');
    expect(outcome.kind).not.toBe('failed');
  });

  it('the old purchases_unavailable answer still works', async () => {
    const outcome = await ask(jest.fn().mockResolvedValue(json(403, { error: { code: 'purchases_unavailable', message: 'off' } })));
    expect(outcome.kind).toBe('purchases_unavailable');
  });
});

describe('deploy authorization route', () => {
  it('a 403 feature_unavailable is its own outcome', async () => {
    const outcome = await requestDeployAuthorization({ registryUrl: REGISTRY, projectId: PROJECT_ID, token: 'tok', env: 'production', fetchImpl: asFetch(jest.fn().mockResolvedValue(json(403, refusal('pay_on_deploy')))) });
    expect(outcome.kind).toBe('feature_unavailable');
    expect((outcome as { error: FeatureUnavailableError }).error.feature).toBe('pay_on_deploy');
  });
});

describe('deploy gate', () => {
  let root: string;
  beforeEach(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'feature-refusal-deploy-'));
    await ProjectLinkStore.write({ projectId: PROJECT_ID, projectName: 'P' }, root);
  });
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  const record = (type: string) =>
    new InstallationTracker(root).recordInstallation({ name: '@v/dep', version: '1.0.0', installedAt: 'x', monetization: { type, registry: REGISTRY, digest: monetizationDigest(REGISTRY, '@v/dep', '1.0.0', type) } });
  const gate = (fetchImpl: unknown, extra: Record<string, unknown> = {}) =>
    new DeployGate({ env: 'production', root, resolveToken: async () => 'tok', fetchImpl: asFetch(fetchImpl), out: { info: () => undefined, warn: () => undefined }, ...extra });
  const world = (deployAnswer: Response) =>
    jest.fn(async (url: string | URL | Request) => (String(url).includes('/deploy-authorizations') ? deployAnswer : json(200, { monetization: { type: 'one_time_deploy' } })));

  it('the refusal is thrown as the one refusal with exit 1, and the gates are re-read exactly once', async () => {
    await record('one_time_deploy');
    const onFeatureRefused = jest.fn().mockResolvedValue(undefined);
    const error = await gate(world(json(403, refusal('pay_on_deploy'))), { onFeatureRefused }).authorize().then(() => undefined, (e: unknown) => e);
    expect(error).toBeInstanceOf(FeatureUnavailableError);
    expect((error as FeatureUnavailableError).exitCode).toBe(1);
    expect(onFeatureRefused).toHaveBeenCalledTimes(1);
  });

  it('a project with no monetized record makes no call at all', async () => {
    const fetchImpl = jest.fn();
    await gate(fetchImpl).authorize();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('a held deploy record is asked about even when the gates the CLI holds say off (decision 6): the CLI never refuses locally', async () => {
    await record('one_time_deploy');
    const fetchImpl = world(json(200, { decision: 'allow', environment: 'production', gated: false, licensed: ['@v/dep'] }));
    await gate(fetchImpl).authorize();
    expect(fetchImpl.mock.calls.some((c) => String(c[0]).includes('/deploy-authorizations'))).toBe(true);
  });

  it('a refresh hook that fails never hides the refusal', async () => {
    await record('one_time_deploy');
    const onFeatureRefused = jest.fn().mockRejectedValue(new Error('disk full'));
    const error = await gate(world(json(403, refusal('pay_on_deploy'))), { onFeatureRefused }).authorize().then(() => undefined, (e: unknown) => e);
    expect(onFeatureRefused).toHaveBeenCalledTimes(1);
    expect(error).toBeInstanceOf(FeatureUnavailableError);
    expect((error as FeatureUnavailableError).message).toContain('[feature_unavailable]');
  });
});

