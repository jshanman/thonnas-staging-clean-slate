/**
 * Integration: `thonnas install` of ONE paid package against a real local HTTP server that serves
 * the shared contracts (see helpers/fake-marketplace.ts). The whole-graph cases live in
 * whole-install.test.ts; this file keeps the single-package behaviour of Phase 2a-3 on top of the
 * whole-set gate: paid detection, licensed, pending, confirming, unlinked, unauthenticated.
 *
 * @usecase Project@1.0.0
 * @action purchase
 */

import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { InstallCommand } from '../../src/commands/install';
import { CommandBase } from '../../src/lib/command-base';
import { Logger } from '../../src/lib/logger';
import { AuthTokenStore } from '../../src/lib/auth-token-store';
import { PackageSourceConfigManager } from '../../src/lib/package-source-config';
import { PAYMENT_PENDING_EXIT_CODE, ProjectLinkStore } from '../../src/lib/project-link';
import { created, FakeMarketplace, GOOD_TOKEN, PROJECT_ID } from './helpers/fake-marketplace';

jest.mock('../../src/lib/logger', () => ({
  LogLevel: { ERROR: 0, WARN: 1, INFO: 2, VERBOSE: 3, DEBUG: 4 },
  Logger: {
    setLevel: jest.fn(), setCliOptions: jest.fn(), debug: jest.fn(), info: jest.fn(), warn: jest.fn(), verbose: jest.fn(), error: jest.fn(), success: jest.fn() },
}));
jest.mock('../../src/lib/output-formatter');

jest.setTimeout(60000);

describe('thonnas install of a paid package (integration, contract-driven)', () => {
  const market = new FakeMarketplace();
  let root: string;
  let cwd: string;
  const env = { ...process.env };

  const infoLines = () => (Logger.info as jest.Mock).mock.calls.map((c) => String(c[0])).join('\n');

  beforeAll(() => market.start());
  afterAll(() => market.stop());

  beforeEach(async () => {
    market.reset();
    jest.clearAllMocks();
    cwd = process.cwd();
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-paid-int-'));
    await fs.ensureDir(path.join(root, '.thonnas'));
    await fs.ensureDir(path.join(root, 'components'));
    await fs.writeJson(path.join(root, 'thonnas-package.json'), { name: 'consumer', version: '1.0.0', dependencies: {}, thonnas: {} });
    process.chdir(root);
    jest.spyOn(AuthTokenStore, 'getToken').mockResolvedValue(null);
    jest.spyOn(CommandBase.prototype as any, 'runPreflightChecks').mockResolvedValue(undefined);
    jest.spyOn(CommandBase.prototype as any, 'cleanup').mockResolvedValue(undefined);
    jest.spyOn(InstallCommand.prototype as any, 'runPostInstallAiSync').mockResolvedValue(undefined);
    process.env.THONNAS_REGISTRY_AUTH_TOKEN = GOOD_TOKEN;
    delete process.env.THONNAS_AUTH_TOKEN;
    delete process.env.CI;
    delete process.env.THONNAS_USE_LOCAL_PACKAGES;
    PackageSourceConfigManager.getInstance().useRemoteRegistry(market.url);
    market.add('paid-pkg', { type: 'one_time_install', blockDeps: null });
    market.add('free-pkg', { type: 'free' });
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    process.chdir(cwd);
    process.env = { ...env };
    PackageSourceConfigManager.getInstance().reset();
    await fs.remove(root);
  });

  const link = () =>
    ProjectLinkStore.write({ projectId: PROJECT_ID, projectName: 'Consumer' }, root);
  const install = (name: string, opts: Record<string, unknown> = {}) =>
    new InstallCommand({ projectRoot: root, quiet: false, packageArgs: [`@vendor/${name}@1.0.0`], ...opts } as any).execute();
  const installError = (name: string, opts: Record<string, unknown> = {}) => install(name, opts).then(() => undefined, (e: Error) => e as any);

  it('asks the version-detail endpoint whether the package is paid before downloading anything', async () => {
    await link();
    await installError('paid-pkg');
    const detail = market.hits.findIndex((h) => h.url === '/api/v1/marketplace/packages/vendor/paid-pkg/1.0.0');
    expect(detail).toBeGreaterThanOrEqual(0);
    expect(market.tarballHits('paid-pkg')).toHaveLength(0);
  });

  it('a free package is untouched: no plan, no link needed, tarball downloaded, installed', async () => {
    expect(await installError('free-pkg')).toBeUndefined();
    expect(market.planPosts()).toHaveLength(0);
    expect(market.tarballHits('free-pkg').length).toBeGreaterThan(0);
  });

  it('a licensed package proceeds: one line in the plan, the token and project on the wire, then the download', async () => {
    await link();
    market.paid.add('paid-pkg');
    expect(await installError('paid-pkg')).toBeUndefined();
    expect(market.planPosts()).toHaveLength(1);
    expect(market.planPosts()[0].auth).toBe(`Bearer ${GOOD_TOKEN}`);
    expect(market.planPosts()[0].body).toEqual({ lines: [{ packageId: '@vendor/paid-pkg' }], confirmOverBudget: false });
    expect(market.tarballHits('paid-pkg')[0].project).toBe(PROJECT_ID);
    expect(market.tarballHits('paid-pkg')[0].auth).toBe(`Bearer ${GOOD_TOKEN}`);
  });

  it('pending order prints the link and "pay, then re-run", exits 3, downloads nothing', async () => {
    await link();
    const error: any = await installError('paid-pkg');
    expect(error.exitCode).toBe(PAYMENT_PENDING_EXIT_CODE);
    expect(market.tarballHits('paid-pkg')).toHaveLength(0);
    const out = infoLines();
    expect(out).toContain('@vendor/paid-pkg  one_time_install  12.00 USD');
    expect(out).toContain('Total: 12.00 USD');
    expect(out).toContain(created.checkoutUrl);
    expect(out).toContain('Pay, then re-run');
  });

  it('--json carries the link and code in the single error block', async () => {
    await link();
    const err = jest.spyOn(console, 'error').mockImplementation();
    const error: any = await installError('paid-pkg', { json: true });
    expect(error.exitCode).toBe(PAYMENT_PENDING_EXIT_CODE);
    const payload = JSON.parse(String(err.mock.calls[0][0]));
    expect(payload).toMatchObject({ ok: false, code: PAYMENT_PENDING_EXIT_CODE, checkoutUrl: created.checkoutUrl, totalMinor: 1200 });
    expect(payload.error).toContain(created.checkoutUrl);
  });

  it('a project that is not cached is looked up by name when signed in; when the lookup fails that is said, and nothing is ordered or downloaded', async () => {
    const error: any = await installError('paid-pkg');
    expect(error.message).toContain('marketplace project could not be found');
    expect(market.planPosts()).toHaveLength(0);
    expect(market.tarballHits()).toHaveLength(0);
  });

  it('a missing login and a rejected token are told to log in', async () => {
    await link();
    delete process.env.THONNAS_REGISTRY_AUTH_TOKEN;
    expect(((await installError('paid-pkg')) as any).message).toContain('thonnas login');
    process.env.THONNAS_REGISTRY_AUTH_TOKEN = 'expired-token';
    expect(((await installError('paid-pkg')) as any).message).toContain('thonnas login');
    expect(market.tarballHits()).toHaveLength(0);
  });

  it('dry run reports what would be ordered without creating a plan or downloading', async () => {
    await link();
    const log = jest.spyOn(console, 'log').mockImplementation();
    await install('paid-pkg', { dryRun: true, json: true });
    expect(market.planPosts()).toHaveLength(0);
    expect(market.tarballHits()).toHaveLength(0);
    expect(JSON.parse(String(log.mock.calls[0][0]))).toMatchObject({ ok: true, dryRun: true, wouldOrder: ['@vendor/paid-pkg@1.0.0'] });
  });
});

