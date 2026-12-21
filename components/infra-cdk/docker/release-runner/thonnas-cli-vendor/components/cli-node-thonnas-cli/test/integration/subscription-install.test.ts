/**
 * Integration: `thonnas install` of a subscription package against a real local HTTP server that serves the shared purchase-plan
 * and registry-refusal contracts, driving the BUILT CLI in a child process so the real exit codes are asserted (the shared error
 * handler exits on a timer, L-54).
 *
 * Covers (FEAT-003 Phase 3b, AC-44.1, AC-44.3, AC-45.3, AC-46.3): a pending monthly order with its interval, prices and first-year
 * cost, `--interval year`, a bad interval (usage error, exit 2), an interval the author does not offer, a mixed set refused with
 * the guidance, a lapsed subscription refused at download, `--json`, `--dry-run`, and the install after payment.
 *
 * @usecase Project@1.0.0
 * @action purchase
 */

import { spawn } from 'child_process';
import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { PAYMENT_PENDING_EXIT_CODE, ProjectLinkStore } from '../../src/lib/project-link';
import { FakeMarketplace, GOOD_TOKEN, PROJECT_ID } from './helpers/fake-marketplace';

jest.setTimeout(120000);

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

describeBuilt('thonnas install of a subscription package (built CLI, fake marketplace)', () => {
  const market = new FakeMarketplace();
  let root: string;

  beforeAll(() => market.start());
  afterAll(() => market.stop());

  beforeEach(async () => {
    market.reset();
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-sub-int-'));
    await fs.ensureDir(path.join(root, '.thonnas'));
    await fs.ensureDir(path.join(root, 'components'));
    await fs.writeJson(path.join(root, 'thonnas-package.json'), { name: 'consumer', version: '1.0.0', dependencies: {}, thonnas: {} });
    await initGitRepo(root);
    await ProjectLinkStore.write({ projectId: PROJECT_ID, projectName: 'Consumer' }, root);
  });
  afterEach(() => fs.remove(root));

  const run = (args: string[]) =>
    new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve, reject) => {
      const child = spawn(process.execPath, [DIST_CLI, ...args], {
        cwd: root,
        env: { ...process.env, CLI_NODE_THONNAS_CLI_REGISTRY_URL: market.url, THONNAS_REGISTRY_AUTH_TOKEN: GOOD_TOKEN, THONNAS_NO_UPDATE_CHECK: '1', CI: '1' },
      });
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (d) => (stdout += d));
      child.stderr.on('data', (d) => (stderr += d));
      child.on('error', reject);
      child.on('close', (code) => resolve({ code, stdout, stderr }));
    });
  const jsonBlock = (text: string) => JSON.parse(text.trim().split('\n').filter((l) => l.startsWith('{')).pop()!);
  const all = (r: { stdout: string; stderr: string }) => `${r.stdout}\n${r.stderr}`;
  const seed = () => market.add('sub-pkg', { type: 'subscription_install', priceMinor: 500, blockDeps: null });

  it('a monthly order prints the interval, the recurring price, twelve months as the first-year cost and the total due now; exit 3; no tarball', async () => {
    seed();
    const r = await run(['install', '@vendor/sub-pkg@1.0.0']);
    expect(r.code).toBe(PAYMENT_PENDING_EXIT_CODE);
    expect(market.planPosts()).toHaveLength(1);
    expect(market.planPosts()[0].body.lines).toEqual([{ packageId: '@vendor/sub-pkg', interval: 'month' }]);
    const out = all(r);
    expect(out).toContain('@vendor/sub-pkg  subscription_install  5.00 USD per month');
    expect(out).toContain('first-year cost 60.00 USD');
    expect(out).toContain('Total due now: 5.00 USD');
    expect(market.tarballHits('sub-pkg')).toHaveLength(0);
  });

  it('--interval year orders the yearly price and shows it as the first-year cost', async () => {
    seed();
    const r = await run(['install', '@vendor/sub-pkg@1.0.0', '--interval', 'year']);
    expect(r.code).toBe(PAYMENT_PENDING_EXIT_CODE);
    expect(market.planPosts()[0].body.lines).toEqual([{ packageId: '@vendor/sub-pkg', interval: 'year' }]);
    const out = all(r);
    expect(out).toContain('50.00 USD per year');
    expect(out).toContain('first-year cost 50.00 USD');
  });

  it('a bad interval is a usage error: exit 2, names the valid values, and nothing is called', async () => {
    seed();
    const r = await run(['install', '@vendor/sub-pkg@1.0.0', '--interval', 'week']);
    expect(r.code).toBe(2);
    expect(all(r)).toContain('--interval must be month or year');
    expect(market.hits.filter((h) => h.url.includes('/purchase-plans'))).toHaveLength(0);
    expect(market.tarballHits()).toHaveLength(0);
  });

  it('an interval the author does not offer prints the offered ones and exits 1; nothing ordered', async () => {
    market.add('monthly-only', { type: 'subscription_install', priceMinor: 500, intervals: ['month'], blockDeps: null });
    const r = await run(['install', '@vendor/monthly-only@1.0.0', '--interval', 'year']);
    expect(r.code).toBe(1);
    expect(all(r)).toContain('Offered: month');
    expect(all(r)).toContain('--interval month');
    expect(market.tarballHits()).toHaveLength(0);
  });

  it('a subscription mixed with another paid package is refused with the exact command to install the subscription on its own; exit 1', async () => {
    seed();
    market.add('paid-a', { type: 'one_time_install', priceMinor: 1200, blockDeps: null });
    market.add('app', { type: 'free', blockDeps: { '@vendor/sub-pkg': 'latest', '@vendor/paid-a': 'latest' }, manifestDeps: { '@vendor/sub-pkg': 'latest', '@vendor/paid-a': 'latest' } });
    const r = await run(['install', '@vendor/app@1.0.0']);
    expect(r.code).toBe(1);
    const out = all(r);
    expect(out).toContain('A subscription cannot be ordered together with other paid packages');
    expect(out).toContain('thonnas install @vendor/sub-pkg');
    expect(out).toContain('for the other paid packages');
    expect(out).toContain('Nothing was ordered');
    expect(market.tarballHits('sub-pkg')).toHaveLength(0);
    expect(market.tarballHits('paid-a')).toHaveLength(0);
  });

  it('a lapsed subscription is refused at download: the message says it ended and how to subscribe again; exit 1', async () => {
    market.add('sub-pkg', { type: 'subscription_install', priceMinor: 500, licensed: true, lapsed: true, blockDeps: null });
    const r = await run(['install', '@vendor/sub-pkg@1.0.0']);
    expect(r.code).toBe(1);
    const out = all(r);
    expect(out).toContain('[subscription_lapsed]');
    expect(out).toContain('has ended');
    expect(out).toContain('up to a minute');
    expect(out).toContain('thonnas install @vendor/sub-pkg');
  });

  it('--json carries interval and recurringMinor in the single error block', async () => {
    seed();
    const r = await run(['install', '@vendor/sub-pkg@1.0.0', '--interval', 'year', '--json']);
    expect(r.code).toBe(PAYMENT_PENDING_EXIT_CODE);
    expect(jsonBlock(r.stderr)).toMatchObject({ ok: false, code: 3, interval: 'year', recurringMinor: 5000, totalMinor: 5000 });
  });

  it('--dry-run lists the subscription as would-be-ordered, never calls the plan endpoint and exits 0', async () => {
    seed();
    const r = await run(['install', '@vendor/sub-pkg@1.0.0', '--dry-run']);
    expect(r.code).toBe(0);
    expect(all(r)).toContain('subscription_install');
    expect(all(r)).toContain('would be ordered');
    expect(market.planPosts()).toHaveLength(0);
    expect(market.tarballHits('sub-pkg')).toHaveLength(0);

    const json = await run(['install', '@vendor/sub-pkg@1.0.0', '--dry-run', '--json']);
    expect(json.code).toBe(0);
    expect(jsonBlock(json.stdout)).toMatchObject({ ok: true, dryRun: true, wouldOrder: ['@vendor/sub-pkg@1.0.0'] });
  });

  it('after payment the same command installs the package and downloads it only then', async () => {
    seed();
    expect((await run(['install', '@vendor/sub-pkg@1.0.0'])).code).toBe(PAYMENT_PENDING_EXIT_CODE);
    market.paid.add('sub-pkg');
    const r = await run(['install', '@vendor/sub-pkg@1.0.0']);
    expect(r.code).toBe(0);
    expect(market.tarballHits('sub-pkg').length).toBeGreaterThan(0);
  });
});

