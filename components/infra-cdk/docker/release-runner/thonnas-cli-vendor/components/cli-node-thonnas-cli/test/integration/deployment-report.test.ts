/**
 * Integration (FEAT-010 phase 2, AC-1.1, AC-1.4, AC-4.1 to AC-4.5): the deployment reporter after a production `release`, driving the BUILT
 * CLI against a fake marketplace that answers, is down, never answers, fails or sends garbage. Whatever the marketplace does, the release
 * exit code is the release's own, the added time stays inside the budget, and a failed post waits in the outbox until a later command.
 *
 * @usecase Project@1.0.0
 * @action report_deployment
 */

import { spawn } from 'child_process';
import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { InstallationTracker, monetizationDigest } from '../../src/lib/installation-tracker';
import { ProjectLinkStore } from '../../src/lib/project-link';
import { DeploymentMode, FakeMarketplace, GOOD_TOKEN, PROJECT_ID } from './helpers/fake-marketplace';

jest.setTimeout(180000);

const DIST_CLI = path.resolve(__dirname, '..', '..', 'dist', 'bin', 'thonnas.js');
const describeBuilt = fs.existsSync(DIST_CLI) ? describe : describe.skip;
/** The budget the test sets for the post-release marketplace calls (the default is 7000). */
const BUDGET_MS = 2500;

// @intent The preflight wants a git repository: commit the fixture project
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

// The fake provider tells the marketplace which hook ran, then exits with 0 (or 1 when FAKE_PROVIDER_FAIL=1).
const PROVIDER_JS = `const http = require('http');
const hook = process.argv[2];
http.get(process.env.FAKE_MARKET_URL + '/__provider?hook=' + hook, (res) => {
  res.resume();
  res.on('end', () => process.exit(process.env.FAKE_PROVIDER_FAIL === '1' ? 1 : 0));
}).on('error', () => process.exit(2));
`;

describeBuilt('deployment reporter (built CLI, fake marketplace)', () => {
  const market = new FakeMarketplace();
  let root: string;

  beforeAll(() => market.start());
  afterAll(() => market.stop());

  beforeEach(async () => {
    market.reset();
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-deployment-int-'));
    await fs.ensureDir(path.join(root, '.thonnas'));
    const provider = path.join(root, 'components', 'fake-infra');
    await fs.ensureDir(provider);
    await fs.writeJson(path.join(root, 'thonnas-package.json'), { name: 'consumer', version: '1.0.0', dependencies: {}, thonnas: {} });
    await fs.writeJson(path.join(provider, 'thonnas-package.json'), {
      name: '@vendor/fake-infra',
      version: '1.0.0',
      dependencies: {},
      thonnas: {
        package_type: 'component',
        key: 'fake-infra',
        implements_strategies: ['infra.fake'],
        infra_provider: {
          plan: 'node provider.js plan',
          apply: 'node provider.js apply',
          destroy: 'node provider.js destroy',
          release: 'node provider.js release',
          rollback: 'node provider.js rollback',
        },
      },
    });
    await fs.writeFile(path.join(provider, 'provider.js'), PROVIDER_JS);
    await initGitRepo(root);
    await ProjectLinkStore.write({ projectId: PROJECT_ID, projectName: 'Consumer' }, root);
  });
  afterEach(() => fs.remove(root));

  const budgetEnv = { THONNAS_DEPLOY_REPORT_BUDGET_MS: String(BUDGET_MS), THONNAS_DEPLOY_REPORT_TIMEOUT_MS: '1000' };
  const run = (args: string[], env: Record<string, string> = {}) =>
    new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve, reject) => {
      const child = spawn(process.execPath, [DIST_CLI, ...args], {
        cwd: root,
        env: {
          ...process.env,
          CLI_NODE_THONNAS_CLI_REGISTRY_URL: market.url,
          THONNAS_REGISTRY_AUTH_TOKEN: GOOD_TOKEN,
          THONNAS_NO_UPDATE_CHECK: '1',
          FAKE_MARKET_URL: market.url,
          CI: '1',
          ...budgetEnv,
          ...env,
        },
      });
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (d) => (stdout += d));
      child.stderr.on('data', (d) => (stderr += d));
      child.on('error', reject);
      child.on('close', (code) => resolve({ code, stdout, stderr }));
    });
  const all = (r: { stdout: string; stderr: string }) => `${r.stdout}\n${r.stderr}`;
  const record = (name: string, type?: string, version = '1.0.0') =>
    new InstallationTracker(root).recordInstallation({
      name,
      version,
      installedAt: 'x',
      ...(type ? { monetization: { type, registry: market.url, digest: monetizationDigest(market.url, name, version, type) } } : {}),
    });
  const release = (...extra: string[]) => run(['release', '--env', 'production', ...extra]);
  const outboxFile = () => path.join(root, '.thonnas', 'deployments', 'outbox.json');
  const outboxSize = async () => ((await fs.pathExists(outboxFile())) ? (await fs.readJson(outboxFile())).entries.length : 0);

  it('a production release with a premium package posts one deployment after the provider work (revenue-share only counts, AC-1.9)', async () => {
    await record('@vendor/rev', 'revenue_share');
    await record('@vendor/free');
    const r = await release();
    expect(r.code).toBe(0);
    expect(market.deploymentPosts()).toHaveLength(1);
    const post = market.deploymentPosts()[0];
    expect(post.url).toBe(`/api/v1/projects/${PROJECT_ID}/deployments`);
    expect(post.auth).toBe(`Bearer ${GOOD_TOKEN}`);
    expect(post.body).toMatchObject({ env: 'production', packages: [{ packageId: '@vendor/free', version: '1.0.0' }, { packageId: '@vendor/rev', version: '1.0.0' }] });
    expect(post.body.secretHash).toMatch(/^[a-f0-9]{64}$/);
    expect(market.hits.indexOf(market.providerHits()[0])).toBeLessThan(market.hits.indexOf(post));
    // the secret never reaches the marketplace or the output
    const secrets = await fs.readJson(path.join(root, '.thonnas', 'deployments', 'secrets.json'));
    const secret = Object.values<{ secret: string }>(secrets.secrets)[0].secret;
    expect(JSON.stringify(market.hits)).not.toContain(secret);
    expect(all(r)).not.toContain(secret);
    expect(await outboxSize()).toBe(0);
  });

  it('a failed release, staging, a dry run and a project without premium packages post nothing (AC-1.4)', async () => {
    await record('@vendor/rev', 'revenue_share');
    expect((await run(['release', '--env', 'production'], { FAKE_PROVIDER_FAIL: '1' })).code).not.toBe(0);
    await run(['release', '--env', 'staging']);
    await release('--dry-run');
    expect(market.deploymentPosts()).toHaveLength(0);
    await fs.remove(path.join(root, '.thonnas', 'installed-packages.json'));
    await record('@vendor/free');
    expect((await release()).code).toBe(0);
    expect(market.deploymentPosts()).toHaveLength(0);
  });

  const failing: DeploymentMode[] = ['down', 'slow', 'error', 'malformed'];
  for (const mode of failing) {
    it(`marketplace ${mode}: the release exit code is unchanged, the added time stays in the budget, one warning, the post waits in the outbox (AC-4.1 to AC-4.5)`, async () => {
      await record('@vendor/rev', 'revenue_share');
      market.deploymentMode = mode;
      const baselineStart = Date.now();
      market.deploymentMode = 'ok';
      await release();
      const baseline = Date.now() - baselineStart;
      await fs.remove(path.join(root, '.thonnas', 'deployments'));
      market.deploymentMode = mode;
      const start = Date.now();
      const r = await release();
      const elapsed = Date.now() - start;
      expect(r.code).toBe(0);
      expect(elapsed).toBeLessThan(baseline + BUDGET_MS + 3000);
      expect(all(r)).toContain('The deployment was NOT sent');
      expect(await outboxSize()).toBe(1);
    });
  }

  it('the waiting deployment is sent by the next release, before its own', async () => {
    await record('@vendor/rev', 'revenue_share');
    market.deploymentMode = 'error';
    await release();
    expect(await outboxSize()).toBe(1);
    market.deploymentMode = 'ok';
    market.hits.length = 0;
    const r = await release();
    expect(r.code).toBe(0);
    expect(market.deploymentPosts()).toHaveLength(2);
    expect(await outboxSize()).toBe(0);
  });

  it('`deployment report` posts from a CI step and exits 0 even when the marketplace is down', async () => {
    await record('@vendor/rev', 'revenue_share');
    const ok = await run(['deployment', 'report', '--env', 'production']);
    expect(ok.code).toBe(0);
    expect(market.deploymentPosts()).toHaveLength(1);
    market.deploymentMode = 'down';
    const down = await run(['deployment', 'report', '--env', 'production']);
    expect(down.code).toBe(0);
    expect(all(down)).toContain('NOT sent');
    const status = await run(['deployment', 'status', '--json']);
    expect(JSON.parse(status.stdout.trim().split('\n').pop() as string).deployments).toHaveLength(2);
  });

  it('a rollback posts the restored manifest as a new deployment', async () => {
    await record('@vendor/rev', 'revenue_share');
    await release('--image-tag', 'img-1');
    await record('@vendor/extra');
    await release('--image-tag', 'img-2');
    market.hits.length = 0;
    const r = await run(['rollback', '--env', 'production', '--release-id', 'img-1']);
    if (r.code !== 0) throw new Error(all(r));
    expect(r.code).toBe(0);
    expect(market.deploymentPosts()).toHaveLength(1);
    const body = market.deploymentPosts()[0].body;
    expect(body.restoresDeploymentId).toBeDefined();
    expect(body.packages).toEqual([{ packageId: '@vendor/rev', version: '1.0.0' }]);
  });
});

