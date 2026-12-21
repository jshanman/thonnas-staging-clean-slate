/**
 * Integration: `thonnas install` of a paid package when the user has a saved card and an authorization (Phase 2c, US-60).
 * A real local HTTP server plays the marketplace (helpers/fake-marketplace.ts). It answers the plan call with the
 * additive `autoCharge` block, and the plan turns paid after a number of status reads, as the real paid event does.
 * The exit codes are the real ones the command throws; the wait is shortened with the timing knobs.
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
import { FakeMarketplace, GOOD_TOKEN, PROJECT_ID, RECEIPT_URL } from './helpers/fake-marketplace';

jest.mock('../../src/lib/logger', () => ({
  LogLevel: { ERROR: 0, WARN: 1, INFO: 2, VERBOSE: 3, DEBUG: 4 },
  Logger: {
    setLevel: jest.fn(), setCliOptions: jest.fn(), debug: jest.fn(), info: jest.fn(), warn: jest.fn(), verbose: jest.fn(), error: jest.fn(), success: jest.fn() },
}));
jest.mock('../../src/lib/output-formatter');

jest.setTimeout(60000);

describe('thonnas install with an automatic charge (integration)', () => {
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
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-autocharge-'));
    await fs.ensureDir(path.join(root, '.thonnas'));
    await fs.ensureDir(path.join(root, 'components'));
    await fs.writeJson(path.join(root, 'thonnas-package.json'), { name: 'consumer', version: '1.0.0', dependencies: {}, thonnas: {} });
    process.chdir(root);
    jest.spyOn(AuthTokenStore, 'getToken').mockResolvedValue(null);
    jest.spyOn(CommandBase.prototype as any, 'runPreflightChecks').mockResolvedValue(undefined);
    jest.spyOn(CommandBase.prototype as any, 'cleanup').mockResolvedValue(undefined);
    jest.spyOn(InstallCommand.prototype as any, 'runPostInstallAiSync').mockResolvedValue(undefined);
    process.env.THONNAS_REGISTRY_AUTH_TOKEN = GOOD_TOKEN;
    process.env.THONNAS_AUTO_CHARGE_POLL_MS = '10';
    process.env.THONNAS_AUTO_CHARGE_WAIT_MS = '400';
    delete process.env.THONNAS_AUTH_TOKEN;
    delete process.env.CI;
    delete process.env.THONNAS_USE_LOCAL_PACKAGES;
    PackageSourceConfigManager.getInstance().useRemoteRegistry(market.url);
    market.add('paid-pkg', { type: 'one_time_install', blockDeps: null });
    market.add('free-pkg', { type: 'free' });
    await ProjectLinkStore.write({ projectId: PROJECT_ID, projectName: 'Consumer' }, root);
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    process.chdir(cwd);
    process.env = { ...env };
    PackageSourceConfigManager.getInstance().reset();
    await fs.remove(root);
  });

  const install = (name: string, opts: Record<string, unknown> = {}) =>
    new InstallCommand({ projectRoot: root, quiet: false, packageArgs: [`@vendor/${name}@1.0.0`], ...opts } as any).execute();
  const installError = (name: string, opts: Record<string, unknown> = {}) => install(name, opts).then(() => undefined, (e: Error) => e as any);

  it('charged, then paid: prints Charged automatically with the receipt and installs in the same run, no checkout step', async () => {
    market.autoCharge = 'charged';
    market.getsBeforePaid = 2;
    expect(await installError('paid-pkg')).toBeUndefined();
    const out = infoLines();
    expect(out).toContain('Charged automatically: 12.00 USD to your saved card.');
    expect(out).toContain(`Receipt: ${RECEIPT_URL}`);
    expect(out).not.toContain('Complete the payment here');
    expect(market.planPosts()).toHaveLength(2); // the order, then the re-plan that answers licensed
    expect(market.planGets()).toHaveLength(2);
    expect(market.tarballHits('paid-pkg').length).toBeGreaterThan(0);
  });

  it('charged but never paid within the wait: prints the status, exits 3, downloads nothing', async () => {
    market.autoCharge = 'charged_never_paid';
    const error: any = await installError('paid-pkg');
    expect(error.exitCode).toBe(PAYMENT_PENDING_EXIT_CODE);
    expect(error.kind).toBe('payment_pending');
    expect(error.jsonPayload.autoCharge).toMatchObject({ status: 'charged', receiptUrl: RECEIPT_URL });
    expect(infoLines()).toContain('not confirmed yet');
    expect(infoLines()).toContain('re-run `thonnas install`');
    expect(market.tarballHits('paid-pkg')).toHaveLength(0);
    expect(market.planGets().length).toBeGreaterThan(1);
  });

  it.each([
    ['attempting', 'a charge still in flight'],
    ['unknown', 'an unknown result'],
  ] as const)('%s (%s): waits without a pay link, then continues once paid', async (mode, _label) => {
    market.autoCharge = mode;
    market.getsBeforePaid = 2;
    expect(await installError('paid-pkg')).toBeUndefined();
    expect(infoLines()).not.toContain('Complete the payment here');
    expect(infoLines()).toContain('being charged automatically');
    expect(market.tarballHits('paid-pkg').length).toBeGreaterThan(0);
  });

  it('declined: prints the reason and the payment link, exits 3, downloads nothing, charges nothing more', async () => {
    market.autoCharge = 'declined';
    const error: any = await installError('paid-pkg');
    expect(error.exitCode).toBe(PAYMENT_PENDING_EXIT_CODE);
    const out = infoLines();
    expect(out).toContain('Your saved card was declined (generic_decline)');
    expect(out).toContain('Complete the payment here:');
    expect(market.tarballHits('paid-pkg')).toHaveLength(0);
    expect(market.planGets()).toHaveLength(0);
    expect(error.jsonPayload.autoCharge.status).toBe('declined');
  });

  it('authentication required: says so, shows the payment link, exits 3', async () => {
    market.autoCharge = 'authentication_required';
    const error: any = await installError('paid-pkg');
    expect(error.exitCode).toBe(PAYMENT_PENDING_EXIT_CODE);
    expect(infoLines()).toContain('extra authentication');
    expect(infoLines()).toContain('Complete the payment here:');
  });

  it('a failed charge: says nothing was charged, shows the payment link, exits 3', async () => {
    market.autoCharge = 'failed';
    const error: any = await installError('paid-pkg');
    expect(error.exitCode).toBe(PAYMENT_PENDING_EXIT_CODE);
    expect(infoLines()).toContain('The automatic charge did not go through. Nothing was charged.');
    expect(infoLines()).toContain('Complete the payment here:');
  });

  it('not attempted for over budget: explains it and falls back to the payment link; no authorization stays silent', async () => {
    market.autoCharge = 'over_budget';
    const over: any = await installError('paid-pkg');
    expect(over.exitCode).toBe(PAYMENT_PENDING_EXIT_CODE);
    expect(infoLines()).toContain('over what is left of the project budget');
    market.autoCharge = 'no_authorization';
    jest.clearAllMocks();
    const none: any = await installError('paid-pkg');
    expect(none.exitCode).toBe(PAYMENT_PENDING_EXIT_CODE);
    expect(infoLines()).not.toContain('saved card');
    expect(infoLines()).toContain('Complete the payment here:');
  });

  it('--json carries autoCharge on the success result', async () => {
    market.autoCharge = 'charged';
    const logs: string[] = [];
    jest.spyOn(console, 'log').mockImplementation((m: unknown) => void logs.push(String(m)));
    expect(await installError('paid-pkg', { json: true })).toBeUndefined();
    const result = JSON.parse(logs.filter((l) => l.startsWith('{')).pop() as string);
    expect(result).toMatchObject({ ok: true, autoCharge: { status: 'charged', receiptUrl: RECEIPT_URL } });
    expect(result.installed.join(',')).toContain('paid-pkg');
  });

  it('--json error block carries autoCharge when the charge was refused', async () => {
    market.autoCharge = 'declined';
    const errors: string[] = [];
    jest.spyOn(console, 'error').mockImplementation((m: unknown) => void errors.push(String(m)));
    const error: any = await installError('paid-pkg', { json: true });
    expect(error.exitCode).toBe(PAYMENT_PENDING_EXIT_CODE);
    const block = JSON.parse(errors.filter((l) => l.startsWith('{')).pop() as string);
    expect(block).toMatchObject({ ok: false, code: 3, status: 'payment_pending', autoCharge: { status: 'declined' } });
  });

  it('--dry-run never orders or charges', async () => {
    market.autoCharge = 'charged';
    expect(await installError('paid-pkg', { dryRun: true })).toBeUndefined();
    expect(market.planPosts()).toHaveLength(0);
    expect(market.planGets()).toHaveLength(0);
    expect(market.tarballHits('paid-pkg')).toHaveLength(0);
  });

  it('a package that is free is untouched by all of this', async () => {
    market.autoCharge = 'charged';
    expect(await installError('free-pkg')).toBeUndefined();
    expect(market.planPosts()).toHaveLength(0);
  });
});

