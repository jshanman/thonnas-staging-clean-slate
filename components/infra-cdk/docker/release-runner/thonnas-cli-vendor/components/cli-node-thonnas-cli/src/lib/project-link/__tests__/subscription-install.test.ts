/**
 * The install flow for a subscription package (FEAT-003 phase 3b, AC-44.1, AC-44.3, AC-45.3, AC-46.3): classification, the guard at
 * download, the interval sent with the plan request, the order text (interval, recurring price, first-year cost, total due now),
 * the refusals the marketplace answers (mixed set, interval not offered) and the lapsed-subscription message. The plan answers come
 * from the shared contract fixture.
 *
 * @usecase Project@1.0.0
 * @action purchase
 */

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import contract from '../../../../test/fixtures/contracts/purchase-plan.contract.json';
import refusals from '../../../../test/fixtures/contracts/registry-refusal.contract.json';
import { parseInstallInterval } from '../../../commands/install';
import { PAYMENT_PENDING_EXIT_CODE, PaidInstallDryRunStop, PaidInstallError, PaidInstallGate } from '../paid-install-gate';
import { requestPurchasePlan } from '../purchase-plan-client';
import { ProjectLinkStore } from '../project-link-store';
import { describeRefusal, parseRegistryRefusal, refusalExitCode } from '../registry-refusal';

jest.mock('../../logger', () => ({ Logger: { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() } }));

const REGISTRY = 'https://market.example.test';
const PROJECT_ID = 'e'.repeat(24);
const subscriptionPlan = contract.create.responses.createdSubscription.body;

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}
const errorBody = (code: string, details?: unknown) => ({ error: { code, message: `${code} message`, details } });
const asFetch = (fn: unknown) => fn as unknown as typeof fetch;

describe('PaidInstallGate for a subscription package', () => {
  let root: string;
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'thonnas-sub-'));
    fs.mkdirSync(path.join(root, '.thonnas'));
    fs.mkdirSync(path.join(root, 'components'));
  });
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  const TYPES: Record<string, string> = {
    'sub-pkg': 'subscription_install',
    'sub-deploy': 'subscription_deploy',
    'paid-a': 'one_time_install',
    free: 'free',
  };
  const link = () => ProjectLinkStore.write({ projectId: PROJECT_ID, projectName: 'P' }, root);
  const world = (planResponse: (body: any) => Response) =>
    jest.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const u = String(url);
      if (u.includes('/purchase-plans') && init?.method === 'POST') return planResponse(JSON.parse(String(init.body)));
      const detail = u.match(/\/marketplace\/packages\/vendor\/([^/]+)\//);
      if (detail) return TYPES[detail[1]] ? json(200, { monetization: { type: TYPES[detail[1]] } }) : json(200, {});
      const meta = u.match(/\/registry\/vendor\/([^/]+)\/1\.0\.0$/);
      if (meta) return json(200, { version: '1.0.0', thonnas: { dependencies: { '@vendor/free': '^1.0.0' }, package_type: 'module' } });
      return json(404, {});
    });
  const makeGate = (fetchImpl: unknown, extra: Record<string, unknown> = {}) => {
    const info: string[] = [];
    const gate = new PaidInstallGate({
      registryUrl: REGISTRY,
      root,
      interactive: false,
      resolveToken: async () => 'tok',
      fetchImpl: asFetch(fetchImpl),
      out: { info: (m) => info.push(m), warn: (m) => info.push(`WARN ${m}`) },
      ...extra,
    });
    return { gate, info };
  };
  const set = (...names: string[]) => names.map((name) => ({ name: `@vendor/${name}`, version: '1.0.0' }));
  const posts = (f: jest.Mock) => f.mock.calls.filter(([, i]) => i?.method === 'POST');
  const postedLines = (f: jest.Mock) => JSON.parse(String(posts(f)[0][1]?.body)).lines;

  it('classifies subscription_install as a subscription (ordered and guarded) and subscription_deploy as a deploy evaluation (phase 5b)', async () => {
    const { gate } = makeGate(world(() => json(200, {})));
    expect((await gate.classify('@vendor/sub-pkg', '1.0.0')).kind).toBe('subscription');
    expect((await gate.classify('@vendor/sub-deploy', '1.0.0')).kind).toBe('deploy');
  });

  it('the download guard refuses an uncleared subscription package, and its dependencies come from version metadata', async () => {
    const fetchImpl = world(() => json(200, {}));
    const { gate } = makeGate(fetchImpl);
    await expect(gate.check('@vendor/sub-pkg', '1.0.0')).rejects.toMatchObject({ kind: 'unpaid_download' });
    await expect(gate.paidDependenciesWithoutTarball('@vendor/sub-pkg', '1.0.0')).resolves.toEqual({ dependencies: { '@vendor/free': '^1.0.0' }, packageType: 'module' });
    await expect(gate.paidDependenciesWithoutTarball('@vendor/free', '1.0.0')).resolves.toBeNull();
  });

  it('sends the interval for the subscription line only: monthly by default, yearly when asked', async () => {
    await link();
    const monthly = world(() => json(201, subscriptionPlan));
    await expect(makeGate(monthly).gate.planInstall(set('sub-pkg'))).rejects.toBeInstanceOf(PaidInstallError);
    expect(postedLines(monthly)).toEqual([{ packageId: '@vendor/sub-pkg', interval: 'month' }]);

    const yearly = world(() => json(201, { ...subscriptionPlan, interval: 'year', recurringMinor: 5000, amountMinor: 5000, totalMinor: 5000 }));
    await expect(makeGate(yearly, { interval: 'year' }).gate.planInstall(set('sub-pkg'))).rejects.toBeInstanceOf(PaidInstallError);
    expect(postedLines(yearly)).toEqual([{ packageId: '@vendor/sub-pkg', interval: 'year' }]);

    const oneTime = world(() => json(201, contract.create.responses.created.body));
    await expect(makeGate(oneTime, { interval: 'year' }).gate.planInstall(set('paid-a'))).rejects.toBeInstanceOf(PaidInstallError);
    expect(postedLines(oneTime)).toEqual([{ packageId: '@vendor/paid-a' }]); // no interval on a one-time line
  });

  it('a monthly order prints the interval, the recurring price, twelve months as the first-year cost, the total due now and one link; exit 3', async () => {
    await link();
    const { gate, info } = makeGate(world(() => json(201, subscriptionPlan)));
    const error = await gate.planInstall(set('sub-pkg')).catch((e) => e);
    expect(error).toBeInstanceOf(PaidInstallError);
    expect(error.exitCode).toBe(PAYMENT_PENDING_EXIT_CODE);
    expect(error.jsonPayload).toMatchObject({ interval: 'month', recurringMinor: 500, totalMinor: 500, checkoutUrl: subscriptionPlan.checkoutUrl });
    const out = info.join('\n');
    expect(out).toContain('@vendor/sub-pkg  subscription_install  5.00 USD per month');
    expect(out).toContain('first-year cost 60.00 USD');
    expect(out).toContain('Total due now: 5.00 USD');
    expect(out).toContain(subscriptionPlan.checkoutUrl);
    expect(out).toContain('No paid package was downloaded.');
  });

  it('a yearly order shows the first-year cost as the yearly price', async () => {
    await link();
    const plan = { ...subscriptionPlan, interval: 'year', recurringMinor: 5000, amountMinor: 5000, totalMinor: 5000 };
    const { gate, info } = makeGate(world(() => json(201, plan)), { interval: 'year' });
    await gate.planInstall(set('sub-pkg')).catch(() => undefined);
    expect(info.join('\n')).toContain('Billed per year at 50.00 USD; first-year cost 50.00 USD');
  });

  it('a subscription mixed with another paid package: the marketplace refuses, the CLI says why and names the command to run first; nothing ordered', async () => {
    await link();
    const fetchImpl = world(() => json(422, errorBody('mixed_payment_types')));
    const error = await makeGate(fetchImpl, { interval: 'year' }).gate.planInstall(set('sub-pkg', 'paid-a')).catch((e) => e);
    expect(error).toBeInstanceOf(PaidInstallError);
    expect(error).toMatchObject({ kind: 'mixed_payment_types', exitCode: 1 });
    expect(error.message).toContain('`thonnas install @vendor/sub-pkg --interval year`');
    expect(error.message).toContain('for the other paid packages');
    expect(error.message).not.toContain('@vendor/paid-a');
    expect(error.message).toContain('Nothing was ordered');
    expect(error.jsonPayload).toMatchObject({ status: 'mixed_payment_types', subscription: '@vendor/sub-pkg' });
  });

  it('an interval the author does not offer: the message lists the offered ones and the flag to use', async () => {
    await link();
    const fetchImpl = world(() => json(422, errorBody('interval_unavailable', { packageId: '@vendor/sub-pkg', offered: ['month'] })));
    const error = await makeGate(fetchImpl, { interval: 'year' }).gate.planInstall(set('sub-pkg')).catch((e) => e);
    expect(error).toMatchObject({ kind: 'interval_unavailable', exitCode: 1 });
    expect(error.message).toContain('Offered: month');
    expect(error.message).toContain('--interval month');
    expect(error.jsonPayload).toEqual({ status: 'interval_unavailable', offered: ['month'] });
  });

  it('a dry run lists the subscription as would-be-ordered with its interval and never calls the plan endpoint', async () => {
    await link();
    const fetchImpl = world(() => json(201, subscriptionPlan));
    const { gate, info } = makeGate(fetchImpl, { dryRun: true, interval: 'year' });
    const error = await gate.planInstall(set('sub-pkg', 'free')).catch((e) => e);
    expect(error).toBeInstanceOf(PaidInstallDryRunStop);
    expect(posts(fetchImpl)).toHaveLength(0);
    expect(info.join('\n')).toContain('@vendor/sub-pkg@1.0.0  subscription_install (per year) (would be ordered)');
    expect(error.lines.find((l: { packageId: string }) => l.packageId.includes('sub-pkg'))).toMatchObject({ kind: 'subscription' });
  });

  it('--interval on an install without a subscription package is called out as ignored', async () => {
    await link();
    const fetchImpl = world(() => json(201, contract.create.responses.created.body));
    const { gate, info } = makeGate(fetchImpl, { interval: 'year' });
    await gate.planInstall(set('paid-a')).catch(() => undefined);
    expect(info.join(String.fromCharCode(10))).toContain('--interval year only applies to subscription packages');
    const { gate: gate2, info: info2 } = makeGate(world(() => json(201, subscriptionPlan)), { interval: 'year' });
    await gate2.planInstall(set('sub-pkg')).catch(() => undefined);
    expect(info2.join(String.fromCharCode(10))).not.toContain('only applies to subscription packages');
  });

  it('an already licensed subscription proceeds without a payment', async () => {
    await link();
    const { gate } = makeGate(world(() => json(200, contract.create.responses.licensed.body)));
    await expect(gate.planInstall(set('sub-pkg'))).resolves.toBeUndefined();
  });
});

describe('the plan client for subscriptions', () => {
  it('reads the interval and recurring price from the plan and the interval from the line; unknown fields are ignored', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(json(201, { ...subscriptionPlan, somethingNew: true }));
    const out = await requestPurchasePlan({ registryUrl: REGISTRY, projectId: PROJECT_ID, token: 'tok', packageIds: ['@vendor/sub-pkg'], fetchImpl: asFetch(fetchImpl) });
    expect(out).toMatchObject({ kind: 'pending', interval: 'month', recurringMinor: 500, totalMinor: 500 });
    expect(out.kind === 'pending' && out.lines[0].interval).toBe('month');
  });

  it('an unknown interval value on the plan is ignored, never trusted', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(json(201, { ...subscriptionPlan, interval: 'week' }));
    const out = await requestPurchasePlan({ registryUrl: REGISTRY, projectId: PROJECT_ID, token: 'tok', packageIds: ['@vendor/sub-pkg'], fetchImpl: asFetch(fetchImpl) });
    expect(out.kind === 'pending' && out.interval).toBeUndefined();
  });

  it('maps the two 422 refusals at the contract status and code', async () => {
    const mixed = contract.create.responses.mixedPaymentTypes;
    const unavailable = contract.create.responses.intervalUnavailable;
    const call = (status: number, code: string, details?: unknown) =>
      requestPurchasePlan({ registryUrl: REGISTRY, projectId: PROJECT_ID, token: 'tok', packageIds: ['@vendor/x'], fetchImpl: asFetch(jest.fn().mockResolvedValue(json(status, errorBody(code, details)))) });
    expect(await call(mixed.status, mixed.code)).toMatchObject({ kind: 'mixed_payment_types' });
    expect(await call(unavailable.status, unavailable.code, { packageId: '@vendor/x', offered: ['month', 'week'] })).toMatchObject({ kind: 'interval_unavailable', packageId: '@vendor/x', offered: ['month'] });
  });
});

describe('the --interval option and the lapsed refusal', () => {
  it('accepts month and year, and nothing is the default; anything else is a usage error with exit 2', () => {
    expect(parseInstallInterval(undefined)).toBeUndefined();
    expect(parseInstallInterval('month')).toBe('month');
    expect(parseInstallInterval('year')).toBe('year');
    for (const bad of ['', 'week', 'Month', 'yearly']) {
      expect(() => parseInstallInterval(bad)).toThrow(/--interval must be month or year/);
      try {
        parseInstallInterval(bad);
      } catch (e) {
        expect((e as { exitCode: number }).exitCode).toBe(2);
      }
    }
  });

  it('subscription_lapsed is a 402 refusal that says the subscription ended, that files may arrive for up to a minute, and how to subscribe again', () => {
    const spec = refusals.refusals.subscription_lapsed;
    const refusal = parseRegistryRefusal(spec.status, { error: { code: 'subscription_lapsed', details: { packageId: '@vendor/sub-pkg', amountMinor: 500, currency: 'USD' } } });
    expect(refusal).toMatchObject({ code: 'subscription_lapsed', status: 402, packageId: '@vendor/sub-pkg' });
    expect(refusalExitCode(refusal!)).toBe(1);
    const text = describeRefusal(refusal!);
    expect(text).toContain('[subscription_lapsed]');
    expect(text).toContain('has ended');
    expect(text).toContain('up to a minute');
    expect(text).toContain('`thonnas install @vendor/sub-pkg`');
    expect(parseRegistryRefusal(401, { error: { code: 'subscription_lapsed' } })).toBeNull(); // wrong status is not this refusal
  });
});

