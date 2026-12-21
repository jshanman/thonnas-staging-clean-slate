/**
 * Integration: the production deploy gate and the paid-on-deploy install against a real local HTTP server that serves the shared
 * deploy-authorization contract, driving the BUILT CLI in a child process so the real exit codes are asserted (the shared error handler
 * exits on a timer, L-54).
 *
 * Covers (FEAT-003 Phase 4b, AC-35.4, AC-48.1, AC-49.1, AC-49.2, AC-49.4, AC-49.5, AC-60.8): `thonnas release --env production` and
 * `thonnas infra apply --env production` held with the payment link (exit 3), waiting while a charge is confirmed, over budget
 * refused, an outage warned and passed, no call without a monetized install record, no call for another environment, a rollback or a
 * dry run, the link guidance, and the evaluation line and install record of `thonnas install`.
 *
 * @usecase Project@1.0.0
 * @action authorize_deploy
 */

import { spawn } from 'child_process';
import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { InstallationTracker, monetizationDigest } from '../../src/lib/installation-tracker';
import { PAYMENT_PENDING_EXIT_CODE, ProjectLinkStore } from '../../src/lib/project-link';
import { FakeMarketplace, GOOD_TOKEN, PROJECT_ID } from './helpers/fake-marketplace';

jest.setTimeout(180000);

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

describeBuilt('production deploy gate and paid-on-deploy install (built CLI, fake marketplace)', () => {
  const market = new FakeMarketplace();
  let root: string;

  beforeAll(() => market.start());
  afterAll(() => market.stop());

  beforeEach(async () => {
    market.reset();
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-deploy-int-'));
    await fs.ensureDir(path.join(root, '.thonnas'));
    await fs.ensureDir(path.join(root, 'components'));
    await fs.writeJson(path.join(root, 'thonnas-package.json'), { name: 'consumer', version: '1.0.0', dependencies: {}, thonnas: {} });
    await initGitRepo(root);
    await ProjectLinkStore.write({ projectId: PROJECT_ID, projectName: 'Consumer' }, root);
  });
  afterEach(() => fs.remove(root));

  const run = (args: string[], cwd = root) =>
    new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve, reject) => {
      const child = spawn(process.execPath, [DIST_CLI, ...args], {
        cwd,
        env: { ...process.env, CLI_NODE_THONNAS_CLI_REGISTRY_URL: market.url, THONNAS_REGISTRY_AUTH_TOKEN: GOOD_TOKEN, THONNAS_NO_UPDATE_CHECK: '1', THONNAS_AUTO_CHARGE_POLL_MS: '20', THONNAS_AUTO_CHARGE_WAIT_MS: '600', CI: '1' },
      });
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (d) => (stdout += d));
      child.stderr.on('data', (d) => (stderr += d));
      child.on('error', reject);
      child.on('close', (code) => resolve({ code, stdout, stderr }));
    });
  const all = (r: { stdout: string; stderr: string }) => `${r.stdout}\n${r.stderr}`;
  // A package installed as paid-on-deploy, the way `thonnas install` records it.
  const monetized = async (name = '@vendor/dep', type = 'one_time_deploy') =>
    new InstallationTracker(root).recordInstallation({
      name,
      version: '1.0.0',
      installedAt: 'x',
      monetization: { type, registry: market.url, digest: monetizationDigest(market.url, name, '1.0.0', type) },
    });
  const release = (...extra: string[]) => run(['release', '--env', 'production', ...extra]);

  it('a production release with no monetized record asks the marketplace nothing', async () => {
    const r = await release();
    expect(market.deployPosts()).toHaveLength(0);
    expect(all(r)).not.toContain('Production deploy authorized');
  });

  it('a record but another environment, a rollback or a dry run: no call; the dry run says the check would run', async () => {
    await monetized();
    await run(['release', '--env', 'staging']);
    await run(['release', 'rollback', '--env', 'production', '--release-id', 'r-1']);
    const dry = await release('--dry-run');
    expect(market.deployPosts()).toHaveLength(0);
    expect(all(dry)).toMatch(/dry run.*paid-on-deploy package.*would be asked/i);
  });

  it('a production release is held with the plan and the payment link, exit 3, before any provider work', async () => {
    await monetized();
    market.deployMode = 'pending';
    const r = await release();
    expect(r.code).toBe(PAYMENT_PENDING_EXIT_CODE);
    const out = all(r);
    expect(out).toContain('@vendor/dep  8.00 USD');
    expect(out).toContain('Total: 8.00 USD');
    expect(out).toContain('https://checkout.example/1');
    expect(out).toContain('Pay, then run the deploy again.');
    expect(out).not.toMatch(/Release dispatched/);
    expect(market.deployPosts()).toHaveLength(1);
    expect(market.deployPosts()[0].body).toEqual({ env: 'production', confirmOverBudget: false });
    expect(market.deployPosts()[0].project).toBeUndefined();
  });

  // FEAT-003 phase 6 (T-6.12, US-55): a revenue-share package needs the owner's Thonnas plan on a production deploy
  describe('revenue-share package (a Thonnas plan is needed)', () => {
    const plan = 'https://marketplace.example/profile?tab=subscription';

    it('a production release without a plan is refused with the message and the plan page link, exit 1, before any provider work', async () => {
      await monetized('@vendor/rev', 'revenue_share');
      market.deployMode = 'subscription_required';
      const r = await release();
      expect(r.code).toBe(1);
      const out = all(r);
      expect(out).toContain('Choose a plan');
      expect(out).toContain(plan);
      expect(out).toContain('@vendor/rev');
      expect(out).toContain('Nothing was deployed');
      expect(out).not.toMatch(/Release dispatched/);
      expect(market.deployPosts()).toHaveLength(1);
    });

    it('--quiet: still refused with exit 1 and nothing on stdout', async () => {
      await monetized('@vendor/rev', 'revenue_share');
      market.deployMode = 'subscription_required';
      const r = await release('--quiet');
      expect(r.code).toBe(1);
      expect(r.stdout.trim()).toBe('');
      expect(all(r)).toContain(plan);
    });

    it('--json: nothing but the structured refusal can reach stdout (no stray text)', async () => {
      await monetized('@vendor/rev', 'revenue_share');
      market.deployMode = 'subscription_required';
      const r = await release('--json');
      expect(r.code).toBe(1);
      const stdout = r.stdout.trim();
      if (stdout) {
        const parsed = JSON.parse(stdout);
        expect(JSON.stringify(parsed)).toContain(plan);
      }
      expect(all(r)).toContain(plan);
    });

    it('the plan cannot be checked: the deploy is refused (fails closed), exit 1, retry', async () => {
      await monetized('@vendor/rev', 'revenue_share');
      market.deployMode = 'plan_unavailable';
      const r = await release();
      expect(r.code).toBe(1);
      expect(all(r)).toContain('could not be checked right now');
      expect(all(r)).not.toContain('Continuing');
      expect(all(r)).not.toMatch(/Release dispatched/);
    });

    it('with a plan the gate allows it and a revenue-share-only project is not called paid on deploy', async () => {
      await monetized('@vendor/rev', 'revenue_share');
      const dry = await release('--dry-run');
      expect(all(dry)).toMatch(/dry run.*that require a Thonnas subscription.*would be asked/i);
      expect(all(dry)).not.toContain('paid-on-deploy');
      market.deployMode = 'allow';
      const r = await release();
      expect(all(r)).toContain('Production deploy authorized');
    });
  });

  it('`prod` is production; `infra apply --env production` is held the same way', async () => {
    await monetized();
    market.deployMode = 'pending';
    expect((await run(['release', '--env', 'prod'])).code).toBe(PAYMENT_PENDING_EXIT_CODE);
    const apply = await run(['infra', 'apply', '--env', 'production']);
    expect(apply.code).toBe(PAYMENT_PENDING_EXIT_CODE);
    expect(all(apply)).toContain('https://checkout.example/1');
    expect(market.deployPosts()).toHaveLength(2);
  });

  it('waits while a charge is confirmed and goes past the gate when it reads allowed (AC-60.8)', async () => {
    await monetized();
    market.deployMode = 'confirming_then_allow';
    const r = await release();
    expect(all(r)).toContain('Production deploy authorized');
    expect(all(r)).toContain('Charged automatically: 8.00 USD');
    expect(r.code).not.toBe(PAYMENT_PENDING_EXIT_CODE);
    expect(market.deployPosts()).toHaveLength(3);
  });

  it('a charge that is never confirmed ends with exit 3 and "being confirmed"', async () => {
    await monetized();
    market.deployMode = 'confirming_forever';
    const r = await release();
    expect(r.code).toBe(PAYMENT_PENDING_EXIT_CODE);
    expect(all(r)).toContain('being confirmed');
  });

  it('over budget is refused when not interactive and --yes does not approve it (AC-49.4)', async () => {
    await monetized();
    market.deployMode = 'over_budget';
    const r = await release('--yes');
    expect(r.code).toBe(1);
    expect(all(r)).toMatch(/over its budget|exceed the project budget/);
    expect(market.deployPosts().every((h) => h.body.confirmOverBudget === false)).toBe(true);
  });

  it('purchases unavailable is refused with the reason', async () => {
    await monetized();
    market.deployMode = 'purchases_unavailable';
    const r = await release();
    expect(r.code).toBe(1);
    expect(all(r)).toContain('Purchases are not available');
  });

  it('an unreachable or failing marketplace is warned about and the release goes on (user decision)', async () => {
    await monetized();
    for (const mode of ['down', 'bad_gateway'] as const) {
      market.deployMode = mode;
      const r = await release();
      expect(all(r)).toMatch(/NOT checked.*Continuing/s);
      expect(r.code).not.toBe(PAYMENT_PENDING_EXIT_CODE);
    }
  });

  it('a monetized record with no cached project is looked up by name; a failed lookup stops the deploy and asks nothing (AC-35.4)', async () => {
    await monetized();
    await ProjectLinkStore.clear(root);
    const r = await release();
    expect(r.code).toBe(1);
    expect(all(r)).toMatch(/marketplace project could not be found.*HTTP 500/s);
    expect(market.deployPosts()).toHaveLength(0);
  });

  it('`thonnas install` of a paid-on-deploy package says so, downloads it as an evaluation and writes the install record (AC-48.1)', async () => {
    market.add('dep', { type: 'one_time_deploy', priceMinor: 800, blockDeps: null });
    const r = await run(['install', '@vendor/dep@1.0.0', '--yes']);
    expect(r.code).toBe(0);
    expect(all(r)).toContain('@vendor/dep@1.0.0: evaluation, paid at the first production deploy');
    expect(all(r)).not.toMatch(/not ordered by the CLI yet/);
    expect(market.planPosts()).toHaveLength(0);
    expect(market.tarballHits('dep').length).toBeGreaterThan(0);
    const records = await new InstallationTracker(root).monetizedRecords();
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({ name: '@vendor/dep', record: { type: 'one_time_deploy', registry: market.url }, intact: true });
  });

  it('`--json` lists the evaluation', async () => {
    market.add('dep', { type: 'one_time_deploy', priceMinor: 800, blockDeps: null });
    const r = await run(['install', '@vendor/dep@1.0.0', '--yes', '--json']);
    expect(r.code).toBe(0);
    const block = JSON.parse(r.stdout.trim().split('\n').filter((l) => l.startsWith('{')).pop()!);
    expect(block).toMatchObject({ ok: true, evaluation: ['@vendor/dep@1.0.0'] });
  });
});

