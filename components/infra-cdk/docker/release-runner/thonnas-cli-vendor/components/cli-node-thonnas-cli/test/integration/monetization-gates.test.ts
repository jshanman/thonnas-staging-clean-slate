/**
 * Integration: the monetization gates in the CLI (FEAT-005 phase 8, US-9 and US-15) against a real local HTTP server that serves the decisions route,
 * the package detail with `purchasable`, the plan route, the registry and the deploy authorization, and refuses a gated-off feature with
 * `403 feature_unavailable` like the marketplace. In-process cases drive the real `InstallCommand`; one block spawns the BUILT CLI for the real
 * exit codes of `release` and `infra apply`.
 *
 * @usecase MonetizationFeatureGate@1.0.0
 */

import { spawn } from 'child_process';
import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { InstallCommand } from '../../src/commands/install';
import { CommandBase } from '../../src/lib/command-base';
import { Logger } from '../../src/lib/logger';
import { AuthTokenStore } from '../../src/lib/auth-token-store';
import { PackageSourceConfigManager } from '../../src/lib/package-source-config';
import { InstallationTracker, monetizationDigest } from '../../src/lib/installation-tracker';
import { ProjectLinkStore } from '../../src/lib/project-link';
import { ParamsStore } from '../../src/lib/cli-params/params-store';
import { BUILT_IN_GATES, FeatureUnavailableError, GATES_SECTION, parseStoredDecisions, resetMonetizationGates } from '../../src/lib/monetization-gates';
import { FakeMarketplace, GOOD_TOKEN, PROJECT_ID } from './helpers/fake-marketplace';

jest.mock('inquirer', () => ({ __esModule: true, default: { prompt: jest.fn() } }));
jest.mock('../../src/lib/logger', () => ({
  LogLevel: { ERROR: 0, WARN: 1, INFO: 2, VERBOSE: 3, DEBUG: 4 },
  Logger: { setLevel: jest.fn(), setCliOptions: jest.fn(), debug: jest.fn(), info: jest.fn(), warn: jest.fn(), verbose: jest.fn(), error: jest.fn(), success: jest.fn() },
}));

jest.setTimeout(60000);

const stored = (registry: string) => ParamsStore.readSection(GATES_SECTION, registry, parseStoredDecisions);

describe('monetization gates in `thonnas install` (in-process, fake marketplace)', () => {
  const market = new FakeMarketplace();
  let root: string;
  let cwd: string;
  const env = { ...process.env };

  beforeAll(() => market.start());
  afterAll(() => market.stop());

  beforeEach(async () => {
    market.reset();
    jest.clearAllMocks();
    resetMonetizationGates();
    await ParamsStore.clear();
    cwd = process.cwd();
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-gates-int-'));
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
    await ProjectLinkStore.write({ projectId: PROJECT_ID, projectName: 'Consumer' }, root);
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    process.chdir(cwd);
    process.env = { ...env };
    PackageSourceConfigManager.getInstance().reset();
    resetMonetizationGates();
    await fs.remove(root);
  });

  const install = (names: string[], opts: Record<string, unknown> = {}) => {
    // a new command is a new run of the CLI: nothing is shared between two runs but the files
    resetMonetizationGates();
    return new InstallCommand({ projectRoot: root, quiet: false, packageArgs: names.map((n) => `@vendor/${n}@1.0.0`), ...opts } as any).execute();
  };
  const installError = (names: string[], opts: Record<string, unknown> = {}) => install(names, opts).then(() => undefined, (e: Error) => e as any);
  const installed = async (): Promise<string[]> => {
    const file = path.join(root, '.thonnas', 'installed-packages.json');
    return (await fs.pathExists(file)) ? Object.keys((await fs.readJson(file)).packages ?? (await fs.readJson(file))) : [];
  };
  const noPaidTraffic = () => {
    expect(market.planPosts()).toHaveLength(0);
    expect(market.hits.filter((h) => h.url.includes('/-/') && !/free/.test(h.url))).toHaveLength(0);
  };
  // rewrite the stored decision as if it had been made `ageSeconds` ago
  const age = async (ageSeconds: number) => {
    const section = (await stored(market.url))!;
    const at = new Date(Date.now() - ageSeconds * 1000).toISOString();
    await ParamsStore.writeSection(GATES_SECTION, market.url, { ...section, decidedAt: at, storedAt: at });
  };

  it('a free install reads the decisions once, stores them, and the next run inside the window asks nothing (AC-9.1, AC-9.3)', async () => {
    market.add('free-a', { type: 'free' });
    await install(['free-a']);
    expect(market.decisionsGets()).toHaveLength(1);
    expect(market.decisionsGets()[0].auth).toBe(`Bearer ${GOOD_TOKEN}`);
    expect((await stored(market.url))?.features).toEqual({ revenue_share: true, pay_on_install: true, subscribe_on_install: true, pay_on_deploy: true, subscribe_on_deploy: true });

    await installError(['free-a']);
    expect(market.decisionsGets()).toHaveLength(1);
  });

  it('a gated-off paid package is refused by the CLI with one plain message before any order or download (AC-9.4, AC-15.2)', async () => {
    market.gates.pay_on_install = false;
    market.add('paid', { type: 'one_time_install' });
    const error: any = await installError(['paid']);

    expect(error).toBeInstanceOf(FeatureUnavailableError);
    expect(error.exitCode).toBe(1);
    expect(error.feature).toBe('pay_on_install');
    expect(error.message).toContain('@vendor/paid@1.0.0');
    noPaidTraffic();
    expect(await installed()).toEqual([]);
  });

  it('a set with a gated dependency is refused whole and the message names the dependency (AC-15.3)', async () => {
    market.gates.pay_on_install = false;
    market.add('app', { type: 'free', blockDeps: { '@vendor/paid-dep': '^1.0.0' }, manifestDeps: { '@vendor/paid-dep': '^1.0.0' } });
    market.add('paid-dep', { type: 'one_time_install' });
    const error: any = await installError(['app']);

    expect(error).toBeInstanceOf(FeatureUnavailableError);
    expect(error.message).toContain('@vendor/paid-dep@1.0.0');
    expect(market.planPosts()).toHaveLength(0);
    expect(await installed()).toEqual([]);
  });

  it('revenue share follows its own gate: refused when off, installed when on', async () => {
    market.add('rev', { type: 'revenue_share' });
    market.gates.revenue_share = false;
    expect(((await installError(['rev'])) as any)).toBeInstanceOf(FeatureUnavailableError);
    expect(await installed()).toEqual([]);

    market.gates.revenue_share = true;
    await ParamsStore.clear();
    await install(['rev']);
    expect(await installed()).toContain('@vendor/rev');
  });

  it('a gate flipped inside the window: the server refuses, the CLI re-reads its gates once and shows the refusal with the current state (AC-9.10)', async () => {
    market.add('paid', { type: 'one_time_install' });
    await installError(['paid']); // stores "everything on" (and stops at the payment link)
    expect((await stored(market.url))?.features.pay_on_install).toBe(true);
    const askedBefore = market.decisionsGets().length;

    // the operator flips the gate; the detail still comes from a cache that says purchasable, the stored copy is fresh
    market.gates.pay_on_install = false;
    market.decided = { ...BUILT_IN_GATES, pay_on_install: true, subscribe_on_install: true, pay_on_deploy: true, subscribe_on_deploy: true };
    const error: any = await installError(['paid']);

    expect(error).toBeInstanceOf(FeatureUnavailableError);
    expect(error.fromServer).toBe(true);
    expect(error.exitCode).toBe(1);
    expect(market.decisionsGets().length).toBe(askedBefore + 1);
    expect((await stored(market.url))?.features.pay_on_install).toBe(false);
    expect(market.tarballHits('paid')).toHaveLength(0);
  });

  it('a flip reaches a signed-in CLI after the window without signing in again (AC-9.5)', async () => {
    market.add('paid', { type: 'one_time_install' });
    await installError(['paid']);
    expect((await stored(market.url))?.features.pay_on_install).toBe(true);
    const plansBefore = market.planPosts().length;

    market.gates.pay_on_install = false;
    await age(400); // older than its 300 s window
    const error: any = await installError(['paid']);

    expect(error).toBeInstanceOf(FeatureUnavailableError);
    expect(error.fromServer).toBe(false); // decided by the CLI from the refreshed gates, not by a server refusal
    expect((await stored(market.url))?.features.pay_on_install).toBe(false);
    expect(market.planPosts()).toHaveLength(plansBefore); // no new order was asked for
    expect(market.tarballHits('paid')).toHaveLength(0);
  });

  it('a gate turned back on is not refused for the rest of the window: a refusal on the stored copy is checked with the marketplace first', async () => {
    market.add('rev', { type: 'revenue_share' });
    await ParamsStore.writeSection(GATES_SECTION, market.url, { decidedAt: new Date().toISOString(), refreshAfterSeconds: 300, source: 'provider', features: { ...BUILT_IN_GATES, revenue_share: false } });
    await install(['rev']);

    expect(await installed()).toContain('@vendor/rev');
    expect(market.decisionsGets()).toHaveLength(1); // the one double check, no other read
    expect((await stored(market.url))?.features.revenue_share).toBe(true);
  });

  it('a stale decision and a marketplace that cannot answer: the last stored values are used and nothing fails (AC-9.3)', async () => {
    market.add('free-a', { type: 'free' });
    await install(['free-a']);
    await age(4000);
    market.decisionsMode = 'error';
    const before = market.decisionsGets().length;

    await expect(install(['free-a'])).resolves.toBeUndefined();
    expect(market.decisionsGets().length).toBe(before + 1);
    expect((await stored(market.url))?.features.pay_on_install).toBe(true);
  });

  it('nothing stored and no answer: the built-in defaults, paid refused, free and revenue share pass (AC-9.3)', async () => {
    market.decisionsMode = 'error';
    market.add('free-a', { type: 'free' });
    market.add('rev', { type: 'revenue_share' });
    market.add('paid', { type: 'one_time_install' });

    expect(((await installError(['paid'])) as any)).toBeInstanceOf(FeatureUnavailableError);
    await install(['free-a', 'rev']);
    expect(await installed()).toEqual(expect.arrayContaining(['@vendor/free-a', '@vendor/rev']));
    expect(await stored(market.url)).toBeNull();
  });

  it('signed out: no decisions call, nothing stored, and the defaults apply (AC-9.6)', async () => {
    delete process.env.THONNAS_REGISTRY_AUTH_TOKEN;
    market.add('free-a', { type: 'free' });
    await install(['free-a']);
    expect(market.decisionsGets()).toHaveLength(0);
    expect(await fs.pathExists(ParamsStore.getFilePath())).toBe(false);
  });

  it('a stored file edited to say everything is on still cannot complete a gated purchase (AC-9.7)', async () => {
    market.gates.pay_on_install = false;
    market.decided = { ...BUILT_IN_GATES, pay_on_install: true, subscribe_on_install: true, pay_on_deploy: true, subscribe_on_deploy: true };
    await ParamsStore.writeSection(GATES_SECTION, market.url, { decidedAt: new Date().toISOString(), refreshAfterSeconds: 300, source: 'provider', features: { revenue_share: true, pay_on_install: true, subscribe_on_install: true, pay_on_deploy: true, subscribe_on_deploy: true } });
    market.add('paid', { type: 'one_time_install' });

    const error: any = await installError(['paid']);
    expect(error).toBeInstanceOf(FeatureUnavailableError);
    expect(error.fromServer).toBe(true);
    expect(market.tarballHits('paid')).toHaveLength(0);
    expect(await installed()).toEqual([]);
  });

  it('a gated-off tarball (a client that skipped the check, or a race) is the same one refusal, exit 1, nothing installed (AC-15.1)', async () => {
    market.add('rev', { type: 'revenue_share' });
    market.gates.revenue_share = false;
    // the detail still says purchasable (a cache), so only the registry's own refusal can stop the download
    market.decided = { ...BUILT_IN_GATES, pay_on_install: true, subscribe_on_install: true, pay_on_deploy: true, subscribe_on_deploy: true };
    // and the CLI holds a fresh copy that still says on
    await ParamsStore.writeSection(GATES_SECTION, market.url, { decidedAt: new Date().toISOString(), refreshAfterSeconds: 300, source: 'provider', features: { revenue_share: true, pay_on_install: true, subscribe_on_install: true, pay_on_deploy: true, subscribe_on_deploy: true } });
    const error: any = await installError(['rev']);

    expect(error).toBeInstanceOf(FeatureUnavailableError);
    expect(error.fromServer).toBe(true);
    expect(error.feature).toBe('revenue_share');
    expect(error.exitCode).toBe(1);
    expect(error.message).not.toMatch(/\[(license_required|payment_pending|gate_unavailable)\]/);
    expect(await installed()).toEqual([]);
  });

  it('--json writes only the one error block, with the reason, the feature and the package; a refresh prints nothing (AC-9.4)', async () => {
    market.gates.pay_on_install = false;
    market.add('paid', { type: 'one_time_install' });
    const errors = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const logs = jest.spyOn(console, 'log').mockImplementation(() => undefined);
    const error: any = await installError(['paid'], { json: true });

    expect(error).toBeInstanceOf(FeatureUnavailableError);
    expect(logs).not.toHaveBeenCalled();
    const blocks = errors.mock.calls.map((c) => String(c[0]));
    expect(blocks).toHaveLength(1);
    expect(JSON.parse(blocks[0])).toEqual({ ok: false, error: error.message, code: 1, reason: 'feature_unavailable', feature: 'pay_on_install', packageId: '@vendor/paid@1.0.0' });
    expect((Logger.info as jest.Mock).mock.calls.map((c) => String(c[0])).join('\n')).not.toMatch(/decision|gate|refresh/i);
  });
});

const DIST_CLI = path.resolve(__dirname, '..', '..', 'dist', 'bin', 'thonnas.js');
const describeBuilt = fs.existsSync(DIST_CLI) ? describe : describe.skip;

describeBuilt('monetization gates on the deploy paths (built CLI, fake marketplace)', () => {
  const market = new FakeMarketplace();
  let root: string;

  beforeAll(() => market.start());
  afterAll(() => market.stop());

  beforeEach(async () => {
    market.reset();
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-gates-deploy-'));
    await fs.ensureDir(path.join(root, '.thonnas'));
    await fs.ensureDir(path.join(root, 'components'));
    await fs.writeJson(path.join(root, 'thonnas-package.json'), { name: 'consumer', version: '1.0.0', dependencies: {}, thonnas: {} });
    await fs.writeFile(path.join(root, '.gitignore'), '.thonnas/\n');
    const git = (...args: string[]) =>
      new Promise<void>((resolve, reject) => {
        const c = spawn('git', ['-c', 'user.email=t@example.test', '-c', 'user.name=t', ...args], { cwd: root });
        c.on('error', reject);
        c.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`git ${args.join(' ')} failed`))));
      });
    await git('init', '-q');
    await git('add', '-A');
    await git('commit', '-q', '-m', 'init');
    await ProjectLinkStore.write({ projectId: PROJECT_ID, projectName: 'Consumer' }, root);
  });
  afterEach(() => fs.remove(root));

  const run = (args: string[], extraEnv: Record<string, string> = {}) =>
    new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve, reject) => {
      const home = path.join(root, '.home');
      const child = spawn(process.execPath, [DIST_CLI, ...args], {
        cwd: root,
        env: { ...process.env, HOME: home, USERPROFILE: home, CLI_NODE_THONNAS_CLI_REGISTRY_URL: market.url, THONNAS_REGISTRY_AUTH_TOKEN: GOOD_TOKEN, THONNAS_NO_UPDATE_CHECK: '1', ...extraEnv },
      });
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (d) => (stdout += d));
      child.stderr.on('data', (d) => (stderr += d));
      child.on('error', reject);
      child.on('close', (code) => resolve({ code, stdout, stderr }));
    });
  const all = (r: { stdout: string; stderr: string }) => `${r.stdout}\n${r.stderr}`;
  const monetized = async (name = '@vendor/dep', type = 'one_time_deploy') =>
    new InstallationTracker(root).recordInstallation({
      name,
      version: '1.0.0',
      installedAt: 'x',
      monetization: { type, registry: market.url, digest: monetizationDigest(market.url, name, '1.0.0', type) },
    });
  const storedFile = async () => fs.readJson(path.join(root, '.home', '.thonnas', 'params.json'));

  it('a held deploy record with the feature off in the stored gates still asks the server, never refuses locally (decision 6)', async () => {
    await monetized();
    market.gates.pay_on_deploy = false;
    market.deployMode = 'allow';
    const r = await run(['release', '--env', 'production']);
    expect(market.deployPosts()).toHaveLength(1);
    expect(all(r)).toContain('Production deploy authorized');
  });

  it.each([
    ['release', ['release', '--env', 'production']],
    ['infra apply', ['infra', 'apply', '--env', 'production']],
  ])('%s: the server refuses a gated-off feature: one message, exit 1, no provider work, the gates re-read once (AC-9.10)', async (_name, args) => {
    await monetized();
    market.deployMode = 'feature_unavailable';
    const r = await run(args);

    expect(r.code).toBe(1);
    expect(all(r)).toContain('[feature_unavailable]');
    expect(all(r).split('[feature_unavailable]')).toHaveLength(2); // printed once
    expect(market.providerHits()).toHaveLength(0);
    expect(all(r)).not.toMatch(/Payment required|payment link/i);
    // one read at the start of the command (nothing stored yet) and one after the refusal
    expect(market.decisionsGets()).toHaveLength(2);
    expect((await storedFile()).sections.monetization_gates.features.pay_on_deploy).toBe(true);
  });

  it('a project with no monetized record makes no deploy authorization call; the gates are kept fresh in one read', async () => {
    const r = await run(['release', '--env', 'production']);
    expect(market.deployPosts()).toHaveLength(0);
    expect(market.decisionsGets()).toHaveLength(1);
    expect(all(r)).not.toContain('Production deploy authorized');
  });

  it.each([
    ['a rollback', ['release', 'rollback', '--env', 'production', '--release-id', 'r-1']],
    ['a dry run', ['release', '--env', 'production', '--dry-run']],
    ['staging', ['release', '--env', 'staging']],
    ['an infra apply dry run', ['infra', 'apply', '--env', 'production', '--dry-run']],
  ])('%s does not wait on the gates: no decisions read', async (_name, args) => {
    await run(args);
    expect(market.decisionsGets()).toHaveLength(0);
  });

  it('a signed-out release reads no decisions and stores nothing (AC-9.6)', async () => {
    await run(['release', '--env', 'production'], { THONNAS_REGISTRY_AUTH_TOKEN: '' });
    expect(market.decisionsGets()).toHaveLength(0);
    expect(await fs.pathExists(path.join(root, '.home', '.thonnas', 'params.json'))).toBe(false);
  });
});

