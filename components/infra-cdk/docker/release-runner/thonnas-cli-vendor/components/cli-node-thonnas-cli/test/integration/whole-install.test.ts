/**
 * Integration: `thonnas install` of a whole dependency graph with paid packages, against a real
 * local HTTP server that serves both shared contracts (purchase-plan and registry-refusal) plus a
 * registry with real tarballs. No mocks for the network or the filesystem; "was a paid tarball
 * downloaded" is measured on the wire.
 *
 * In-process cases assert the thrown error's exitCode; the last block spawns the BUILT CLI and
 * asserts the REAL process exit code through the shared error handler (exits on a timer).
 *
 * Covers (FEAT-003 Phase 2b-2): two paid packages where one depends on the other, a licensed, a
 * free and a revenue-share package in one order, over budget (interactive and not), a changed set
 * mid-flow, the tarball 402 / 401 / 404 / 503 fallbacks, gate unavailable, a free install
 * unaffected by an outage, a manifest that differs from the metadata after payment, dry run and
 * --json (AC-61.1 to AC-61.5, AC-43.5, AC-40.6).
 *
 * @usecase Project@1.0.0
 * @action purchase
 */

import { spawn } from 'child_process';
import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import inquirer from 'inquirer';
import { InstallCommand } from '../../src/commands/install';
import { CommandBase } from '../../src/lib/command-base';
import { Logger } from '../../src/lib/logger';
import { AuthTokenStore } from '../../src/lib/auth-token-store';
import { PackageSourceConfigManager } from '../../src/lib/package-source-config';
import { PAYMENT_PENDING_EXIT_CODE, ProjectLinkStore } from '../../src/lib/project-link';
import { created, FakeMarketplace, GOOD_TOKEN, OVER, PROJECT_ID } from './helpers/fake-marketplace';
import refusalContract from '../fixtures/contracts/registry-refusal.contract.json';

jest.mock('../../src/lib/logger', () => ({
  LogLevel: { ERROR: 0, WARN: 1, INFO: 2, VERBOSE: 3, DEBUG: 4 },
  Logger: {
    setLevel: jest.fn(), setCliOptions: jest.fn(), debug: jest.fn(), info: jest.fn(), warn: jest.fn(), verbose: jest.fn(), error: jest.fn(), success: jest.fn() },
}));
jest.mock('../../src/lib/output-formatter');
jest.mock('inquirer', () => ({ __esModule: true, default: { prompt: jest.fn() } }));

jest.setTimeout(60000);

describe('thonnas install of a whole graph with paid packages (integration, contract-driven)', () => {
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
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-whole-int-'));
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
  const install = (names: string[], opts: Record<string, unknown> = {}) =>
    new InstallCommand({ projectRoot: root, quiet: false, packageArgs: names.map((n) => `@vendor/${n}@1.0.0`), ...opts } as any).execute();
  const installError = (names: string[], opts: Record<string, unknown> = {}) => install(names, opts).then(() => undefined, (e: Error) => e as any);
  const installedNames = async (): Promise<string[]> => {
    const file = path.join(root, '.thonnas', 'installed-packages.json');
    return (await fs.pathExists(file)) ? Object.keys((await fs.readJson(file)).packages ?? (await fs.readJson(file))) : [];
  };

  // the scenario of the feature: app (paid) -> paid-lib (paid), plus a licensed, a free and a revenue-share dependency
  const seedWholeSet = () => {
    market.add('app', { type: 'one_time_install', priceMinor: 1200, blockDeps: { '@vendor/paid-lib': 'latest', '@vendor/lic': '^1.0.0', '@vendor/free-lib': '^1.0.0', '@vendor/rev-lib': '^1.0.0' }, manifestDeps: { '@vendor/paid-lib': 'latest', '@vendor/lic': '^1.0.0', '@vendor/free-lib': '^1.0.0', '@vendor/rev-lib': '^1.0.0' } });
    market.add('paid-lib', { type: 'one_time_install', priceMinor: 500, blockDeps: null });
    market.add('lic', { type: 'one_time_install', licensed: true });
    market.add('free-lib', { type: 'free' });
    market.add('rev-lib', { type: 'revenue_share' });
  };

  describe('the whole set in one order', () => {
    it('lists every package once, orders the two unlicensed paid packages in ONE call, shows one total and one link, exits 3 and downloads no paid tarball', async () => {
      await link();
      seedWholeSet();
      const error: any = await installError(['app']);

      expect(error.exitCode).toBe(PAYMENT_PENDING_EXIT_CODE);
      expect(market.planPosts()).toHaveLength(1);
      expect(market.planLines(0).sort()).toEqual(['app', 'lic', 'paid-lib']);
      expect(market.planPosts()[0].body.confirmOverBudget).toBe(false);
      expect(market.planPosts()[0].auth).toBe(`Bearer ${GOOD_TOKEN}`);
      // no paid tarball, ever; the free dependencies were resolved from their real manifests
      for (const paidName of ['app', 'paid-lib', 'lic']) expect(market.tarballHits(paidName)).toHaveLength(0);
      expect(market.tarballHits('free-lib').length).toBeGreaterThan(0);
      expect(market.tarballHits('rev-lib').length).toBeGreaterThan(0);

      const out = infoLines();
      expect(out).toContain('Payment required for 2 paid packages:');
      expect(out).toContain('@vendor/app  one_time_install  12.00 USD');
      expect(out).toContain('@vendor/paid-lib  one_time_install  5.00 USD');
      expect(out).toContain('@vendor/lic  licensed, not charged');
      expect(out).toContain('@vendor/free-lib  free, not charged');
      expect(out).toContain('@vendor/rev-lib  included with Thonnas subscription, not charged');
      expect(out).toContain('Total: 17.00 USD');
      expect(out.split(created.checkoutUrl)).toHaveLength(2);
      expect(out).toContain('Pay, then re-run');
    });

    it('after payment the same command installs everything, dependency first, and requests paid tarballs only after the plan', async () => {
      await link();
      seedWholeSet();
      expect(((await installError(['app'])) as any).exitCode).toBe(PAYMENT_PENDING_EXIT_CODE);
      market.paid.add('app');
      market.paid.add('paid-lib');
      market.hits.length = 0;

      const done = await installError(['app']);
      expect(done).toBeUndefined();
      expect(market.planPosts()).toHaveLength(1);
      const order = market.hits.map((h, i) => ({ h, i })).filter(({ h }) => h.url.includes('/-/') && !h.url.includes('free-lib') && !h.url.includes('rev-lib'));
      expect(order.length).toBeGreaterThan(0);
      expect(order[0].i).toBeGreaterThan(market.hits.indexOf(market.planPosts()[0]));
      const installed = await installedNames();
      expect(installed).toEqual(expect.arrayContaining(['@vendor/app', '@vendor/paid-lib', '@vendor/lic', '@vendor/free-lib', '@vendor/rev-lib']));
      expect(installed.indexOf('@vendor/paid-lib')).toBeLessThan(installed.indexOf('@vendor/app'));
    });

    it('a set whose paid packages are all licensed needs no payment', async () => {
      await link();
      seedWholeSet();
      market.paid.add('app');
      market.paid.add('paid-lib');
      expect(await installError(['app'])).toBeUndefined();
      expect(market.planPosts()).toHaveLength(1);
    });

    it('--json carries lines, totalMinor and checkoutUrl in the single error block', async () => {
      await link();
      seedWholeSet();
      const err = jest.spyOn(console, 'error').mockImplementation();
      const error: any = await installError(['app'], { json: true });
      expect(error.exitCode).toBe(PAYMENT_PENDING_EXIT_CODE);
      const payload = JSON.parse(String(err.mock.calls[0][0]));
      expect(payload).toMatchObject({ ok: false, code: PAYMENT_PENDING_EXIT_CODE, status: 'payment_pending', totalMinor: 1700, checkoutUrl: created.checkoutUrl, currency: 'USD' });
      expect(payload.lines.map((l: any) => [l.packageId.replace('@vendor/', ''), l.lineStatus]).sort()).toEqual([
        ['app', 'pay'], ['lic', 'licensed'], ['paid-lib', 'pay'],
      ]);
      expect(Logger.info).not.toHaveBeenCalledWith(expect.stringContaining('Payment required'));
    });
  });

  describe('dry run', () => {
    it('lists the whole set without calling the plan endpoint or downloading a paid tarball', async () => {
      await link();
      seedWholeSet();
      expect(await installError(['app'], { dryRun: true })).toBeUndefined();
      expect(market.planPosts()).toHaveLength(0);
      for (const paidName of ['app', 'paid-lib', 'lic']) expect(market.tarballHits(paidName)).toHaveLength(0);
      const out = infoLines();
      expect(out).toContain('[dry run]');
      expect(out).toContain('@vendor/app@1.0.0  one_time_install (would be ordered)');
      expect(out).toContain('@vendor/paid-lib@1.0.0  one_time_install (would be ordered)');
      expect(out).toContain('@vendor/free-lib@1.0.0  free, not charged');
    });

    it('--json lists the lines and the would-order packages', async () => {
      await link();
      seedWholeSet();
      const log = jest.spyOn(console, 'log').mockImplementation();
      await install(['app'], { dryRun: true, json: true });
      const payload = JSON.parse(String(log.mock.calls[0][0]));
      expect(payload).toMatchObject({ ok: true, dryRun: true, installed: [], count: 0 });
      expect(payload.wouldOrder.sort()).toEqual(['@vendor/app@1.0.0', '@vendor/lic@1.0.0', '@vendor/paid-lib@1.0.0']);
      expect(payload.lines).toHaveLength(5);
      expect(market.planPosts()).toHaveLength(0);
    });
  });

  describe('over budget', () => {
    it('non-interactive refuses the whole set with the figures, even with --yes, and downloads nothing paid', async () => {
      await link();
      seedWholeSet();
      market.overBudget = true;
      const error: any = await installError(['app'], { yes: true });
      expect(error.exitCode).toBe(1);
      expect(error.message).toContain('50.00 USD');
      expect(error.message).toContain('--yes does not approve');
      expect(market.planPosts().map((p) => p.body.confirmOverBudget)).toEqual([false]);
      for (const paidName of ['app', 'paid-lib', 'lic']) expect(market.tarballHits(paidName)).toHaveLength(0);
      expect(inquirer.prompt).not.toHaveBeenCalled();
    });

    describe('interactive', () => {
      const tty = (value: boolean) => {
        Object.defineProperty(process.stdin, 'isTTY', { value, configurable: true });
        Object.defineProperty(process.stdout, 'isTTY', { value, configurable: true });
      };
      afterEach(() => tty(false));

      it('asks ONCE for the whole set, then orders it with confirmOverBudget true', async () => {
        await link();
        seedWholeSet();
        market.overBudget = true;
        tty(true);
        (inquirer.prompt as unknown as jest.Mock).mockResolvedValue({ ok: true });
        const error: any = await installError(['app']);
        expect(inquirer.prompt).toHaveBeenCalledTimes(1);
        expect(JSON.stringify((inquirer.prompt as unknown as jest.Mock).mock.calls[0][0])).toContain('3 paid packages');
        expect(market.planPosts().map((p) => p.body.confirmOverBudget)).toEqual([false, true]);
        expect(error.exitCode).toBe(PAYMENT_PENDING_EXIT_CODE);
        expect(infoLines()).toContain('Total: 17.00 USD');
      });

      it('declining orders nothing', async () => {
        await link();
        seedWholeSet();
        market.overBudget = true;
        tty(true);
        (inquirer.prompt as unknown as jest.Mock).mockResolvedValue({ ok: false });
        const error: any = await installError(['app']);
        expect(error.exitCode).toBe(1);
        expect(error.message).toContain('declined');
        expect(market.planPosts()).toHaveLength(1);
      });
    });
  });

  describe('every run re-resolves: a changed set', () => {
    it('prints that the set changed with the updated list and total before the new link', async () => {
      await link();
      seedWholeSet();
      expect(((await installError(['app'])) as any).exitCode).toBe(PAYMENT_PENDING_EXIT_CODE);
      // the vendor changed the app: it now needs one more paid package
      market.add('extra', { type: 'one_time_install', priceMinor: 300, blockDeps: null });
      const app = market.packages.get('app')!;
      market.add('app', { ...app, blockDeps: { ...app.blockDeps, '@vendor/extra': '^1.0.0' }, manifestDeps: { ...app.manifestDeps, '@vendor/extra': '^1.0.0' } });
      (Logger.info as jest.Mock).mockClear();

      const error: any = await installError(['app']);
      expect(error.exitCode).toBe(PAYMENT_PENDING_EXIT_CODE);
      expect(market.planLines(1).sort()).toEqual(['app', 'extra', 'lic', 'paid-lib']);
      expect(error.jsonPayload.supersededPlanId).toBeTruthy();
      const out = infoLines();
      expect(out).toContain('set of paid packages changed');
      expect(out).toContain('@vendor/extra  one_time_install  3.00 USD');
      expect(out).toContain('Total: 20.00 USD');
      expect(out.indexOf('changed')).toBeLessThan(out.indexOf('Total: 20.00 USD'));
      expect(out.indexOf('Total: 20.00 USD')).toBeLessThan(out.indexOf(created.checkoutUrl));
    });
  });

  describe('the registry tarball refusals (a client that skipped the check, or a race)', () => {
    const seedRace = async (gateMode: any) => {
      await link();
      // the plan says licensed, then the registry gate still refuses the tarball
      market.add('solo', { type: 'one_time_install', licensed: true, blockDeps: null });
      market.refuseLicensed = true;
      market.gateMode = gateMode;
    };

    it('payment_pending: prints the code and the link, exits 3', async () => {
      await seedRace('payment_pending');
      const error: any = await installError(['solo']);
      expect(error.exitCode).toBe(PAYMENT_PENDING_EXIT_CODE);
      expect(error.message).toContain('[payment_pending]');
      expect(error.message).toContain(created.checkoutUrl);
      expect(market.planPosts()).toHaveLength(1);
      expect(market.tarballHits('solo')).toHaveLength(1);
    });

    it.each([
      ['unavailable', 'gate_unavailable', 1],
      ['unauthenticated', 'authentication_required', 1],
      ['project_not_found', 'project_not_found', 1],
      ['payment_confirming', 'payment_confirming', 3],
      ['normal', 'license_required', 1],
    ] as const)('%s: distinct message with the code [%s], exit %i', async (mode, code, exit) => {
      await seedRace(mode);
      const error: any = await installError(['solo']);
      expect(error.exitCode).toBe(exit);
      expect(error.message).toContain("[" + code + "]");
      expect((refusalContract.refusals as any)[code].status).toBeGreaterThan(0);
    });

    it('--json carries the refusal reason and the link', async () => {
      await seedRace('payment_pending');
      const err = jest.spyOn(console, 'error').mockImplementation();
      const error: any = await installError(['solo'], { json: true });
      expect(error.exitCode).toBe(PAYMENT_PENDING_EXIT_CODE);
      expect(JSON.parse(String(err.mock.calls[0][0]))).toMatchObject({ ok: false, code: 3, reason: 'payment_pending', checkoutUrl: created.checkoutUrl });
    });
  });

  describe('plan endpoint failures', () => {
    it.each([
      ['purchases_unavailable', 'Purchases are not available'],
      ['checkout_unavailable', 'temporarily unavailable'],
      ['mixed_currencies', 'different currencies'],
    ] as const)('%s gets a clear message, exit 1, no paid tarball', async (mode, text) => {
      await link();
      seedWholeSet();
      market.planMode = mode;
      const error: any = await installError(['app']);
      expect(error.exitCode).toBe(1);
      expect(error.message).toContain(text);
      expect(market.tarballHits('app')).toHaveLength(0);
    });

    it('a plan API that drops the connection is reported as unreachable', async () => {
      await link();
      seedWholeSet();
      market.planMode = 'plan_down';
      const error: any = await installError(['app']);
      expect(error.kind).toBe('unreachable');
      expect(market.tarballHits('app')).toHaveLength(0);
    });

    it('a project the marketplace cannot look up is told why (the CLI asks by name itself), a missing login how to log in', async () => {
      seedWholeSet();
      const unlinked: any = await installError(['app']);
      expect(unlinked.message).toContain('marketplace project could not be found');
      expect(market.planPosts()).toHaveLength(0);
      await link();
      delete process.env.THONNAS_REGISTRY_AUTH_TOKEN;
      const noLogin: any = await installError(['app']);
      expect(noLogin.message).toContain('thonnas login');
    });
  });

  describe('free installs are unaffected', () => {
    it('an outage of the marketplace API never blocks a free install, and no link or plan is needed', async () => {
      market.add('free-only', { type: 'free' });
      market.apiDown = true;
      expect(await installError(['free-only'])).toBeUndefined();
      expect(market.planPosts()).toHaveLength(0);
      expect(market.tarballHits('free-only').length).toBeGreaterThan(0);
      expect((Logger.warn as jest.Mock).mock.calls.map((c) => String(c[0])).join('\n')).toContain('Could not check whether any package needs payment');
      expect(await installedNames()).toContain('@vendor/free-only');
    });

    it('a free install is not touched by a registry gate that is unavailable', async () => {
      market.add('free-only', { type: 'free' });
      market.gateMode = 'unavailable';
      expect(await installError(['free-only'])).toBeUndefined();
    });
  });

  describe('metadata that cannot be read', () => {
    it('refuses with a clear message instead of a partial order, and orders nothing', async () => {
      await link();
      seedWholeSet();
      market.metadataStatus = 503;
      const error: any = await installError(['app']);
      expect(error.exitCode).toBe(1);
      expect(error.kind).toBe('metadata_unavailable');
      expect(error.message).toContain('dependencies cannot be read before it is paid for');
      expect(market.planPosts()).toHaveLength(0);
      expect(market.tarballHits('app')).toHaveLength(0);
    });
  });

  describe('the manifest differs from the metadata after payment (AC-61.5)', () => {
    it('re-reads the real manifest, resolves again and plans the new paid dependency before any dependent is downloaded', async () => {
      await link();
      // the metadata block says "no dependencies"; the manifest inside the tarball needs paid-lib
      market.add('app', { type: 'one_time_install', licensed: true, blockDeps: null, manifestDeps: { '@vendor/paid-lib': 'latest' } });
      market.add('paid-lib', { type: 'one_time_install', priceMinor: 500, blockDeps: null });

      const error: any = await installError(['app']);
      expect(error.exitCode).toBe(PAYMENT_PENDING_EXIT_CODE);
      // plan 1 covered app alone; plan 2 covers app (licensed) and the newly found paid-lib
      expect(market.planPosts()).toHaveLength(2);
      expect(market.planLines(0)).toEqual(['app']);
      expect(market.planLines(1).sort()).toEqual(['app', 'paid-lib']);
      // app was downloaded once (licensed, paid) for its real manifest; paid-lib never
      expect(market.tarballHits('app')).toHaveLength(1);
      expect(market.tarballHits('paid-lib')).toHaveLength(0);
      expect(infoLines()).toContain('its manifest differs from the marketplace metadata');
      expect(infoLines()).toContain('@vendor/paid-lib  one_time_install  5.00 USD');
      expect(await installedNames()).toEqual([]);
    });

    it('does not resolve again when the manifest matches the metadata (ranges may be spelled the same)', async () => {
      await link();
      market.add('app', { type: 'one_time_install', licensed: true, blockDeps: { '@vendor/free-lib': '^1.0.0' }, manifestDeps: { '@vendor/free-lib': '^1.0.0' } });
      market.add('free-lib', { type: 'free' });
      expect(await installError(['app'])).toBeUndefined();
      expect(market.planPosts()).toHaveLength(1);
      expect(await installedNames()).toEqual(expect.arrayContaining(['@vendor/app', '@vendor/free-lib']));
    });
  });
});

// ---------------------------------------------------------------------------------------------
// Real exit codes: the BUILT CLI in a child process (the shared handler exits on a timer, L-54).
// ---------------------------------------------------------------------------------------------

const DIST_CLI = path.resolve(__dirname, '..', '..', 'dist', 'bin', 'thonnas.js');
const describeBuilt = fs.existsSync(DIST_CLI) ? describe : describe.skip;

// @intent The preflight wants a clean git repository: commit the fixture project
async function initGitRepo(dir: string): Promise<void> {
  const git = (...args: string[]) =>
    new Promise<void>((resolve, reject) => {
      const c = spawn('git', ['-c', 'user.email=t@example.test', '-c', 'user.name=t', ...args], { cwd: dir });
      c.on('error', reject);
      c.on('close', (code) => (code === 0 ? resolve() : reject(new Error('git ' + args.join(' ') + ' failed'))));
    });
  await fs.writeFile(path.join(dir, '.gitignore'), '.thonnas/\n');
  await git('init', '-q');
  await git('add', '-A');
  await git('commit', '-q', '-m', 'init');
}

describeBuilt('thonnas install real exit codes (built CLI)', () => {
  const market = new FakeMarketplace();
  let root: string;

  beforeAll(() => market.start());
  afterAll(() => market.stop());

  beforeEach(async () => {
    market.reset();
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-exit-int-'));
    await fs.ensureDir(path.join(root, '.thonnas'));
    await fs.ensureDir(path.join(root, 'components'));
    await fs.writeJson(path.join(root, 'thonnas-package.json'), { name: 'consumer', version: '1.0.0', dependencies: {}, thonnas: {} });
    await initGitRepo(root);
    await ProjectLinkStore.write({ projectId: PROJECT_ID, projectName: 'Consumer' }, root);
  });
  afterEach(() => fs.remove(root));

  const run = (args: string[], extraEnv: Record<string, string> = {}) =>
    new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve, reject) => {
      const child = spawn(process.execPath, [DIST_CLI, ...args], {
        cwd: root,
        env: {
          ...process.env,
          CLI_NODE_THONNAS_CLI_REGISTRY_URL: market.url,
          THONNAS_REGISTRY_AUTH_TOKEN: GOOD_TOKEN,
          THONNAS_NO_UPDATE_CHECK: '1',
          CI: '1',
          ...extraEnv,
        },
      });
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (d) => (stdout += d));
      child.stderr.on('data', (d) => (stderr += d));
      child.on('error', reject);
      child.on('close', (code) => resolve({ code, stdout, stderr }));
    });

  const seed = () => {
    market.add('app', { type: 'one_time_install', blockDeps: { '@vendor/paid-lib': 'latest' }, manifestDeps: { '@vendor/paid-lib': 'latest' } });
    market.add('paid-lib', { type: 'one_time_install', priceMinor: 500, blockDeps: null });
  };

  it('payment pending exits 3 and prints the list, the total and the single link', async () => {
    seed();
    const r = await run(['install', '@vendor/app@1.0.0', '--json']);
    expect(r.code).toBe(PAYMENT_PENDING_EXIT_CODE);
    const payload = JSON.parse(r.stderr.trim().split('\n').filter((l) => l.startsWith('{')).pop()!);
    expect(payload).toMatchObject({ ok: false, code: 3, totalMinor: 1700, checkoutUrl: created.checkoutUrl });
    expect(market.tarballHits('app')).toHaveLength(0);
  });

  it('a non-interactive over-budget refusal exits 1, even with --yes', async () => {
    seed();
    market.overBudget = true;
    const r = await run(['install', '@vendor/app@1.0.0', '--yes', '--json']);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain('--yes does not approve');
    expect(market.planPosts().map((p) => p.body.confirmOverBudget)).toEqual([false]);
    expect(OVER.budgetMinor).toBe(5000);
  });

  it('a tarball 402 payment_pending exits 3 and a gate_unavailable 503 exits 1', async () => {
    market.add('solo', { type: 'one_time_install', licensed: true, blockDeps: null });
    market.refuseLicensed = true;
    market.gateMode = 'payment_pending';
    const pending = await run(['install', '@vendor/solo@1.0.0', '--json']);
    expect(pending.code).toBe(3);
    expect(pending.stderr).toContain('payment_pending');

    market.gateMode = 'unavailable';
    const unavailable = await run(['install', '@vendor/solo@1.0.0', '--json']);
    expect(unavailable.code).toBe(1);
    expect(unavailable.stderr).toContain('gate_unavailable');
  });

  it('a free install exits 0 even with the marketplace API down', async () => {
    market.add('free-only', { type: 'free' });
    market.apiDown = true;
    const r = await run(['install', '@vendor/free-only@1.0.0', '--json']);
    expect(r.code).toBe(0);
    expect(market.planPosts()).toHaveLength(0);
  });
});

