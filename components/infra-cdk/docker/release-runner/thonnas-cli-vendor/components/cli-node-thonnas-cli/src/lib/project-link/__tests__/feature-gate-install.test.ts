/**
 * Install gate with the monetization gates (FEAT-005 T-8.7): a package whose feature is off is refused, with its whole set, before anything is
 * ordered or downloaded (AC-9.4, AC-15.2, AC-15.3); a package the project already has is never refused here (holdings first).
 *
 * @usecase MonetizationFeatureGate@1.0.0
 */

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { BUILT_IN_GATES, FeatureUnavailableError, type MonetizationFeature } from '../../monetization-gates';
import { featureOfMonetizationType, PaidInstallGate } from '../paid-install-gate';
import { fetchMonetization } from '../purchase-plan-client';
import { ProjectLinkStore } from '../project-link-store';

jest.mock('../../logger', () => ({ Logger: { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() } }));

const REGISTRY = 'https://market.example.test';
const PROJECT_ID = 'e'.repeat(24);
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const asFetch = (fn: unknown) => fn as unknown as typeof fetch;

type Detail = { type: string; purchasable?: boolean; unavailableFeature?: string };

describe('install gate with the monetization gates', () => {
  let root: string;
  let calls: string[];
  beforeEach(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'feature-gate-install-'));
    calls = [];
    await ProjectLinkStore.write({ projectId: PROJECT_ID, projectName: 'P' }, root);
  });
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  const world = (details: Record<string, Detail>) =>
    jest.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const u = String(url);
      calls.push(`${init?.method ?? 'GET'} ${u}`);
      if (u.includes('/purchase-plans')) return json(201, { status: 'licensed', lines: [] });
      const detail = u.match(/\/marketplace\/packages\/vendor\/([^/]+)\//);
      if (detail) return details[detail[1]] ? json(200, { monetization: details[detail[1]] }) : json(200, {});
      return json(404, {});
    });
  const gate = (fetchImpl: unknown, on: Partial<Record<MonetizationFeature, boolean>> = {}, held: string[] = [], extra: Record<string, unknown> = {}) =>
    new PaidInstallGate({
      registryUrl: REGISTRY,
      root,
      interactive: false,
      resolveToken: async () => 'tok',
      fetchImpl: asFetch(fetchImpl),
      gates: { isEnabled: (f) => ({ ...BUILT_IN_GATES, ...on })[f] },
      isHeld: async (name) => held.includes(name),
      out: { info: () => undefined, warn: () => undefined },
      ...extra,
    });
  const set = (...names: string[]) => names.map((n) => ({ name: `@vendor/${n}`, version: '1.0.0' }));
  const refusalOf = async (promise: Promise<unknown>) => promise.then(() => undefined, (e: unknown) => e);
  const orderedOrDownloaded = () => calls.filter((c) => c.includes('/purchase-plans') || c.includes('.tgz') || c.includes('/-/'));

  it('maps each monetization type to its feature, and free or unknown to none', () => {
    expect(featureOfMonetizationType('one_time_install')).toBe('pay_on_install');
    expect(featureOfMonetizationType('subscription_install')).toBe('subscribe_on_install');
    expect(featureOfMonetizationType('one_time_deploy')).toBe('pay_on_deploy');
    expect(featureOfMonetizationType('subscription_deploy')).toBe('subscribe_on_deploy');
    expect(featureOfMonetizationType('revenue_share')).toBe('revenue_share');
    for (const none of ['free', null, 'mystery']) expect(featureOfMonetizationType(none)).toBeUndefined();
  });

  it('a free set is never refused', async () => {
    await expect(gate(world({}), { revenue_share: false }).planInstall(set('free-a', 'free-b'))).resolves.toBeUndefined();
  });

  it.each([
    ['one_time_install', 'pay_on_install'],
    ['subscription_install', 'subscribe_on_install'],
    ['one_time_deploy', 'pay_on_deploy'],
    ['subscription_deploy', 'subscribe_on_deploy'],
  ])('%s is refused with its feature while it is off (the stock defaults), before any order', async (type, feature) => {
    const error = await refusalOf(gate(world({ paid: { type } })).planInstall(set('paid')));
    expect(error).toBeInstanceOf(FeatureUnavailableError);
    expect((error as FeatureUnavailableError).feature).toBe(feature);
    expect((error as FeatureUnavailableError).packageId).toBe('@vendor/paid@1.0.0');
    expect(orderedOrDownloaded()).toEqual([]);
  });

  it('revenue share is refused when its gate is off, and passes when it is on', async () => {
    const w = world({ rev: { type: 'revenue_share' } });
    const error = await refusalOf(gate(w, { revenue_share: false }).planInstall(set('rev')));
    expect((error as FeatureUnavailableError).feature).toBe('revenue_share');
    await expect(gate(w, { revenue_share: true }).planInstall(set('rev'))).resolves.toBeUndefined();
  });

  it('a paid type passes once its gate is on', async () => {
    await expect(gate(world({ paid: { type: 'one_time_install' } }), { pay_on_install: true }).planInstall(set('paid'))).resolves.toBeUndefined();
  });

  it('a gated dependency refuses the whole set and the message names it', async () => {
    const error = await refusalOf(gate(world({ dep: { type: 'one_time_install' } })).planInstall(set('free-root', 'dep')));
    expect((error as FeatureUnavailableError).packageId).toBe('@vendor/dep@1.0.0');
    expect((error as Error).message).toContain('@vendor/dep@1.0.0');
    expect(orderedOrDownloaded()).toEqual([]);
  });

  it('two gated packages: the first in the set is named, once', async () => {
    const error = await refusalOf(gate(world({ a: { type: 'one_time_install' }, b: { type: 'subscription_install' } })).planInstall(set('a', 'b')));
    expect((error as FeatureUnavailableError).packageId).toBe('@vendor/a@1.0.0');
  });

  it('a package the project already has is never refused here (holdings first), a one-time install package included', async () => {
    const w = world({ owned: { type: 'one_time_install' } });
    await expect(gate(w, {}, ['@vendor/owned']).planInstall(set('owned'))).resolves.toBeUndefined();
    expect(calls.filter((c) => c.includes('/purchase-plans'))).not.toEqual([]);
  });

  it('the version detail says purchasable:false while the stored decision says on: the detail wins for that package', async () => {
    const w = world({ paid: { type: 'one_time_install', purchasable: false, unavailableFeature: 'pay_on_install' } });
    const error = await refusalOf(gate(w, { pay_on_install: true }).planInstall(set('paid')));
    expect((error as FeatureUnavailableError).feature).toBe('pay_on_install');
  });

  it('an older server without the field means purchasable, and with no gates the server decides alone', async () => {
    const w = world({ paid: { type: 'one_time_install' } });
    await expect(gate(w, { pay_on_install: true }).planInstall(set('paid'))).resolves.toBeUndefined();
    await expect(gate(w, {}, [], { gates: undefined }).planInstall(set('paid'))).resolves.toBeUndefined();
  });

  it('a feature key the CLI does not know in the detail falls back to the type feature', async () => {
    const w = world({ paid: { type: 'one_time_install', purchasable: false, unavailableFeature: 'mystery' } });
    const error = await refusalOf(gate(w).planInstall(set('paid')));
    expect((error as FeatureUnavailableError).feature).toBe('pay_on_install');
  });

  it('a refusal that rests on the stored copy is double-checked once: a gate turned back on lets the set through', async () => {
    const w = world({ paid: { type: 'one_time_install' } });
    let on = false;
    const recheck = jest.fn(async () => {
      on = true;
    });
    await expect(gate(w, {}, [], { gates: { isEnabled: () => on, recheck } }).planInstall(set('paid'))).resolves.toBeUndefined();
    expect(recheck).toHaveBeenCalledTimes(1);
  });

  it('still off after the double check: refused; and a detail that says purchasable:false is not double-checked', async () => {
    const recheck = jest.fn(async () => undefined);
    const stillOff = await refusalOf(gate(world({ paid: { type: 'one_time_install' } }), {}, [], { gates: { isEnabled: () => false, recheck } }).planInstall(set('paid')));
    expect(stillOff).toBeInstanceOf(FeatureUnavailableError);
    expect(recheck).toHaveBeenCalledTimes(1);

    recheck.mockClear();
    const fromDetail = await refusalOf(gate(world({ paid: { type: 'one_time_install', purchasable: false, unavailableFeature: 'pay_on_install' } }), {}, [], { gates: { isEnabled: () => true, recheck } }).planInstall(set('paid')));
    expect(fromDetail).toBeInstanceOf(FeatureUnavailableError);
    expect(recheck).not.toHaveBeenCalled();
  });

  it('a package that is on is never double-checked', async () => {
    const recheck = jest.fn(async () => undefined);
    await gate(world({ paid: { type: 'one_time_install' } }), { pay_on_install: true }, [], { gates: { isEnabled: () => true, recheck } }).planInstall(set('paid'));
    expect(recheck).not.toHaveBeenCalled();
  });

  it('a dry run is refused the same way', async () => {
    const error = await refusalOf(gate(world({ paid: { type: 'one_time_install' } }), {}, [], { dryRun: true }).planInstall(set('paid')));
    expect(error).toBeInstanceOf(FeatureUnavailableError);
  });

  it('the download guard refuses a gated package before its tarball is fetched', async () => {
    const error = await refusalOf(gate(world({ rev: { type: 'revenue_share' } }), { revenue_share: false }).check('@vendor/rev', '1.0.0'));
    expect(error).toBeInstanceOf(FeatureUnavailableError);
  });

  it('reading the dependencies of a gated paid package before its payment is refused too', async () => {
    const error = await refusalOf(gate(world({ paid: { type: 'subscription_install' } })).paidDependenciesWithoutTarball('@vendor/paid', '1.0.0'));
    expect(error).toBeInstanceOf(FeatureUnavailableError);
  });
});

describe('fetchMonetization reads the availability of the marketplace (FEAT-005 L-8 of phase 4)', () => {
  const read = (monetization: unknown) =>
    fetchMonetization({ registryUrl: REGISTRY, packageName: '@vendor/p', version: '1.0.0', fetchImpl: asFetch(jest.fn(async () => json(200, { monetization }))) });

  it('purchasable false and the feature that is off', async () => {
    expect(await read({ type: 'one_time_install', purchasable: false, unavailableFeature: 'pay_on_install' })).toEqual({ type: 'one_time_install', purchasable: false, unavailableFeature: 'pay_on_install' });
  });
  it('purchasable true, absent or mistyped is left out (only an explicit false counts)', async () => {
    expect(await read({ type: 'one_time_install', purchasable: true })).toEqual({ type: 'one_time_install' });
    expect(await read({ type: 'one_time_install' })).toEqual({ type: 'one_time_install' });
    expect(await read({ type: 'one_time_install', purchasable: 'no', unavailableFeature: 'pay_on_install' })).toEqual({ type: 'one_time_install' });
  });
  it('keeps the subscription price next to the availability', async () => {
    const got = await read({ type: 'subscription_deploy', purchasable: false, subscriptionPrice: { currency: 'USD', monthlyAmountMinorUnits: 500 } });
    expect(got).toEqual({ type: 'subscription_deploy', subscriptionPrice: { currency: 'USD', monthlyAmountMinorUnits: 500 }, purchasable: false });
  });
});

