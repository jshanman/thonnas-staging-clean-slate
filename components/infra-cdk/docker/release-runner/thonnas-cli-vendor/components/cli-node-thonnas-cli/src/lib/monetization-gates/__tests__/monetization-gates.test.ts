/**
 * @usecase MonetizationFeatureGate@1.0.0
 * @intent FEAT-005 T-8.5: the decisions client and the gates the CLI holds: stored while fresh, refreshed when stale, defaults with nothing (AC-9.2, AC-9.3, AC-9.5, AC-9.8)
 */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { ParamsStore } from '../../cli-params/params-store';
import { BUILT_IN_GATES, GATES_SECTION, parseStoredDecisions } from '../decisions';
import { fetchDecisions } from '../decisions-client';
import { MonetizationGates, monetizationGatesFor, resetMonetizationGates } from '../monetization-gates';

jest.mock('../../logger', () => ({ Logger: { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() } }));

const REGISTRY = 'https://market.example.test';
const T0 = Date.parse('2026-11-17T10:00:00.000Z');

const payload = (decidedAt: string, over: Record<string, boolean> = {}, refreshAfterSeconds = 300) => ({
  decidedAt,
  refreshAfterSeconds,
  source: 'provider',
  features: Object.fromEntries(Object.entries({ ...BUILT_IN_GATES, ...over }).map(([k, v]) => [k, { enabled: v }])),
});
const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });

let home: string;
beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'gates-'));
  resetMonetizationGates();
});
afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

const make = (fetchImpl: jest.Mock, extra: Record<string, unknown> = {}) =>
  new MonetizationGates({ registryUrl: REGISTRY, resolveToken: async () => 'tok', fetchImpl: fetchImpl as unknown as typeof fetch, home, now: () => T0 + 60_000, ...extra });
const stored = () => ParamsStore.readSection(GATES_SECTION, REGISTRY, parseStoredDecisions, home);
const keep = (decidedAt: string, over: Record<string, boolean> = {}, window = 300) =>
  ParamsStore.writeSection(GATES_SECTION, REGISTRY, { decidedAt, storedAt: decidedAt, refreshAfterSeconds: window, source: 'provider', features: { ...BUILT_IN_GATES, ...over } }, home);
const stateOf = (gates: MonetizationGates) => Object.fromEntries(Object.keys(BUILT_IN_GATES).map((k) => [k, gates.isEnabled(k as keyof typeof BUILT_IN_GATES)]));

describe('fetchDecisions', () => {
  it('asks the decisions route with the bearer token and the platform header, and nothing else', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(ok(payload('2026-11-17T10:00:00.000Z')));
    const result = await fetchDecisions({ registryUrl: `${REGISTRY}/`, token: 'tok', fetchImpl: fetchImpl as unknown as typeof fetch });
    expect(result?.features.revenue_share).toBe(true);
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe(`${REGISTRY}/api/v1/dynamic-params/decisions`);
    expect(init.headers.Authorization).toBe('Bearer tok');
    expect(init.headers['x-thonnas-platform']).toBe('cli');
    expect(Object.keys(init.headers).map((k) => k.toLowerCase()).sort()).toEqual(expect.arrayContaining(['accept', 'authorization', 'x-thonnas-platform']));
    expect(init.method).toBeUndefined();
    expect(init.body).toBeUndefined();
  });

  it('returns null on an error status, a bad body, a network failure and a timeout, and never throws', async () => {
    for (const impl of [
      jest.fn().mockResolvedValue(new Response('no', { status: 500 })),
      jest.fn().mockResolvedValue(new Response('<html>', { status: 200 })),
      jest.fn().mockResolvedValue(ok({ features: 3 })),
      jest.fn().mockRejectedValue(new Error('ECONNREFUSED')),
      jest.fn().mockRejectedValue(Object.assign(new Error('timeout'), { name: 'TimeoutError' })),
    ]) {
      await expect(fetchDecisions({ registryUrl: REGISTRY, token: 'tok', fetchImpl: impl as unknown as typeof fetch })).resolves.toBeNull();
    }
  });
});

describe('MonetizationGates.ensureFresh', () => {
  it('a decision inside its window is used and nothing is asked', async () => {
    await keep('2026-11-17T10:00:00.000Z', { pay_on_install: true });
    const fetchImpl = jest.fn();
    const gates = make(fetchImpl);
    await gates.ensureFresh();
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(gates.isEnabled('pay_on_install')).toBe(true);
  });

  it('a stale decision is asked for once and the answer is stored (AC-9.5)', async () => {
    await keep('2026-11-17T09:00:00.000Z', { pay_on_install: true });
    const fetchImpl = jest.fn().mockResolvedValue(ok(payload('2026-11-17T10:00:30.000Z', { pay_on_install: false, revenue_share: false })));
    const gates = make(fetchImpl);
    await gates.ensureFresh();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(gates.isEnabled('revenue_share')).toBe(false);
    expect(gates.isEnabled('pay_on_install')).toBe(false);
    expect((await stored())?.features.revenue_share).toBe(false);
  });

  it('nothing stored is asked for and stored', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(ok(payload('2026-11-17T10:00:30.000Z', { subscribe_on_install: true })));
    const gates = make(fetchImpl);
    await gates.ensureFresh();
    expect(gates.isEnabled('subscribe_on_install')).toBe(true);
    expect((await stored())?.decidedAt).toBe('2026-11-17T10:00:30.000Z');
  });

  it('a failed ask keeps the last stored values (AC-9.3)', async () => {
    await keep('2026-11-17T09:00:00.000Z', { pay_on_deploy: true, revenue_share: false });
    const gates = make(jest.fn().mockRejectedValue(new Error('offline')));
    await gates.ensureFresh();
    expect(gates.isEnabled('pay_on_deploy')).toBe(true);
    expect(gates.isEnabled('revenue_share')).toBe(false);
    expect((await stored())?.decidedAt).toBe('2026-11-17T09:00:00.000Z');
  });

  it('no stored values and a failed ask give the built-in defaults', async () => {
    const gates = make(jest.fn().mockResolvedValue(new Response('x', { status: 503 })));
    await gates.ensureFresh();
    expect(stateOf(gates)).toEqual(BUILT_IN_GATES);
    expect(await stored()).toBeNull();
  });

  it('signed out: the defaults, nothing asked, nothing read, nothing stored (AC-9.6)', async () => {
    await keep('2026-11-17T10:00:00.000Z', { pay_on_install: true });
    const fetchImpl = jest.fn();
    const gates = make(fetchImpl, { resolveToken: async () => null });
    await gates.ensureFresh();
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(stateOf(gates)).toEqual(BUILT_IN_GATES);
  });

  it('signed out with no file leaves no file', async () => {
    await make(jest.fn(), { resolveToken: async () => null }).ensureFresh();
    expect(fs.existsSync(ParamsStore.getFilePath(home))).toBe(false);
  });

  it('params made for another registry are not used', async () => {
    await ParamsStore.writeSection(GATES_SECTION, 'https://elsewhere.example.test', { decidedAt: '2026-11-17T10:00:00.000Z', refreshAfterSeconds: 300, source: 'provider', features: { ...BUILT_IN_GATES, pay_on_install: true } }, home);
    const fetchImpl = jest.fn().mockResolvedValue(ok(payload('2026-11-17T10:00:30.000Z')));
    const gates = make(fetchImpl);
    await gates.ensureFresh();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(gates.isEnabled('pay_on_install')).toBe(false);
  });

  it('asks once however many times it is called', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(ok(payload('2026-11-17T10:00:30.000Z')));
    const gates = make(fetchImpl);
    await Promise.all([gates.ensureFresh(), gates.ensureFresh()]);
    await gates.ensureFresh();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('two commands of one process share one ask', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(ok(payload('2026-11-17T10:00:30.000Z')));
    const options = { registryUrl: REGISTRY, resolveToken: async () => 'tok', fetchImpl: fetchImpl as unknown as typeof fetch, home, now: () => T0 + 60_000 };
    await monetizationGatesFor(options).ensureFresh();
    await monetizationGatesFor(options).ensureFresh();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('never throws: a login token that cannot be read means signed out, and the defaults apply', async () => {
    const gates = make(jest.fn(), { resolveToken: async () => { throw new Error('EACCES'); } });
    await expect(gates.ensureFresh()).resolves.toBeUndefined();
    await expect(gates.ensureFresh()).resolves.toBeUndefined();
    await expect(gates.recheck()).resolves.toBeUndefined();
    await expect(gates.refreshOnce()).resolves.toBeUndefined();
    expect(stateOf(gates)).toEqual(BUILT_IN_GATES);
  });

  it('never throws: a marketplace call that blows up keeps the stored values', async () => {
    await keep('2026-11-17T09:00:00.000Z', { pay_on_install: true });
    const gates = make(jest.fn(() => { throw new Error('sync failure'); }));
    await expect(gates.ensureFresh()).resolves.toBeUndefined();
    expect(gates.isEnabled('pay_on_install')).toBe(true);
  });

  it('one instance per registry however the URL is spelled', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(ok(payload('2026-11-17T10:00:30.000Z')));
    const options = { resolveToken: async () => 'tok', fetchImpl: fetchImpl as unknown as typeof fetch, home, now: () => T0 + 60_000 };
    const first = monetizationGatesFor({ ...options, registryUrl: `${REGISTRY}/` });
    const second = monetizationGatesFor({ ...options, registryUrl: REGISTRY.toUpperCase() });
    expect(second).toBe(first);
    await first.ensureFresh();
    await second.ensureFresh();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('the stored file holds only the five booleans, the times, the window and the source (AC-9.6)', async () => {
    await make(jest.fn().mockResolvedValue(ok({ ...payload('2026-11-17T10:00:30.000Z'), userId: 'u1', plan_sku: 'starter' }))).ensureFresh();
    const text = fs.readFileSync(ParamsStore.getFilePath(home), 'utf8');
    expect(text).not.toMatch(/userId|plan_sku|tok|u1/);
    expect(Object.keys(JSON.parse(text).sections[GATES_SECTION]).sort()).toEqual(['decidedAt', 'features', 'refreshAfterSeconds', 'source', 'storedAt']);
  });
});

describe('MonetizationGates.recheck (a refusal on the stored copy is double-checked once)', () => {
  it('a copy read from the file is checked with the marketplace, once, and its answer is used and kept', async () => {
    await keep('2026-11-17T10:00:00.000Z', { pay_on_install: false });
    const fetchImpl = jest.fn().mockResolvedValue(ok(payload('2026-11-17T10:00:50.000Z', { pay_on_install: true })));
    const gates = make(fetchImpl);
    await gates.ensureFresh();
    expect(gates.isEnabled('pay_on_install')).toBe(false);
    await gates.recheck();
    await gates.recheck();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(gates.isEnabled('pay_on_install')).toBe(true);
    expect((await stored())?.features.pay_on_install).toBe(true);
  });

  it('a copy read from the marketplace in this run is already current: nothing is asked', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(ok(payload('2026-11-17T10:00:50.000Z')));
    const gates = make(fetchImpl);
    await gates.ensureFresh();
    await gates.recheck();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('a failed check keeps the stored values and does not throw; signed out asks nothing', async () => {
    await keep('2026-11-17T10:00:00.000Z', { pay_on_install: false });
    const gates = make(jest.fn().mockRejectedValue(new Error('offline')));
    await gates.ensureFresh();
    await expect(gates.recheck()).resolves.toBeUndefined();
    expect(gates.isEnabled('pay_on_install')).toBe(false);
    const fetchImpl = jest.fn();
    await make(fetchImpl, { resolveToken: async () => null }).recheck();
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe('MonetizationGates.refreshOnce (AC-9.10)', () => {
  it('reads the decisions once more, keeps them, and never a second time', async () => {
    await keep('2026-11-17T10:00:00.000Z', { pay_on_install: true });
    const fetchImpl = jest.fn().mockResolvedValue(ok(payload('2026-11-17T10:00:50.000Z', { pay_on_install: false })));
    const gates = make(fetchImpl);
    await gates.ensureFresh();
    expect(gates.isEnabled('pay_on_install')).toBe(true);
    await gates.refreshOnce();
    await gates.refreshOnce();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(gates.isEnabled('pay_on_install')).toBe(false);
    expect((await stored())?.features.pay_on_install).toBe(false);
  });

  it('a failed read keeps the values and does not throw', async () => {
    await keep('2026-11-17T10:00:00.000Z', { pay_on_install: true });
    const gates = make(jest.fn().mockRejectedValue(new Error('offline')));
    await gates.ensureFresh();
    await expect(gates.refreshOnce()).resolves.toBeUndefined();
    expect(gates.isEnabled('pay_on_install')).toBe(true);
  });

  it('signed out asks nothing', async () => {
    const fetchImpl = jest.fn();
    await make(fetchImpl, { resolveToken: async () => null }).refreshOnce();
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

