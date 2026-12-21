/**
 * Integration (FEAT-010 phase 3, AC-10.2, AC-10.3, AC-10.4): the BUILT CLI creates the beacon through the infra provider at a full production
 * `infra apply`, tells it which deployment is live after a production release or rollback, deprovisions on a full production destroy, and never lets the beacon change a release. The fake provider records what it
 * was called with; the beacon secret must reach it only through the environment.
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
import { FakeMarketplace, GOOD_TOKEN, PROJECT_ID } from './helpers/fake-marketplace';

jest.setTimeout(180000);

const DIST_CLI = path.resolve(__dirname, '..', '..', 'dist', 'bin', 'thonnas.js');
const describeBuilt = fs.existsSync(DIST_CLI) ? describe : describe.skip;

async function initGitRepo(dir: string): Promise<void> {
  const git = (...args: string[]) =>
    new Promise<void>((resolve, reject) => {
      const c = spawn('git', ['-c', 'user.email=t@example.test', '-c', 'user.name=t', ...args], { cwd: dir });
      c.on('error', reject);
      c.on('close', (code) => (code === 0 ? resolve() : reject(new Error('git ' + args.join(' ') + ' failed'))));
    });
  await fs.writeFile(path.join(dir, '.gitignore'), '.thonnas/\ncalls.jsonl\n');
  await git('init', '-q');
  await git('add', '-A');
  await git('commit', '-q', '-m', 'init');
}

// The fake provider appends one line per call: the hook, its arguments and what it saw of the beacon secret.
const PROVIDER_JS = `const fs = require('fs');
const [hook, ...argv] = process.argv.slice(2);
const secret = process.env.THONNAS_BEACON_SECRET || '';
fs.appendFileSync(process.env.CALLS_FILE, JSON.stringify({
  hook, argv, secretLength: secret.length, secret, secretInArgv: secret.length > 0 && argv.join(' ').includes(secret),
  manifest: (() => { const i = argv.indexOf('--manifest-file'); try { return i >= 0 ? JSON.parse(fs.readFileSync(argv[i + 1], 'utf8')) : null; } catch { return null; } })(),
}) + '\\n');
process.exit(hook === process.env.FAKE_FAIL_HOOK ? 1 : 0);
`;

type Variant = 'beacon' | 'plain' | 'not-applicable';

describeBuilt('beacon provisioning (built CLI, fake provider and marketplace)', () => {
  const market = new FakeMarketplace();
  let root: string;
  let callsFile: string;

  beforeAll(() => market.start());
  afterAll(() => market.stop());
  beforeEach(() => market.reset());
  afterEach(() => fs.remove(root));

  const setup = async (variant: Variant) => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-beacon-int-'));
    callsFile = path.join(root, 'calls.jsonl');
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
        ...(variant === 'not-applicable' ? { beacon: 'not-applicable' } : {}),
        infra_provider: {
          plan: 'node provider.js plan',
          apply: 'node provider.js apply',
          destroy: 'node provider.js destroy',
          release: 'node provider.js release',
          rollback: 'node provider.js rollback',
          ...(variant === 'beacon'
            ? {
                beaconProvision: 'node provider.js beacon-provision',
                beaconTrigger: 'node provider.js beacon-trigger',
                beaconDeprovision: 'node provider.js beacon-deprovision',
              }
            : {}),
        },
      },
    });
    await fs.writeFile(path.join(provider, 'provider.js'), PROVIDER_JS);
    await initGitRepo(root);
    await ProjectLinkStore.write({ projectId: PROJECT_ID, projectName: 'Consumer' }, root);
    await new InstallationTracker(root).recordInstallation({
      name: '@vendor/rev',
      version: '1.0.0',
      installedAt: 'x',
      monetization: { type: 'revenue_share', registry: market.url, digest: monetizationDigest(market.url, '@vendor/rev', '1.0.0', 'revenue_share') },
    });
  };

  const run = (args: string[], env: Record<string, string> = {}) =>
    new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve, reject) => {
      const child = spawn(process.execPath, [DIST_CLI, ...args], {
        cwd: root,
        env: {
          ...process.env,
          CLI_NODE_THONNAS_CLI_REGISTRY_URL: market.url,
          THONNAS_REGISTRY_AUTH_TOKEN: GOOD_TOKEN,
          THONNAS_NO_UPDATE_CHECK: '1',
          CALLS_FILE: callsFile,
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
  const calls = async (): Promise<Array<Record<string, any>>> =>
    (await fs.pathExists(callsFile)) ? (await fs.readFile(callsFile, 'utf8')).split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
  const hooks = async () => (await calls()).map((c) => c.hook);

  it('infra apply creates the beacon for production only, once, with the secret only in the environment', async () => {
    await setup('beacon');
    expect((await run(['infra', 'apply', '--env', 'staging'])).code).toBe(0);
    expect(await hooks()).toEqual(['apply']);
    const r = await run(['infra', 'apply', '--env', 'production']);
    expect(r.code).toBe(0);
    expect(await hooks()).toEqual(['apply', 'apply', 'beacon-provision']);
    const beacon = (await calls())[2];
    expect(beacon.argv).toEqual(expect.arrayContaining(['--env', 'production']));
    expect(beacon.argv).not.toContain('--deployment-id');
    expect(beacon.secretLength).toBe(43);
    expect(beacon.secretInArgv).toBe(false);
    const stored = await fs.readJson(path.join(root, '.thonnas', 'deployments', 'secrets.json'));
    expect(Object.values<any>(stored.secrets)[0].secret).toBe(beacon.secret);
    expect(all(r)).not.toContain(beacon.secret);
  });

  it('infra apply leaves the beacon alone for a dry run, and a partial apply, and a failing provider only warns', async () => {
    await setup('beacon');
    expect((await run(['infra', 'apply', '--env', 'production', '--dry-run'])).code).toBe(0);
    expect((await run(['infra', 'apply', '--env', 'production', '--component', 'fake-infra'])).code).toBe(0);
    expect(await hooks()).not.toContain('beacon-provision');
    const failed = await run(['infra', 'apply', '--env', 'production'], { FAKE_FAIL_HOOK: 'beacon-provision' });
    expect(failed.code).toBe(0);
    expect(all(failed).match(/Deployment beacon not created or updated/g)).toHaveLength(1);
  });

  it('a release triggers the beacon once after the release, with the deployment id, and the secret only in the environment', async () => {
    await setup('beacon');
    const r = await run(['release', '--env', 'production']);
    expect(r.code).toBe(0);
    expect(await hooks()).toEqual(['release', 'beacon-trigger']);
    const beacon = (await calls())[1];
    const ledger = await fs.readJson(path.join(root, '.thonnas', 'deployments', 'ledger.json'));
    expect(beacon.argv[beacon.argv.indexOf('--deployment-id') + 1]).toBe(ledger.entries[0].deploymentId);
    expect(beacon.argv[beacon.argv.indexOf('--project-id') + 1]).toBe(PROJECT_ID);
    expect(beacon.argv[beacon.argv.indexOf('--env') + 1]).toBe('production');
    expect(beacon.manifest.packages).toEqual(expect.any(Array));
    expect(beacon.secretLength).toBe(43);
    expect(beacon.secretInArgv).toBe(false);
    const stored = await fs.readJson(path.join(root, '.thonnas', 'deployments', 'secrets.json'));
    expect(Object.values<any>(stored.secrets)[0].secret).toBe(beacon.secret);
    expect(all(r)).not.toContain(beacon.secret);
    expect(await fs.pathExists(path.join(root, '.thonnas', 'deployments', 'beacon-manifest.json'))).toBe(false);
  });

  it('uses the same secret on the next release (one beacon, one claim)', async () => {
    await setup('beacon');
    await run(['release', '--env', 'production']);
    await run(['release', '--env', 'production']);
    const c = (await calls()).filter((x) => x.hook === 'beacon-trigger');
    expect(c).toHaveLength(2);
    expect(c[1].secret).toBe(c[0].secret);
    expect(c[1].argv[c[1].argv.indexOf('--deployment-id') + 1]).not.toBe(c[0].argv[c[0].argv.indexOf('--deployment-id') + 1]);
  });

  it('does not trigger for staging or a dry run', async () => {
    await setup('beacon');
    expect((await run(['release', '--env', 'staging'])).code).toBe(0);
    expect((await run(['release', '--env', 'production', '--dry-run'])).code).toBe(0);
    expect(await hooks()).not.toContain('beacon-trigger');
  });

  it('triggers after a rollback with the restored manifest and a new deployment id', async () => {
    await setup('beacon');
    await run(['release', '--env', 'production', '--image-tag', 'img-1']);
    await run(['release', '--env', 'production', '--image-tag', 'img-2']);
    const r = await run(['rollback', '--env', 'production', '--release-id', 'img-1']);
    expect(r.code).toBe(0);
    const triggers = (await calls()).filter((x) => x.hook === 'beacon-trigger');
    expect(triggers).toHaveLength(3);
    const ids = triggers.map((p) => p.argv[p.argv.indexOf('--deployment-id') + 1]);
    expect(new Set(ids).size).toBe(3);
  });

  it('a failing beacon provider leaves the release exit code alone and warns once, naming infra apply', async () => {
    await setup('beacon');
    const r = await run(['release', '--env', 'production'], { FAKE_FAIL_HOOK: 'beacon-trigger' });
    expect(r.code).toBe(0);
    expect(all(r).match(/Deployment beacon not updated/g)).toHaveLength(1);
    expect(all(r)).toMatch(/infra apply/);
    expect(all(r)).not.toContain((await calls())[1].secret);
  });

  it('keeps --json and --quiet output clean: no beacon line on stdout, the failure warning not on stdout', async () => {
    await setup('beacon');
    const ok = await run(['release', '--env', 'production', '--json']);
    expect(ok.code).toBe(0);
    expect(ok.stdout).not.toMatch(/Deployment beacon/);
    const failed = await run(['release', '--env', 'production', '--json'], { FAKE_FAIL_HOOK: 'beacon-trigger' });
    expect(failed.code).toBe(0);
    expect(failed.stdout).not.toMatch(/Deployment beacon/);
    await fs.remove(callsFile);
    const quiet = await run(['release', '--env', 'production', '--quiet'], { FAKE_FAIL_HOOK: 'beacon-trigger' });
    expect(quiet.code).toBe(0);
    expect(quiet.stdout).not.toMatch(/Deployment beacon/);
    expect(quiet.stderr).toMatch(/Deployment beacon not updated/);
  });

  it('a provider without beacon commands still releases, with one fallback warning', async () => {
    await setup('plain');
    const r = await run(['release', '--env', 'production']);
    expect(r.code).toBe(0);
    expect(all(r).match(/declares the deployment beacon/g)).toHaveLength(1);
    expect(await hooks()).toEqual(['release']);
  });

  it('a provider that opts out releases without any warning about the beacon', async () => {
    await setup('not-applicable');
    const r = await run(['release', '--env', 'production']);
    expect(r.code).toBe(0);
    expect(all(r)).not.toMatch(/deployment beacon/i);
  });

  it('deprovisions on a full production destroy and not on a partial or staging one', async () => {
    await setup('beacon');
    const base = ['infra', 'destroy', '--yes'];
    expect((await run([...base, '--env', 'staging'])).code).toBe(0);
    expect(await hooks()).not.toContain('beacon-deprovision');
    expect((await run([...base, '--env', 'production', '--component', 'fake-infra'])).code).toBe(0);
    expect(await hooks()).not.toContain('beacon-deprovision');
    expect((await run([...base, '--env', 'production', '--strategies', 'infra.fake'])).code).toBe(0);
    expect(await hooks()).not.toContain('beacon-deprovision');
    expect((await run([...base, '--env', 'production', '--target-component', 'fake-infra'])).code).toBe(0);
    expect(await hooks()).not.toContain('beacon-deprovision');
    const full = await run([...base, '--env', 'production']);
    expect(full.code).toBe(0);
    expect(await hooks()).toContain('beacon-deprovision');
  });

  it('infra beacon-trigger runs the trigger without deployment data and exits non-zero when the provider fails', async () => {
    await setup('beacon');
    expect((await run(['infra', 'beacon-trigger', '--env', 'production'])).code).toBe(0);
    expect(await hooks()).toEqual(['beacon-trigger']);
    expect((await calls())[0].argv).not.toContain('--deployment-id');
    expect((await run(['infra', 'beacon-trigger', '--env', 'production'], { FAKE_FAIL_HOOK: 'beacon-trigger' })).code).not.toBe(0);
  });
});

