/**
 * Installing a paid-on-deploy package (FEAT-003 phase 4b, AC-48.1): it is classified as `deploy`, never ordered or guarded at download,
 * described in one line, listed for the `--json` result, and remembered in the project's install record with the digest the production
 * deploy gate checks.
 *
 * @usecase Project@1.0.0
 * @action purchase
 */

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { InstallationTracker, monetizationDigest } from '../../installation-tracker';
import { PaidInstallGate } from '../paid-install-gate';
import { ProjectLinkStore } from '../project-link-store';

jest.mock('../../logger', () => ({ Logger: { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn(), verbose: jest.fn() } }));

const REGISTRY = 'https://market.example.test';
const json = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const asFetch = (fn: unknown) => fn as unknown as typeof fetch;

describe('PaidInstallGate for a paid-on-deploy package', () => {
  const TYPES: Record<string, string> = { dep: 'one_time_deploy', paid: 'one_time_install', free: 'free', rev: 'revenue_share' };
  const world = () =>
    jest.fn(async (url: string | URL | Request) => {
      const detail = String(url).match(/\/marketplace\/packages\/vendor\/([^/]+)\//);
      return detail && TYPES[detail[1]] ? json(200, { monetization: { type: TYPES[detail[1]] } }) : json(404, {});
    });
  const make = (f: unknown, extra: Record<string, unknown> = {}) => {
    const info: string[] = [];
    const gate = new PaidInstallGate({ registryUrl: REGISTRY, interactive: false, resolveToken: async () => 'tok', fetchImpl: asFetch(f), out: { info: (m) => info.push(m), warn: (m) => info.push(`WARN ${m}`) }, ...extra });
    return { gate, info };
  };
  const set = (...names: string[]) => names.map((name) => ({ name: `@vendor/${name}`, version: '1.0.0' }));

  it('classifies one_time_deploy as deploy: not ordered, not guarded, no plan call, one evaluation line', async () => {
    const f = world();
    const { gate, info } = make(f);
    expect((await gate.classify('@vendor/dep', '1.0.0')).kind).toBe('deploy');
    await gate.planInstall(set('dep'));
    await expect(gate.check('@vendor/dep', '1.0.0')).resolves.toBeUndefined();
    expect(await gate.paidDependenciesWithoutTarball('@vendor/dep', '1.0.0')).toBeNull();
    expect(f.mock.calls.every(([u]) => !String(u).includes('purchase-plans'))).toBe(true);
    expect(info.filter((l) => l.includes('evaluation, paid at the first production deploy'))).toEqual(['@vendor/dep@1.0.0: evaluation, paid at the first production deploy (not charged now).']);
    expect(gate.evaluations).toEqual(['@vendor/dep@1.0.0']);
  });

  // FEAT-003 phase 6 (T-6.12, US-55): a revenue-share package is installed free and not charged, but its install is recorded so the
  // production deploy gate asks for the owner's Thonnas plan; the plan output says it is included with the subscription.
  it('a revenue-share package is classified, not ordered, and recorded for the deploy gate (its plan-output label is in purchase-plan.test.ts)', async () => {
    const f = world();
    const { gate } = make(f);
    expect((await gate.classify('@vendor/rev', '1.0.0')).kind).toBe('revenue_share');
    await gate.planInstall(set('rev'));
    expect(f.mock.calls.every(([u]) => !String(u).includes('purchase-plans'))).toBe(true);
    expect(gate.monetizationOf('@vendor/rev', '1.0.0')).toEqual({ type: 'revenue_share' });
    // a free package leaves no record
    await gate.classify('@vendor/free', '1.0.0');
    expect(gate.monetizationOf('@vendor/free', '1.0.0')).toBeNull();
  });

  it('says it once per package even when the set is planned again, and lists only deploy packages', async () => {
    const { gate, info } = make(world());
    await gate.planInstall(set('dep', 'free'));
    await gate.planInstall(set('dep', 'free'));
    expect(info.filter((l) => l.includes('evaluation'))).toHaveLength(1);
    expect(gate.evaluations).toEqual(['@vendor/dep@1.0.0']);
  });

  it('a deploy package beside a paid-on-install package: the install package is still ordered, the deploy one is only described', async () => {
    const f = jest.fn(async (url: string | URL | Request, init?: RequestInit) => {
      if (String(url).includes('/purchase-plans') && init?.method === 'POST') return json(200, { status: 'not_required' });
      const detail = String(url).match(/\/marketplace\/packages\/vendor\/([^/]+)\//);
      return detail ? json(200, { monetization: { type: TYPES[detail[1]] } }) : json(404, {});
    });
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'thonnas-dep-'));
    try {
      await ProjectLinkStore.write({ projectId: 'e'.repeat(24), projectName: 'P' }, root);
      const { gate } = make(f, { root });
      await gate.planInstall(set('dep', 'paid'));
      const posts = f.mock.calls.filter(([, i]) => i?.method === 'POST');
      expect(posts).toHaveLength(1);
      expect(JSON.parse(String(posts[0][1]?.body)).lines).toEqual([{ packageId: '@vendor/paid' }]);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('a dry run lists the evaluation and makes no plan call', async () => {
    const f = world();
    const { gate, info } = make(f, { dryRun: true });
    await gate.planInstall(set('dep'));
    expect(info.join('\n')).toContain('evaluation');
    expect(f.mock.calls.every(([u]) => !String(u).includes('purchase-plans'))).toBe(true);
  });

  it('hands the declared type to the install record only for a deploy package', async () => {
    const { gate } = make(world());
    for (const name of ['dep', 'paid', 'free']) await gate.classify(`@vendor/${name}`, '1.0.0');
    expect(gate.monetizationOf('@vendor/dep', '1.0.0')).toEqual({ type: 'one_time_deploy' });
    expect(gate.monetizationOf('@vendor/free', '1.0.0')).toBeNull();
    expect(gate.monetizationOf('@vendor/unknown', '1.0.0')).toBeNull();
  });
});

describe('PaidInstallGate for a deploy subscription (phase 5b)', () => {
  const PRICE = { currency: 'USD', monthlyAmountMinorUnits: 500, yearlyAmountMinorUnits: 5000 };
  const TYPES: Record<string, { type: string; subscriptionPrice?: unknown }> = {
    subdep: { type: 'subscription_deploy', subscriptionPrice: PRICE },
    nopriced: { type: 'subscription_deploy' },
    subinst: { type: 'subscription_install' },
  };
  const world = () =>
    jest.fn(async (url: string | URL | Request) => {
      const detail = String(url).match(/\/marketplace\/packages\/vendor\/([^/]+)\//);
      return detail && TYPES[detail[1]] ? json(200, { monetization: TYPES[detail[1]] }) : json(404, {});
    });
  const make = (f: unknown, extra: Record<string, unknown> = {}) => {
    const info: string[] = [];
    const gate = new PaidInstallGate({ registryUrl: REGISTRY, interactive: false, resolveToken: async () => 'tok', fetchImpl: asFetch(f), out: { info: (m) => info.push(m), warn: (m) => info.push(`WARN ${m}`) }, ...extra });
    return { gate, info };
  };
  const set = (...names: string[]) => names.map((name) => ({ name: `@vendor/${name}`, version: '1.0.0' }));

  it('classifies subscription_deploy as deploy: an evaluation, not ordered, not guarded, no plan call, with the price and interval', async () => {
    const f = world();
    const { gate, info } = make(f);
    expect((await gate.classify('@vendor/subdep', '1.0.0')).kind).toBe('deploy');
    await gate.planInstall(set('subdep'));
    await expect(gate.check('@vendor/subdep', '1.0.0')).resolves.toBeUndefined();
    expect(await gate.paidDependenciesWithoutTarball('@vendor/subdep', '1.0.0')).toBeNull();
    expect(f.mock.calls.every(([u]) => !String(u).includes('purchase-plans'))).toBe(true);
    expect(info).toEqual(['@vendor/subdep@1.0.0: evaluation, paid at the first production deploy (subscription, 5.00 USD per month) (not charged now).']);
    expect(gate.evaluations).toEqual(['@vendor/subdep@1.0.0']);
  });

  it('says the yearly price when --interval year is chosen, and only "subscription" when the listing has no price', async () => {
    const yearly = make(world(), { interval: 'year' });
    await yearly.gate.planInstall(set('subdep'));
    expect(yearly.info[0]).toContain('(subscription, 50.00 USD per year)');
    const unpriced = make(world());
    await unpriced.gate.planInstall(set('nopriced'));
    expect(unpriced.info[0]).toContain('evaluation, paid at the first production deploy (subscription) (not charged now)');
  });

  it('a dry run lists the deploy subscription with its price and makes no plan call', async () => {
    const f = world();
    const { gate, info } = make(f, { dryRun: true });
    await gate.planInstall(set('subdep'));
    expect(info.join('\n')).toContain('evaluation, paid at the first production deploy (subscription, 5.00 USD per month)');
    expect(f.mock.calls.every(([u]) => !String(u).includes('purchase-plans'))).toBe(true);
  });

  it('hands the declared type to the install record for subscription_deploy and for subscription_install (which stays ordered)', async () => {
    const { gate } = make(world());
    for (const name of ['subdep', 'subinst']) await gate.classify(`@vendor/${name}`, '1.0.0');
    expect((await gate.classify('@vendor/subinst', '1.0.0')).kind).toBe('subscription');
    expect(gate.monetizationOf('@vendor/subdep', '1.0.0')).toEqual({ type: 'subscription_deploy' });
    expect(gate.monetizationOf('@vendor/subinst', '1.0.0')).toEqual({ type: 'subscription_install' });
  });
});

describe('InstallationTracker monetization records', () => {
  let root: string;
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'thonnas-track-'));
    fs.mkdirSync(path.join(root, '.thonnas'));
  });
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  it('records the declared type with a digest of the marketplace, package, version and type; the digest ignores a trailing slash', async () => {
    const t = new InstallationTracker(root);
    const digest = monetizationDigest(REGISTRY, '@vendor/dep', '1.0.0', 'one_time_deploy');
    expect(digest).toMatch(/^[0-9a-f]{64}$/);
    expect(monetizationDigest(`${REGISTRY}/`, '@vendor/dep', '1.0.0', 'one_time_deploy')).toBe(digest);
    expect(monetizationDigest(REGISTRY, '@vendor/dep', '1.0.1', 'one_time_deploy')).not.toBe(digest);
    await t.recordInstallation({ name: '@vendor/dep', version: '1.0.0', installedAt: 'x', monetization: { type: 'one_time_deploy', registry: REGISTRY, digest } });
    await t.recordInstallation({ name: '@vendor/free', version: '1.0.0', installedAt: 'x' });
    expect(await t.monetizedRecords()).toEqual([{ name: '@vendor/dep', version: '1.0.0', record: { type: 'one_time_deploy', registry: REGISTRY, digest }, intact: true }]);
  });

  it('flags a record whose fields were edited after it was written', async () => {
    const t = new InstallationTracker(root);
    const digest = monetizationDigest(REGISTRY, '@vendor/dep', '1.0.0', 'one_time_deploy');
    await t.recordInstallation({ name: '@vendor/dep', version: '1.0.0', installedAt: 'x', monetization: { type: 'free', registry: REGISTRY, digest } });
    expect((await t.monetizedRecords())[0].intact).toBe(false);
  });

  it('keeps the record when the package is installed again without a declaration (the author made it free): the locked terms still apply; the digest follows the version', async () => {
    const t = new InstallationTracker(root);
    await t.recordInstallation({ name: '@vendor/dep', version: '1.0.0', installedAt: 'x', monetization: { type: 'one_time_deploy', registry: REGISTRY, digest: monetizationDigest(REGISTRY, '@vendor/dep', '1.0.0', 'one_time_deploy') } });
    await t.recordInstallation({ name: '@vendor/dep', version: '1.1.0', installedAt: 'x' });
    await t.recordInstallation({ name: '@vendor/other', version: '1.0.0', installedAt: 'x' });
    const records = await t.monetizedRecords();
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({ name: '@vendor/dep', version: '1.1.0', intact: true, record: { type: 'one_time_deploy', registry: REGISTRY } });
    await t.removeInstallation('@vendor/dep');
    expect(await t.monetizedRecords()).toEqual([]);
  });

  it('removes the record with the package, and reads an old file without the field as no records', async () => {
    const t = new InstallationTracker(root);
    await t.recordInstallation({ name: '@vendor/dep', version: '1.0.0', installedAt: 'x', monetization: { type: 'one_time_deploy', registry: REGISTRY, digest: monetizationDigest(REGISTRY, '@vendor/dep', '1.0.0', 'one_time_deploy') } });
    await t.removeInstallation('@vendor/dep');
    expect(await t.monetizedRecords()).toEqual([]);
    fs.writeFileSync(path.join(root, '.thonnas', 'installed-packages.json'), JSON.stringify({ version: '1', packages: { '@vendor/old': { name: '@vendor/old', version: '1.0.0', installedAt: 'x' } } }));
    expect(await new InstallationTracker(root).monetizedRecords()).toEqual([]);
  });

  it('ignores a malformed monetization block instead of trusting it', async () => {
    fs.writeFileSync(path.join(root, '.thonnas', 'installed-packages.json'), JSON.stringify({ version: '1', packages: { '@vendor/x': { name: '@vendor/x', version: '1.0.0', installedAt: 'x', monetization: { type: 3 } } } }));
    expect(await new InstallationTracker(root).monetizedRecords()).toEqual([]);
  });
});

