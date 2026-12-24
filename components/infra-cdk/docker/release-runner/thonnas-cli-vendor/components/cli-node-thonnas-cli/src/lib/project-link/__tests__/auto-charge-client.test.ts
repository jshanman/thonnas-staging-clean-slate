/**
 * Unit tests for the automatic-charge additions of the purchase-plan client (US-60): the additive `autoCharge`
 * block read from the shared contract fixture (unknown fields and statuses ignored), the plan status read, and
 * the gate's waiting rules (injected sleep, no real time).
 *
 * @usecase Project@1.0.0
 * @action purchase
 */

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import contract from '../../../../test/fixtures/contracts/purchase-plan.contract.json';
import { PAYMENT_PENDING_EXIT_CODE, PaidInstallError, PaidInstallGate } from '../paid-install-gate';
import { fetchPurchasePlanStatus, requestPurchasePlan, toAutoCharge } from '../purchase-plan-client';
import { ProjectLinkStore } from '../project-link-store';

jest.mock('../../logger', () => ({ Logger: { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() } }));

const REGISTRY = 'https://market.example.test';
const PROJECT_ID = 'e'.repeat(24);
const created = contract.create.responses.created.body;
const json = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const asFetch = (fn: unknown) => fn as unknown as typeof fetch;

describe('toAutoCharge', () => {
  it('reads every known status and keeps the useful fields', () => {
    expect(toAutoCharge({ status: 'charged', receiptUrl: 'https://r.example/x', extra: 1 })).toEqual({ status: 'charged', receiptUrl: 'https://r.example/x' });
    expect(toAutoCharge({ status: 'declined', declineCode: 'generic_decline' })).toEqual({ status: 'declined', declineCode: 'generic_decline' });
    expect(toAutoCharge({ status: 'failed', reason: 'unknown_result' })).toEqual({ status: 'failed', reason: 'unknown_result' });
    expect(toAutoCharge({ status: 'attempting' })).toEqual({ status: 'attempting' });
  });

  it('ignores an unknown status, a missing block and junk', () => {
    expect(toAutoCharge({ status: 'something_new' })).toBeUndefined();
    expect(toAutoCharge(undefined)).toBeUndefined();
    expect(toAutoCharge('charged')).toBeUndefined();
  });

  it('the contract fixture example is understood by the client', async () => {
    const body = created as Record<string, unknown>;
    expect(body.autoCharge).toBeDefined();
    const outcome = await requestPurchasePlan({
      registryUrl: REGISTRY,
      projectId: PROJECT_ID,
      token: 't',
      packageIds: ['@vendor/paid-pkg'],
      fetchImpl: asFetch(jest.fn().mockResolvedValue(json(201, body))),
    });
    expect(outcome).toMatchObject({ kind: 'pending', autoCharge: { status: 'not_attempted', reason: 'no_authorization' } });
  });

  it('a charged plan (confirming, no link, receipt) is a pending outcome carrying the receipt', async () => {
    const outcome = await requestPurchasePlan({
      registryUrl: REGISTRY,
      projectId: PROJECT_ID,
      token: 't',
      packageIds: ['@vendor/paid-pkg'],
      fetchImpl: asFetch(jest.fn().mockResolvedValue(json(201, { ...created, status: 'confirming', checkoutUrl: null, autoCharge: { status: 'charged', receiptUrl: 'https://r.example/x' } }))),
    });
    expect(outcome).toMatchObject({ kind: 'pending', status: 'confirming', checkoutUrl: null, autoCharge: { status: 'charged', receiptUrl: 'https://r.example/x' } });
  });
});

describe('fetchPurchasePlanStatus', () => {
  const read = (fetchImpl: unknown) => fetchPurchasePlanStatus({ registryUrl: `${REGISTRY}/`, projectId: PROJECT_ID, planId: 'p1', token: 'tok', fetchImpl: asFetch(fetchImpl) });

  it('GETs the plan with the bearer token and reads status and autoCharge', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(json(200, { ...created, status: 'paid', autoCharge: { status: 'charged' } }));
    expect(await read(fetchImpl)).toEqual({ kind: 'ok', status: 'paid', autoCharge: { status: 'charged' } });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe(`${REGISTRY}/api/v1/projects/${PROJECT_ID}/purchase-plans/p1`);
    expect(init.headers.Authorization).toBe('Bearer tok');
    expect(init.method).toBeUndefined();
  });

  it('maps a lost connection, an error status and an unknown status', async () => {
    expect(await read(jest.fn().mockRejectedValue(new Error('boom')))).toMatchObject({ kind: 'unreachable' });
    expect(await read(jest.fn().mockResolvedValue(json(500, {})))).toEqual({ kind: 'failed', status: 500 });
    expect(await read(jest.fn().mockResolvedValue(json(200, { status: 'weird' })))).toEqual({ kind: 'failed', status: 200 });
  });
});

describe('PaidInstallGate waiting on an automatic charge', () => {
  let root: string;
  const info: string[] = [];

  beforeEach(async () => {
    info.length = 0;
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'thonnas-ac-unit-'));
    await ProjectLinkStore.write({ projectId: PROJECT_ID, projectName: 'P' }, root);
  });
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  const detail = () => json(200, { scope: 'vendor', monetization: { type: 'one_time_install' } });
  const waiting = (autoCharge: Record<string, unknown>) =>
    json(201, { ...created, status: 'confirming', checkoutUrl: null, autoCharge });

  // Routes: detail GET, plan POST (first the charged plan, then the licensed answer), status GET (from the list)
  function gate(statusReads: Response[], opts: Record<string, unknown> = {}) {
    const reads = [...statusReads];
    let posts = 0;
    const sleeps: number[] = [];
    const fetchImpl = jest.fn(async (url: string, init?: RequestInit) => {
      if (url.includes('/marketplace/packages/')) return detail();
      if (init?.method === 'POST') {
        posts += 1;
        return posts === 1 ? waiting({ status: 'charged', receiptUrl: 'https://r.example/x' }) : json(200, { status: 'licensed', packageId: '@vendor/paid-pkg', packageIds: ['@vendor/paid-pkg'] });
      }
      return reads.shift() ?? json(200, { ...created, status: 'confirming', autoCharge: { status: 'charged' } });
    });
    const g = new PaidInstallGate({
      registryUrl: REGISTRY,
      root,
      interactive: false,
      resolveToken: async () => 'tok',
      fetchImpl: asFetch(fetchImpl),
      out: { info: (m) => info.push(m), warn: () => undefined },
      sleep: async (ms) => void sleeps.push(ms),
      autoChargePollMs: 1000,
      autoChargeWaitMs: 20_000,
      ...opts,
    });
    return { g, sleeps, fetchImpl, posts: () => posts };
  }

  it('waits with a doubling delay capped at five times the first, then plans again and proceeds', async () => {
    const confirming = () => json(200, { ...created, status: 'confirming', autoCharge: { status: 'charged' } });
    const { g, sleeps, posts } = gate([confirming(), confirming(), confirming(), confirming(), confirming(), json(200, { ...created, status: 'paid' })], { autoChargeWaitMs: 60_000 });
    await g.planInstall([{ name: '@vendor/paid-pkg', version: '1.0.0' }]);
    expect(sleeps).toEqual([1000, 2000, 4000, 5000, 5000, 5000]);
    expect(posts()).toBe(2);
    expect(info.join('\n')).toContain('Charged automatically: 12.00 USD to your saved card. Receipt: https://r.example/x');
    expect(g.autoCharge).toMatchObject({ status: 'charged' });
  });

  it('keeps retrying when a status read is lost', async () => {
    const { g } = gate([json(503, {}), json(200, { ...created, status: 'paid' })]);
    await expect(g.planInstall([{ name: '@vendor/paid-pkg', version: '1.0.0' }])).resolves.toBeUndefined();
  });

  it('gives up when the time is spent: exit 3 with the autoCharge block and no further download', async () => {
    const { g, sleeps } = gate([], { autoChargeWaitMs: 3000, autoChargePollMs: 1000 });
    const error = (await g.planInstall([{ name: '@vendor/paid-pkg', version: '1.0.0' }]).then(() => null, (e) => e)) as PaidInstallError;
    expect(error.exitCode).toBe(PAYMENT_PENDING_EXIT_CODE);
    expect(error.jsonPayload?.autoCharge).toMatchObject({ status: 'charged' });
    expect(sleeps.reduce((a, b) => a + b, 0)).toBe(3000);
  });

  it('a charge that turns out refused stops waiting and shows the reason with the payment link', async () => {
    const refused = json(200, { ...created, status: 'open', autoCharge: { status: 'declined', declineCode: 'generic_decline' } });
    const reads = [refused];
    let posts = 0;
    const fetchImpl = jest.fn(async (url: string, init?: RequestInit) => {
      if (url.includes('/marketplace/packages/')) return detail();
      if (init?.method === 'POST') {
        posts += 1;
        return posts === 1 ? waiting({ status: 'attempting' }) : json(200, { ...created, status: 'open', autoCharge: { status: 'declined', declineCode: 'generic_decline' } });
      }
      return reads.shift() ?? refused;
    });
    const g = new PaidInstallGate({
      registryUrl: REGISTRY, root, interactive: false, resolveToken: async () => 'tok', fetchImpl: asFetch(fetchImpl),
      out: { info: (m) => info.push(m), warn: () => undefined }, sleep: async () => undefined,
    });
    const error = (await g.planInstall([{ name: '@vendor/paid-pkg', version: '1.0.0' }]).then(() => null, (e) => e)) as PaidInstallError;
    expect(error.exitCode).toBe(PAYMENT_PENDING_EXIT_CODE);
    expect(info.join('\n')).toContain('Your saved card was declined (generic_decline)');
    expect(info.join('\n')).toContain('Complete the payment here:');
  });
});

describe('a plan that already reads paid after its automatic charge', () => {
  it('is the waiting state, not an unexpected response', async () => {
    const outcome = await requestPurchasePlan({
      registryUrl: REGISTRY,
      projectId: PROJECT_ID,
      token: 't',
      packageIds: ['@vendor/paid-pkg'],
      fetchImpl: asFetch(jest.fn().mockResolvedValue(json(201, { ...created, status: 'paid', checkoutUrl: null, autoCharge: { status: 'charged', receiptUrl: 'https://r.example/x' } }))),
    });
    expect(outcome).toMatchObject({ kind: 'pending', status: 'confirming', checkoutUrl: null, autoCharge: { status: 'charged' } });
  });

  it('a paid plan without a charged autoCharge block is still unexpected', async () => {
    const outcome = await requestPurchasePlan({
      registryUrl: REGISTRY,
      projectId: PROJECT_ID,
      token: 't',
      packageIds: ['@vendor/paid-pkg'],
      fetchImpl: asFetch(jest.fn().mockResolvedValue(json(201, { ...created, status: 'paid', checkoutUrl: null }))),
    });
    expect(outcome.kind).toBe('failed');
  });
});

