/**
 * Unit tests for the purchase-plan client (many lines), paid detection, the version-metadata
 * dependency read and the whole-set paid-install gate. The client cases are driven from the
 * shared contract fixture (AC-40.1, AC-40.5, AC-40.6, AC-35.4, AC-61.1, AC-61.4, AC-61.5).
 *
 * @usecase Project@1.0.0
 * @action purchase
 */

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import contract from '../../../../test/fixtures/contracts/purchase-plan.contract.json';
import { PAYMENT_PENDING_EXIT_CODE, PaidInstallDryRunStop, PaidInstallError, PaidInstallGate } from '../paid-install-gate';
import { fetchMonetizationType, fetchVersionDependencies, requestPurchasePlan, splitScopedName } from '../purchase-plan-client';
import { ProjectLinkError } from '../project-link-client';
import { ProjectLinkStore } from '../project-link-store';

jest.mock('../../logger', () => ({ Logger: { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() } }));

const REGISTRY = 'https://market.example.test';
const PROJECT_ID = 'e'.repeat(24);
const created = contract.create.responses.created.body;
const DETAILS = { budgetMinor: 5000, currency: 'USD', committedMinor: 4500, remainingMinor: 500, requestedMinor: 1200 };

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}
const errorBody = (code: string, details?: unknown) => ({ error: { code, message: `${code} message`, details } });
const asFetch = (fn: unknown) => fn as unknown as typeof fetch;
const request = (fetchImpl: typeof fetch, extra: Record<string, unknown> = {}) =>
  requestPurchasePlan({ registryUrl: `${REGISTRY}/`, projectId: PROJECT_ID, token: 'tok', packageIds: ['@vendor/paid-pkg'], fetchImpl, ...extra });

const planBody = (over: Record<string, unknown> = {}) => ({
  ...created,
  amountMinor: 1700,
  totalMinor: 1700,
  lines: [
    { packageId: '@vendor/paid-a', monetizationType: 'one_time_install', amountMinor: 1200, currency: 'USD', lineStatus: 'pay' },
    { packageId: '@vendor/paid-b', monetizationType: 'one_time_install', amountMinor: 500, currency: 'USD', lineStatus: 'pay' },
    { packageId: '@vendor/lic', monetizationType: 'one_time_install', amountMinor: 0, currency: null, lineStatus: 'licensed' },
    { packageId: '@vendor/free', monetizationType: 'free', amountMinor: 0, currency: null, lineStatus: 'free' },
  ],
  ...over,
});

describe('requestPurchasePlan against the contract fixture', () => {
  it('posts the contract request shape with one line per package and the bearer token', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(json(201, created));
    await request(asFetch(fetchImpl));
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe(`${REGISTRY}${contract.create.path.replace(':projectId', PROJECT_ID)}`);
    expect(init.method).toBe(contract.create.method);
    expect(init.headers.Authorization).toBe('Bearer tok');
    expect(JSON.parse(init.body)).toEqual(contract.create.request);

    await request(asFetch(fetchImpl), { packageIds: ['@vendor/a', '@vendor/b', '@vendor/c'] });
    expect(JSON.parse(fetchImpl.mock.calls[1][1].body).lines).toEqual([
      { packageId: '@vendor/a' },
      { packageId: '@vendor/b' },
      { packageId: '@vendor/c' },
    ]);
  });

  it('sends confirmOverBudget true only when asked', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(json(201, created));
    await request(asFetch(fetchImpl), { confirmOverBudget: true });
    expect(JSON.parse(fetchImpl.mock.calls[0][1].body).confirmOverBudget).toBe(true);
  });

  it('maps the contract 201 body to a pending order with lines, total and the payment link', async () => {
    const out = await request(asFetch(async () => json(201, created)));
    expect(out).toEqual({
      kind: 'pending',
      planId: created.planId,
      status: 'open',
      checkoutUrl: created.checkoutUrl,
      amountMinor: created.totalMinor,
      totalMinor: created.totalMinor,
      currency: created.currency,
      lines: created.lines,
      autoCharge: created.autoCharge,
    });
  });

  it('carries every line status, the total and supersededPlanId', async () => {
    const out = await request(asFetch(async () => json(201, planBody({ supersededPlanId: '6b2e00000000000000000000' }))));
    expect(out).toMatchObject({ kind: 'pending', totalMinor: 1700, supersededPlanId: '6b2e00000000000000000000' });
    expect((out as { lines: Array<{ lineStatus: string }> }).lines.map((l) => l.lineStatus)).toEqual(['pay', 'pay', 'licensed', 'free']);
  });

  it('maps 200 confirming (checkoutUrl null) to pending without a link', async () => {
    const out = await request(asFetch(async () => json(200, { ...created, status: 'confirming', checkoutUrl: null })));
    expect(out).toMatchObject({ kind: 'pending', status: 'confirming', checkoutUrl: null });
  });

  it('maps licensed (with packageIds) and not_required', async () => {
    expect(await request(asFetch(async () => json(200, contract.create.responses.licensed.body)))).toEqual({
      kind: 'licensed',
      packageIds: contract.create.responses.licensed.body.packageIds,
    });
    expect(await request(asFetch(async () => json(200, contract.create.responses.notRequired.body)))).toEqual({ kind: 'not_required' });
  });

  it('maps 409 over_budget using the figures at error.details', async () => {
    expect([...contract.create.responses.overBudget.fields].sort()).toEqual(Object.keys(DETAILS).sort());
    const out = await request(asFetch(async () => json(409, errorBody('over_budget', DETAILS))));
    expect(out).toEqual({ kind: 'over_budget', ...DETAILS });
  });

  it('maps the contract error statuses', async () => {
    const r = contract.create.responses;
    const cases: Array<[number, string, string]> = [
      [r.unavailable.status, r.unavailable.code, 'purchases_unavailable'],
      [r.packageNotFound.status, r.packageNotFound.code, 'package_not_found'],
      [r.checkoutUnavailable.status, r.checkoutUnavailable.code, 'checkout_unavailable'],
      [r.paymentConfirming.status, r.paymentConfirming.code, 'payment_confirming'],
    ];
    for (const [status, code, kind] of cases) {
      const out = await request(asFetch(async () => json(status, errorBody(code))));
      expect(out.kind).toBe(kind);
    }
    for (const r2 of [r.mixedCurrencies, r.monetizationNotSupported]) {
      const out = await request(asFetch(async () => json(r2.status, errorBody(r2.code))));
      expect(out).toMatchObject({ kind: 'unsupported', code: r2.code });
    }
  });

  it('maps 401 to not_authenticated and a non-contract 404 to project_not_found', async () => {
    expect(contract.auth.missing).toBe(401);
    expect((await request(asFetch(async () => json(401, { message: 'Unauthorized' })))).kind).toBe('not_authenticated');
    expect(contract.auth.notOwner).toBe(404);
    expect((await request(asFetch(async () => json(404, {})))).kind).toBe('project_not_found');
  });

  it('reports unreachable on a network failure and failed on an unexpected status or body', async () => {
    const down = asFetch(async () => {
      throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } });
    });
    expect(await request(down)).toEqual({ kind: 'unreachable', reason: 'ECONNREFUSED' });
    expect((await request(asFetch(async () => json(500, {})))).kind).toBe('failed');
    expect((await request(asFetch(async () => json(400, errorBody('validation_failed'))))).kind).toBe('failed');
    expect((await request(asFetch(async () => json(201, { planId: 'x' })))).kind).toBe('failed');
    // a 201 without lines[] is not a payable order
    const { lines: _lines, ...noLines } = created;
    expect((await request(asFetch(async () => json(201, noLines)))).kind).toBe('failed');
    expect((await request(asFetch(async () => json(409, errorBody('over_budget', { budgetMinor: 1 }))))).kind).toBe('failed');
  });
});

describe('fetchMonetizationType', () => {
  const lookup = (fetchImpl: typeof fetch) => fetchMonetizationType({ registryUrl: REGISTRY, packageName: '@vendor/paid-pkg', version: '1.0.0', fetchImpl });

  it('uses the package-detail path the web page uses and reads monetization.type', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(json(200, { scope: 'vendor', monetization: { type: 'one_time_install' } }));
    expect(await lookup(asFetch(fetchImpl))).toBe('one_time_install');
    expect(fetchImpl.mock.calls[0][0]).toBe(`${REGISTRY}/api/v1/marketplace/packages/vendor/paid-pkg/1.0.0`);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('falls back to the search endpoint (older detail without monetization) and finds a paid hit', async () => {
    const fetchImpl = jest
      .fn()
      .mockResolvedValueOnce(json(200, { scope: 'vendor', name: 'paid-pkg' }))
      .mockResolvedValueOnce(json(200, { items: [{ scope: 'other', name: 'paid-pkg', monetization: { type: 'one_time_install' } }, { scope: 'vendor', name: 'paid-pkg', monetization: { type: 'one_time_install' } }] }));
    expect(await lookup(asFetch(fetchImpl))).toBe('one_time_install');
    const searchUrl = String(fetchImpl.mock.calls[1][0]);
    expect(searchUrl).toContain('/api/v1/marketplace/search?');
    expect(searchUrl).toContain('monetizationModels=one_time_install');
  });

  it('treats a package missing from the paid listings as free', async () => {
    const fetchImpl = jest.fn().mockResolvedValueOnce(json(404, {})).mockResolvedValueOnce(json(200, { items: [] }));
    expect(await lookup(asFetch(fetchImpl))).toBe('free');
  });

  it('returns null (unknown) on an outage or error status, and for unscoped names', async () => {
    expect(await lookup(asFetch(async () => { throw new TypeError('fetch failed'); }))).toBeNull();
    expect(await lookup(asFetch(async () => json(500, {})))).toBeNull();
    expect(await fetchMonetizationType({ registryUrl: REGISTRY, packageName: 'plain', version: '1.0.0' })).toBeNull();
    expect(splitScopedName('@a/b')).toEqual({ scope: 'a', name: 'b' });
  });
});

describe('fetchVersionDependencies', () => {
  const read = (fetchImpl: typeof fetch) => fetchVersionDependencies({ registryUrl: `${REGISTRY}/`, packageName: '@vendor/paid-a', version: '1.0.0', token: 'tok', fetchImpl });

  it('reads thonnas.dependencies from the version metadata route and sends the token', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(json(200, { name: '@vendor/paid-a', version: '1.0.0', thonnas: { dependencies: { '@vendor/paid-b': 'latest' } } }));
    expect(await read(asFetch(fetchImpl))).toEqual({ kind: 'ok', dependencies: { '@vendor/paid-b': 'latest' }, packageType: undefined });
    expect(fetchImpl.mock.calls[0][0]).toBe(`${REGISTRY}/registry/vendor/paid-a/1.0.0`);
    expect(fetchImpl.mock.calls[0][1].headers.Authorization).toBe('Bearer tok');
  });

  it('treats a valid version document without the block as no dependencies (the registry omits an empty map)', async () => {
    expect(await read(asFetch(async () => json(200, { version: '1.0.0', thonnas: {} })))).toMatchObject({ kind: 'ok', dependencies: {} });
  });

  it('reports a malformed block, a failed status and an outage instead of guessing', async () => {
    expect((await read(asFetch(async () => json(200, { version: '1.0.0', thonnas: { dependencies: ['x'] } })))).kind).toBe('missing_block');
    expect((await read(asFetch(async () => json(200, { thonnas: {} })))).kind).toBe('missing_block');
    expect(await read(asFetch(async () => json(503, {})))).toEqual({ kind: 'failed', status: 503 });
    expect((await read(asFetch(async () => { throw new TypeError('fetch failed'); }))).kind).toBe('unreachable');
  });
});

describe('PaidInstallGate (whole set)', () => {
  let root: string;
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'thonnas-gate-'));
    fs.mkdirSync(path.join(root, '.thonnas'));
    fs.mkdirSync(path.join(root, 'components'));
  });
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  const TYPES: Record<string, string> = {
    'paid-a': 'one_time_install',
    'paid-b': 'one_time_install',
    lic: 'one_time_install',
    free: 'free',
    rev: 'revenue_share',
    sub: 'subscription',
  };
  const link = () =>
    ProjectLinkStore.write({ projectId: PROJECT_ID, projectName: 'P' }, root);
  const world = (planResponse: (body: any) => Response) =>
    jest.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const u = String(url);
      if (u.includes('/purchase-plans') && init?.method === 'POST') return planResponse(JSON.parse(String(init.body)));
      const detail = u.match(/\/marketplace\/packages\/vendor\/([^/]+)\//);
      if (detail) return TYPES[detail[1]] ? json(200, { monetization: { type: TYPES[detail[1]] } }) : json(200, {});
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

  it('classifies every package from the version-detail monetization', async () => {
    const { gate } = makeGate(world(() => json(200, {})));
    const kinds: Record<string, string> = {};
    for (const n of ['paid-a', 'free', 'rev', 'sub']) kinds[n] = (await gate.classify(`@vendor/${n}`, '1.0.0')).kind;
    expect(kinds).toEqual({ 'paid-a': 'paid', free: 'free', rev: 'revenue_share', sub: 'unsupported' });
  });

  it('a set without paid packages makes no plan call and needs no link', async () => {
    const fetchImpl = world(() => json(200, {}));
    const { gate, info } = makeGate(fetchImpl);
    await expect(gate.planInstall(set('free', 'rev', 'sub'))).resolves.toBeUndefined();
    expect(posts(fetchImpl)).toHaveLength(0);
    expect(info.join('\n')).toContain('pricing model subscription');
  });

  it('orders every paid package in ONE call, never the free, revenue-share or unsupported ones', async () => {
    await link();
    const fetchImpl = world(() => json(200, contract.create.responses.licensed.body));
    const { gate } = makeGate(fetchImpl);
    await gate.planInstall(set('free', 'paid-b', 'paid-a', 'rev', 'sub'));
    expect(posts(fetchImpl)).toHaveLength(1);
    expect(JSON.parse(String(posts(fetchImpl)[0][1]?.body)).lines).toEqual([{ packageId: '@vendor/paid-b' }, { packageId: '@vendor/paid-a' }]);
  });

  it('links an unlinked project by name before ordering (the id is stored); a refused link stops the install; a token is required', async () => {
    const refuse = async () => {
      throw new ProjectLinkError('server_error', 'The marketplace returned an error (HTTP 500).', 500);
    };
    const refused = makeGate(world(() => json(201, created)), { linkRequest: refuse });
    await expect(refused.gate.planInstall(set('paid-a'))).rejects.toMatchObject({ kind: 'not_linked' });
    expect(ProjectLinkStore.readSync(root)).toBeNull();

    const accept = jest.fn(async ({ name }: { name: string }) => ({ project: { id: PROJECT_ID, name, status: 'active', createdAt: '', lastActiveAt: '' }, created: true }));
    await expect(makeGate(world(() => json(201, created)), { linkRequest: accept }).gate.planInstall(set('paid-a'))).rejects.toMatchObject({ exitCode: 3 });
    expect(accept).toHaveBeenCalledTimes(1);
    expect(ProjectLinkStore.readSync(root)?.projectId).toBe(PROJECT_ID);

    const noToken = makeGate(world(() => json(201, created)), { resolveToken: async () => null });
    await expect(noToken.gate.planInstall(set('paid-a'))).rejects.toMatchObject({ kind: 'not_authenticated' });
  });

  it('pending prints each paid line with type and price, the not-charged packages, one total and one link, and exits 3', async () => {
    await link();
    const { gate, info } = makeGate(world(() => json(201, planBody())));
    const error = await gate.planInstall(set('paid-a', 'paid-b', 'lic', 'free', 'rev')).catch((e) => e);
    expect(error).toBeInstanceOf(PaidInstallError);
    expect(error.exitCode).toBe(PAYMENT_PENDING_EXIT_CODE);
    expect(error.jsonPayload).toMatchObject({ totalMinor: 1700, checkoutUrl: created.checkoutUrl, currency: 'USD' });
    expect(error.jsonPayload.lines).toHaveLength(4);
    const out = info.join('\n');
    expect(out).toContain('Payment required for 2 paid packages:');
    expect(out).toContain('@vendor/paid-a  one_time_install  12.00 USD');
    expect(out).toContain('@vendor/paid-b  one_time_install  5.00 USD');
    expect(out).toContain('@vendor/lic  licensed, not charged');
    expect(out).toContain('@vendor/free  free, not charged');
    expect(out).toContain('@vendor/rev  included with Thonnas subscription, not charged');
    expect(out).toContain('Total: 17.00 USD');
    expect(info.filter((m) => m.includes(created.checkoutUrl))).toHaveLength(1);
    expect(out).toContain('Pay, then re-run');
  });

  it('formats prices with the currency exponent', async () => {
    await link();
    const body = planBody({
      currency: 'JPY',
      totalMinor: 1500,
      lines: [{ packageId: '@vendor/paid-a', monetizationType: 'one_time_install', amountMinor: 1500, currency: 'JPY', lineStatus: 'pay' }],
    });
    const { gate, info } = makeGate(world(() => json(201, body)));
    await gate.planInstall(set('paid-a')).catch(() => undefined);
    expect(info.join('\n')).toContain('1500 JPY');
  });

  it('a changed set (supersededPlanId) says so and shows the updated list before the new link', async () => {
    await link();
    const { gate, info } = makeGate(world(() => json(201, planBody({ supersededPlanId: 'old-plan' }))));
    await gate.planInstall(set('paid-a', 'paid-b')).catch(() => undefined);
    const out = info.join('\n');
    expect(out).toContain('set of paid packages changed');
    expect(out.indexOf('changed')).toBeLessThan(out.indexOf('Total: 17.00 USD'));
    expect(out.indexOf('Total: 17.00 USD')).toBeLessThan(out.indexOf(created.checkoutUrl));
  });

  it('a confirming payment says so (no link) with the same exit code', async () => {
    await link();
    const { gate, info } = makeGate(world(() => json(200, planBody({ status: 'confirming', checkoutUrl: null }))));
    const error = await gate.planInstall(set('paid-a')).catch((e) => e);
    expect(error.exitCode).toBe(PAYMENT_PENDING_EXIT_CODE);
    expect(info.join('\n')).toContain('being confirmed');
    const overlapping = makeGate(world(() => json(409, errorBody('payment_confirming'))));
    expect((await overlapping.gate.planInstall(set('paid-a')).catch((e) => e)).exitCode).toBe(PAYMENT_PENDING_EXIT_CODE);
  });

  it('licensed and not_required proceed, clear the set, and a cleared set is not planned again', async () => {
    await link();
    const fetchImpl = world(() => json(200, contract.create.responses.licensed.body));
    const { gate } = makeGate(fetchImpl);
    await gate.planInstall(set('paid-a'));
    await gate.planInstall(set('paid-a'));
    expect(posts(fetchImpl)).toHaveLength(1);
    await expect(gate.check('@vendor/paid-a', '1.0.0')).resolves.toBeUndefined();
  });

  it('refuses over-budget spend non-interactively, even with --yes, and names the figures', async () => {
    await link();
    const fetchImpl = world(() => json(409, errorBody('over_budget', DETAILS)));
    const { gate } = makeGate(fetchImpl, { yes: true });
    const error = await gate.planInstall(set('paid-a', 'paid-b')).catch((e) => e);
    expect(error.kind).toBe('over_budget');
    expect(error.message).toContain('50.00 USD');
    expect(error.message).toContain('2 paid packages');
    expect(error.message).toContain('--yes does not approve');
    expect(posts(fetchImpl)).toHaveLength(1);
    expect(JSON.parse(String(posts(fetchImpl)[0][1]?.body)).confirmOverBudget).toBe(false);
  });

  it('asks once for the whole set when interactive and retries with confirmOverBudget true; a decline orders nothing', async () => {
    await link();
    const fetchImpl = world((body) => (body.confirmOverBudget ? json(200, contract.create.responses.licensed.body) : json(409, errorBody('over_budget', DETAILS))));
    const confirm = jest.fn().mockResolvedValue(true);
    const { gate } = makeGate(fetchImpl, { interactive: true, confirmOverBudget: confirm });
    await expect(gate.planInstall(set('paid-a', 'paid-b'))).resolves.toBeUndefined();
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(confirm).toHaveBeenCalledWith(expect.objectContaining(DETAILS), ['@vendor/paid-a', '@vendor/paid-b']);
    expect(posts(fetchImpl)).toHaveLength(2);

    const declined = makeGate(world(() => json(409, errorBody('over_budget', DETAILS))), { interactive: true, confirmOverBudget: async () => false });
    await expect(declined.gate.planInstall(set('paid-a'))).rejects.toMatchObject({ kind: 'over_budget' });
  });

  it('gives clear messages for purchases unavailable, mixed currencies, checkout outage and an unreachable plan API', async () => {
    await link();
    const r = contract.create.responses;
    const unavailable = makeGate(world(() => json(r.unavailable.status, errorBody(r.unavailable.code))));
    await expect(unavailable.gate.planInstall(set('paid-a'))).rejects.toMatchObject({ kind: 'purchases_unavailable' });

    const mixed = makeGate(world(() => json(r.mixedCurrencies.status, errorBody(r.mixedCurrencies.code))));
    await expect(mixed.gate.planInstall(set('paid-a'))).rejects.toThrow(/different currencies/);

    const checkout = makeGate(world(() => json(r.checkoutUnavailable.status, errorBody(r.checkoutUnavailable.code))));
    await expect(checkout.gate.planInstall(set('paid-a'))).rejects.toThrow(/temporarily unavailable/);

    const offline = makeGate(world(() => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } }); }));
    await expect(offline.gate.planInstall(set('paid-a'))).rejects.toMatchObject({ kind: 'unreachable' });
  });

  it('refuses more than 20 paid packages before calling the plan endpoint', async () => {
    await link();
    const many = Array.from({ length: 21 }, (_v, i) => `paid-a${i}`);
    for (const n of many) TYPES[n] = 'one_time_install';
    const fetchImpl = world(() => json(201, created));
    const { gate } = makeGate(fetchImpl);
    await expect(gate.planInstall(set(...many))).rejects.toMatchObject({ kind: 'unsupported' });
    expect(posts(fetchImpl)).toHaveLength(0);
    for (const n of many) delete TYPES[n];
  });

  it('dry run lists the whole set, never calls the plan endpoint, and stops', async () => {
    const fetchImpl = world(() => json(201, created));
    const { gate, info } = makeGate(fetchImpl, { dryRun: true });
    const stop = await gate.planInstall(set('paid-a', 'free', 'rev')).catch((e) => e);
    expect(stop).toBeInstanceOf(PaidInstallDryRunStop);
    expect(stop.packageIds).toEqual(['@vendor/paid-a@1.0.0']);
    expect(stop.lines).toHaveLength(3);
    expect(info.join('\n')).toContain('[dry run]');
    expect(info.join('\n')).toContain('@vendor/free@1.0.0  free, not charged');
    expect(posts(fetchImpl)).toHaveLength(0);
  });

  it('the download guard refuses a paid package that was not cleared and lets everything else through', async () => {
    const { gate } = makeGate(world(() => json(200, {})));
    await expect(gate.check('@vendor/paid-a', '1.0.0')).rejects.toMatchObject({ kind: 'unpaid_download' });
    await expect(gate.check('@vendor/free', '1.0.0')).resolves.toBeUndefined();
    await expect(gate.check('@vendor/rev', '1.0.0')).resolves.toBeUndefined();
  });

  it('reads a paid package dependencies from metadata only, and refuses to guess when they are unreadable', async () => {
    const meta = jest.fn(async (url: string | URL | Request) => {
      const u = String(url);
      if (u.includes('/registry/vendor/paid-a/')) return json(200, { version: '1.0.0', thonnas: { dependencies: { '@vendor/paid-b': 'latest' } } });
      if (u.includes('/registry/vendor/paid-b/')) return json(503, {});
      const m = u.match(/packages\/vendor\/([^/]+)\//);
      return json(200, { monetization: { type: m ? TYPES[m[1]] : 'free' } });
    });
    const { gate } = makeGate(meta);
    expect(await gate.paidDependenciesWithoutTarball('@vendor/paid-a', '1.0.0')).toEqual({ dependencies: { '@vendor/paid-b': 'latest' }, packageType: undefined });
    expect(await gate.paidDependenciesWithoutTarball('@vendor/free', '1.0.0')).toBeNull();
    await expect(gate.paidDependenciesWithoutTarball('@vendor/paid-b', '1.0.0')).rejects.toMatchObject({ kind: 'metadata_unavailable' });
    expect(meta.mock.calls.some(([u]) => String(u).includes('/-/'))).toBe(false);
  });

  it('an unreachable marketplace never blocks (unknown package type), warning once', async () => {
    const { gate, info } = makeGate(async () => { throw new TypeError('fetch failed'); });
    await gate.planInstall(set('free'));
    await gate.check('@vendor/a', '1.0.0');
    await gate.check('@vendor/b', '1.0.0');
    expect(info.filter((m) => m.startsWith('WARN'))).toHaveLength(1);
  });
});

