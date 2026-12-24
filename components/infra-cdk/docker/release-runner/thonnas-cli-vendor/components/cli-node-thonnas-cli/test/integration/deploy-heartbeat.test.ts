/**
 * Integration: the deploy heartbeat against a real local HTTP server that serves the shared heartbeat contract, driving the BUILT CLI in a
 * child process so the real exit codes are asserted (the shared error handler exits on a timer, L-54). The project holds a tiny fake
 * infra provider that calls the fake marketplace when it runs, so "after the provider work and not before" is read off the order of the
 * requests the marketplace received.
 *
 * Covers (FEAT-003 Phase 5b, AC-47.4, AC-51.1, AC-53.1, AC-53.3): one heartbeat after a successful production `release` and
 * `infra apply` when a recurring record exists; none for a failed provider run, staging, a rollback, a dry run or a project without a
 * recurring record; a project with only a `subscription_install` record asks for no deploy authorization but does send a heartbeat; an
 * outage warns and the exit code stays the deploy's own; the install of a deploy subscription says the price and writes both records.
 *
 * @usecase Project@1.0.0
 * @action send_heartbeat
 */

import { spawn } from 'child_process';
import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { InstallationTracker, monetizationDigest } from '../../src/lib/installation-tracker';
import { ProjectLinkStore } from '../../src/lib/project-link';
import { FakeMarketplace, GOOD_TOKEN, Hit, PROJECT_ID } from './helpers/fake-marketplace';

jest.setTimeout(180000);

const DIST_CLI = path.resolve(__dirname, '..', '..', 'dist', 'bin', 'thonnas.js');
const describeBuilt = fs.existsSync(DIST_CLI) ? describe : describe.skip;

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

describeBuilt('deploy heartbeat (built CLI, fake marketplace)', () => {
  const market = new FakeMarketplace();
  let root: string;

  beforeAll(() => market.start());
  afterAll(() => market.stop());

  beforeEach(async () => {
    market.reset();
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-heartbeat-int-'));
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
  const at = (hit: Hit) => market.hits.indexOf(hit);

  it('a production release with a recurring record sends one heartbeat after the provider work, never before', async () => {
    await record('@vendor/sub', 'subscription_install');
    await record('@vendor/free');
    const r = await release();
    expect(r.code).toBe(0);
    expect(market.providerHits()).toHaveLength(1);
    expect(market.providerHits()[0].url).toContain('hook=release');
    expect(market.heartbeatPosts()).toHaveLength(1);
    expect(at(market.providerHits()[0])).toBeLessThan(at(market.heartbeatPosts()[0]));
    const hb = market.heartbeatPosts()[0];
    expect(hb.url).toBe(`/api/v1/projects/${PROJECT_ID}/heartbeats`);
    expect(hb.auth).toBe(`Bearer ${GOOD_TOKEN}`);
    expect(hb.body).toEqual({
      env: 'production',
      packages: [
        { packageId: '@vendor/free', version: '1.0.0' },
        { packageId: '@vendor/sub', version: '1.0.0' },
      ],
    });
    const out = all(r);
    expect(out).toContain('Heartbeat sent for 2 packages');
    expect(out).toContain('@vendor/omitted ends 2026-12-01');
  });

  it('a release for one target component sends the same full manifest, once', async () => {
    await record('@vendor/sub', 'subscription_install');
    await fs.ensureDir(path.join(root, 'components', 'web'));
    await fs.writeJson(path.join(root, 'components', 'web', 'thonnas-package.json'), { name: '@vendor/web', version: '1.0.0', dependencies: {}, thonnas: { package_type: 'component', key: 'web' } });
    const r = await release('--target-component', 'web');
    expect(r.code).toBe(0);
    expect(market.providerHits()).toHaveLength(1);
    expect(market.heartbeatPosts()).toHaveLength(1);
    expect(at(market.providerHits()[0])).toBeLessThan(at(market.heartbeatPosts()[0]));
    expect(market.heartbeatPosts()[0].body.packages).toEqual([
      { packageId: '@vendor/sub', version: '1.0.0' },
    ]);
  });

  it('a failed provider run sends no heartbeat and the release fails', async () => {
    await record('@vendor/sub', 'subscription_install');
    const failed = await run(['release', '--env', 'production'], { FAKE_PROVIDER_FAIL: '1' });
    expect(failed.code).not.toBe(0);
    expect(market.providerHits()).toHaveLength(1);
    expect(market.heartbeatPosts()).toHaveLength(0);
  });

  it('staging, a rollback and a dry run send none', async () => {
    await record('@vendor/sub', 'subscription_install');
    await run(['release', '--env', 'staging']);
    await run(['release', 'rollback', '--env', 'production', '--release-id', 'r-1']);
    await release('--dry-run');
    expect(market.heartbeatPosts()).toHaveLength(0);
    expect(market.deployPosts()).toHaveLength(0);
  });

  it('a project without a recurring record sends none (a one-time deploy record asks for authorization only)', async () => {
    await record('@vendor/free');
    expect((await release()).code).toBe(0);
    expect(market.heartbeatPosts()).toHaveLength(0);
    await record('@vendor/once', 'one_time_deploy');
    expect((await release()).code).toBe(0);
    expect(market.deployPosts()).toHaveLength(1);
    expect(market.heartbeatPosts()).toHaveLength(0);
  });

  it('a project with only a subscribe-on-install record asks for no deploy authorization but does send a heartbeat', async () => {
    await record('@vendor/sub', 'subscription_install');
    expect((await release()).code).toBe(0);
    expect(market.deployPosts()).toHaveLength(0);
    expect(market.heartbeatPosts()).toHaveLength(1);
  });

  it('a deploy subscription is authorized first, then the provider runs, then the heartbeat goes out', async () => {
    await record('@vendor/subdep', 'subscription_deploy');
    expect((await release()).code).toBe(0);
    expect(market.deployPosts()).toHaveLength(1);
    expect(market.heartbeatPosts()).toHaveLength(1);
    expect(at(market.deployPosts()[0])).toBeLessThan(at(market.providerHits()[0]));
    expect(at(market.providerHits()[0])).toBeLessThan(at(market.heartbeatPosts()[0]));
  });

  it('a held deploy (payment pending, exit 3) sends no heartbeat', async () => {
    await record('@vendor/subdep', 'subscription_deploy');
    market.deployMode = 'pending';
    const r = await release();
    expect(r.code).toBe(3);
    expect(market.providerHits()).toHaveLength(0);
    expect(market.heartbeatPosts()).toHaveLength(0);
  });

  it('`infra apply --env production` sends one after the apply; a staging apply sends none', async () => {
    await record('@vendor/sub', 'subscription_install');
    expect((await run(['infra', 'apply', '--env', 'staging'])).code).toBe(0);
    expect(market.heartbeatPosts()).toHaveLength(0);
    const r = await run(['infra', 'apply', '--env', 'production']);
    expect(r.code).toBe(0);
    const applied = market.providerHits().filter((h) => h.url.includes('hook=apply'));
    expect(applied).toHaveLength(2);
    expect(market.heartbeatPosts()).toHaveLength(1);
    expect(at(applied[1])).toBeLessThan(at(market.heartbeatPosts()[0]));
  });

  it('a failed `infra apply` sends none', async () => {
    await record('@vendor/sub', 'subscription_install');
    const r = await run(['infra', 'apply', '--env', 'production'], { FAKE_PROVIDER_FAIL: '1' });
    expect(r.code).not.toBe(0);
    expect(market.heartbeatPosts()).toHaveLength(0);
  });

  it('a marketplace outage or error warns and the deploy keeps its own exit code', async () => {
    await record('@vendor/sub', 'subscription_install');
    for (const mode of ['down', 'error', 'bad_request', 'too_many'] as const) {
      market.hits.length = 0;
      market.heartbeatMode = mode;
      const r = await release();
      expect(r.code).toBe(0);
      expect(market.heartbeatPosts()).toHaveLength(1);
      expect(all(r)).toMatch(/deploy heartbeat was (NOT sent|refused)/);
    }
  });

  it('no cached project and a failed lookup: one warning, no heartbeat, exit 0', async () => {
    await record('@vendor/sub', 'subscription_install');
    await ProjectLinkStore.clear(root);
    const r = await release();
    expect(r.code).toBe(0);
    expect(all(r)).toMatch(/marketplace project could not be found.*thonnas login/s);
    expect(market.heartbeatPosts()).toHaveLength(0);
  });

  it('not logged in: one warning, no heartbeat, exit 0', async () => {
    await record('@vendor/sub', 'subscription_install');
    const r = await release();
    expect(r.code).toBe(0);
    market.hits.length = 0;
    const out = await run(['release', '--env', 'production'], { THONNAS_REGISTRY_AUTH_TOKEN: '', THONNAS_AUTH_TOKEN: '', HOME: root, USERPROFILE: root });
    expect(out.code).toBe(0);
    expect(all(out)).toMatch(/not logged in/);
    expect(market.heartbeatPosts()).toHaveLength(0);
  });

  it('--json prints the result object; --quiet prints no summary line', async () => {
    await record('@vendor/sub', 'subscription_install');
    const json = await release('--json');
    expect(json.code).toBe(0);
    const line = json.stdout.split('\n').find((l) => l.startsWith('{"heartbeat"'));
    expect(line).toBeDefined();
    expect(JSON.parse(line!).heartbeat).toMatchObject({ sent: true, packages: 1, ending: [{ packageId: '@vendor/omitted' }] });
    const quiet = await release('--quiet');
    expect(quiet.code).toBe(0);
    expect(all(quiet)).not.toContain('Heartbeat sent');
    expect(market.heartbeatPosts()).toHaveLength(2);
  });

  it('`thonnas install` of a deploy subscription says the price and interval, downloads it free and writes its install record', async () => {
    market.add('subdep', { type: 'subscription_deploy', priceMinor: 500, blockDeps: null });
    const r = await run(['install', '@vendor/subdep@1.0.0', '--yes']);
    expect(r.code).toBe(0);
    expect(all(r)).toContain('@vendor/subdep@1.0.0: evaluation, paid at the first production deploy (subscription, 5.00 USD per month)');
    expect(market.planPosts()).toHaveLength(0);
    expect(market.tarballHits('subdep').length).toBeGreaterThan(0);
    const records = await new InstallationTracker(root).recurringRecords();
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({ name: '@vendor/subdep', record: { type: 'subscription_deploy', registry: market.url }, intact: true });
    expect(await new InstallationTracker(root).deployRecords()).toHaveLength(1);
  });

  it('`thonnas install` of a subscribe-on-install package writes its record, which then triggers the heartbeat but not an authorization', async () => {
    market.add('subinst', { type: 'subscription_install', priceMinor: 500, licensed: true, blockDeps: null });
    const r = await run(['install', '@vendor/subinst@1.0.0', '--yes']);
    expect(r.code).toBe(0);
    const tracker = new InstallationTracker(root);
    expect((await tracker.recurringRecords()).map((x) => x.name)).toEqual(['@vendor/subinst']);
    expect(await tracker.deployRecords()).toEqual([]);
    expect((await release()).code).toBe(0);
    expect(market.deployPosts()).toHaveLength(0);
    expect(market.heartbeatPosts()).toHaveLength(1);
    expect(market.heartbeatPosts()[0].body.packages).toEqual([{ packageId: '@vendor/subinst', version: '1.0.0' }]);
  });
});

