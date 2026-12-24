/**
 * The deploy heartbeat decision and message (FEAT-003 phase 5b, AC-47.4, AC-53.1, AC-53.3, AC-54.1): when it is sent, what it carries
 * and what is said, for every environment and flag, with the shared heartbeat contract as the server.
 *
 * @usecase Project@1.0.0
 * @action send_heartbeat
 */

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import contract from '../../../../test/fixtures/contracts/heartbeat.contract.json';
import { InstallationTracker, monetizationDigest } from '../../installation-tracker';
import { DeployHeartbeat, DeployHeartbeatOptions } from '../deploy-heartbeat';
import { ProjectLinkStore } from '../project-link-store';

jest.mock('../../logger', () => ({ Logger: { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), important: jest.fn(), error: jest.fn(), verbose: jest.fn() } }));

const REGISTRY = 'https://market.example.test';
const PROJECT_ID = 'd'.repeat(24);
const R = contract.responses;
const json = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const asFetch = (fn: unknown) => fn as unknown as typeof fetch;

describe('DeployHeartbeat', () => {
  let root: string;
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'thonnas-heartbeat-'));
    fs.mkdirSync(path.join(root, '.thonnas'));
  });
  afterEach(() => {
    jest.restoreAllMocks();
    fs.rmSync(root, { recursive: true, force: true });
  });

  const link = (registryUrl = REGISTRY) => ProjectLinkStore.write({ projectId: PROJECT_ID, projectName: 'P' }, root);
  const install = (name: string, type?: string, registry = REGISTRY) =>
    new InstallationTracker(root).recordInstallation({
      name,
      version: '1.0.0',
      installedAt: 'x',
      ...(type ? { monetization: { type, registry, digest: monetizationDigest(registry, name, '1.0.0', type) } } : {}),
    });
  const answering = (res: () => Response) => jest.fn(async () => res());
  const make = (f: unknown, extra: Partial<DeployHeartbeatOptions> = {}) => {
    const lines: string[] = [];
    const jsons: unknown[] = [];
    const hb = new DeployHeartbeat({
      env: 'production',
      root,
      resolveToken: async () => 'tok',
      fetchImpl: asFetch(f),
      out: { info: (m) => lines.push(m), warn: (m) => lines.push(`WARN ${m}`), json: (p) => jsons.push(p) },
      ...extra,
    });
    return { hb, lines, jsons };
  };
  const bodyOf = (f: jest.Mock) => JSON.parse(String((f.mock.calls[0] as unknown as [string, RequestInit])[1].body));

  it('sends nothing and makes no call for another environment, a rollback and a dry run', async () => {
    await install('@vendor/sub', 'subscription_install');
    await link();
    const f = answering(() => json(200, R.production.body));
    for (const env of ['staging', 'development', 'beta', 'production-eu']) expect(await make(f, { env }).hb.send()).toEqual({ sent: false, reason: 'not_production' });
    expect(await make(f, { hook: 'rollback' }).hb.send()).toEqual({ sent: false, reason: 'rollback' });
    expect(await make(f, { dryRun: true }).hb.send()).toEqual({ sent: false, reason: 'dry_run' });
    expect(f).not.toHaveBeenCalled();
  });

  it('`prod` is production', async () => {
    await install('@vendor/sub', 'subscription_install');
    await link();
    const f = answering(() => json(200, R.production.body));
    expect((await make(f, { env: ' PROD ' }).hb.send()).sent).toBe(true);
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('a project without a recurring record sends nothing and makes no call, linked or not, even with a one-time deploy record', async () => {
    const f = answering(() => json(200, R.production.body));
    await install('@vendor/free');
    expect(await make(f).hb.send()).toEqual({ sent: false, reason: 'no_recurring_records' });
    await install('@vendor/once', 'one_time_deploy');
    await link();
    const quiet = make(f);
    expect(await quiet.hb.send()).toEqual({ sent: false, reason: 'no_recurring_records' });
    expect(quiet.lines).toEqual([]);
    expect(f).not.toHaveBeenCalled();
  });

  it.each(['subscription_install', 'subscription_deploy'])('a %s record makes the heartbeat go out, carrying every installed package', async (type) => {
    await install('@vendor/sub', type);
    await install('@vendor/free');
    await install('@thonnas/other');
    await link();
    const f = answering(() => json(200, R.production.body));
    const { hb } = make(f);
    expect((await hb.send()).sent).toBe(true);
    expect(f).toHaveBeenCalledTimes(1);
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`${REGISTRY}/api/v1/projects/${PROJECT_ID}/heartbeats`);
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer tok');
    expect(bodyOf(f)).toEqual({
      env: 'production',
      packages: [
        { packageId: '@thonnas/other', version: '1.0.0' },
        { packageId: '@vendor/free', version: '1.0.0' },
        { packageId: '@vendor/sub', version: '1.0.0' },
      ],
    });
  });

  it('no cached project (a fresh checkout, a CI run): the project is found by its name, then the heartbeat is sent for it', async () => {
    await install('@vendor/sub', 'subscription_install');
    const f = jest.fn(async (url: string | URL | Request) =>
      String(url).endsWith('/api/v1/project-links')
        ? json(200, { project: { id: PROJECT_ID, name: 'x', status: 'active', createdAt: '', lastActiveAt: '' }, created: false })
        : json(200, R.production.body),
    );
    expect((await make(f).hb.send()).sent).toBe(true);
    expect(String(f.mock.calls[0][0])).toBe(`${REGISTRY}/api/v1/project-links`);
    expect(String(f.mock.calls[1][0])).toContain(PROJECT_ID);
  });

  it('a record whose project the marketplace cannot name warns once and the deploy stands: no heartbeat', async () => {
    await install('@vendor/sub', 'subscription_install');
    const f = answering(() => json(503, {}));
    const { hb, lines } = make(f);
    const result = await hb.send();
    expect(result).toMatchObject({ sent: false, reason: 'not_linked' });
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^WARN .*@vendor\/sub.*marketplace project could not be found.*thonnas login/);
    expect(f).toHaveBeenCalledTimes(1);
    expect(String((f.mock.calls[0] as unknown as [string])[0])).toContain('/api/v1/project-links');
  });

  it('logged out: one warning, no call', async () => {
    await install('@vendor/sub', 'subscription_install');
    await link();
    const f = answering(() => json(200, R.production.body));
    const { hb, lines } = make(f, { resolveToken: async () => null });
    expect(await hb.send()).toMatchObject({ sent: false, reason: 'not_authenticated' });
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^WARN .*not logged in/);
    expect(f).not.toHaveBeenCalled();
  });

  it('never sends an empty manifest: a manifest that lists no packages is a warning', async () => {
    await install('@vendor/sub', 'subscription_install');
    await link();
    const f = answering(() => json(200, R.production.body));
    const { hb, lines } = make(f);
    // The recurring record exists when asked, the manifest is read empty (the file changed under the command).
    jest.spyOn(InstallationTracker.prototype, 'getAllInstalled').mockResolvedValueOnce({});
    expect(await hb.send()).toMatchObject({ sent: false, reason: 'empty_manifest' });
    expect(lines[0]).toMatch(/empty list/);
    expect(f).not.toHaveBeenCalled();
  });

  it('more packages than the cap is one warning that names the cap and sends nothing', async () => {
    await install('@vendor/sub', 'subscription_install');
    await install('@vendor/b');
    await install('@vendor/c');
    await link();
    const f = answering(() => json(200, R.production.body));
    const { hb, lines } = make(f, { maxPackages: 2 });
    expect(await hb.send()).toMatchObject({ sent: false, reason: 'too_many_packages' });
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/3 packages.*at most 2/);
    expect(f).not.toHaveBeenCalled();
  });

  it('exactly the cap still sends; the default cap is 500', async () => {
    await install('@vendor/sub', 'subscription_install');
    await install('@vendor/b');
    await link();
    const f = answering(() => json(200, R.production.body));
    expect((await make(f, { maxPackages: 2 }).hb.send()).sent).toBe(true);
    const manifest = JSON.parse(fs.readFileSync(path.join(root, '.thonnas', 'installed-packages.json'), 'utf8'));
    for (let i = 0; i < 499; i += 1) manifest.packages[`@vendor/p${i}`] = { name: `@vendor/p${i}`, version: '1.0.0', installedAt: 'x' };
    fs.writeFileSync(path.join(root, '.thonnas', 'installed-packages.json'), JSON.stringify(manifest));
    f.mockClear();
    expect(await make(f).hb.send()).toMatchObject({ sent: false, reason: 'too_many_packages' });
    expect(f).not.toHaveBeenCalled();
  });

  it('prints one summary line that names each ending package with its date, then a warning for a failed package', async () => {
    await install('@vendor/sub', 'subscription_install');
    await install('@vendor/b');
    await link();
    const f = answering(() => json(200, R.production.body));
    const { hb, lines } = make(f);
    const result = await hb.send();
    expect(result).toEqual({
      sent: true,
      env: 'production',
      packages: 2,
      continuing: 1,
      ending: [{ packageId: '@vendor/omitted', endsAt: '2026-12-01T00:00:00.000Z' }],
      reactivated: ['@vendor/listed-again'],
      failed: ['@vendor/unreachable'],
      ignored: false,
    });
    expect(lines).toEqual([
      'Heartbeat sent for 2 packages: 1 ends on 2026-12-01 because it is not in this deploy, 1 continued.',
      '  @vendor/omitted ends 2026-12-01. Install it again before then to keep it.',
      'WARN The marketplace could not update the subscription of @vendor/unreachable; the next production deploy tries again.',
    ]);
  });

  it('a single package and nothing to report reads plainly', async () => {
    await install('@vendor/sub', 'subscription_deploy');
    await link();
    const { hb, lines } = make(answering(() => json(200, { ...R.production.body, results: [] })));
    await hb.send();
    expect(lines).toEqual(['Heartbeat sent for 1 package.']);
  });

  it('several endings on different dates are all named', async () => {
    await install('@vendor/sub', 'subscription_deploy');
    await link();
    const body = {
      ...R.production.body,
      results: [
        { packageId: '@vendor/x', action: 'ending', endsAt: '2026-12-05T00:00:00.000Z' },
        { packageId: '@vendor/y', action: 'ending', endsAt: '2026-12-01T00:00:00.000Z' },
      ],
    };
    const { hb, lines } = make(answering(() => json(200, body)));
    await hb.send();
    expect(lines[0]).toContain('2 end at the close of their paid periods (the first on 2026-12-01) because they are not in this deploy');
    expect(lines).toContain('  @vendor/x ends 2026-12-05. Install it again before then to keep it.');
    expect(lines).toContain('  @vendor/y ends 2026-12-01. Install it again before then to keep it.');
  });

  it('a partial release sends the same full manifest (the heartbeat does not depend on the target)', async () => {
    await install('@vendor/sub', 'subscription_install');
    await install('@vendor/b');
    await link();
    const f = answering(() => json(200, R.production.body));
    await make(f).hb.send();
    await make(f).hb.send();
    expect(bodyOf(f)).toEqual(JSON.parse(String((f.mock.calls[1] as unknown as [string, RequestInit])[1].body)));
  });

  it('a marketplace outage or a server error is a warning, never an error, and the result says so', async () => {
    await install('@vendor/sub', 'subscription_install');
    await link();
    const down = jest.fn(async () => {
      throw Object.assign(new Error('fetch failed'), { cause: { code: 'ECONNREFUSED' } });
    });
    const a = make(down);
    expect(await a.hb.send()).toMatchObject({ sent: false, reason: 'marketplace_unavailable' });
    expect(a.lines).toHaveLength(1);
    expect(a.lines[0]).toMatch(/^WARN .*NOT sent.*ECONNREFUSED.*The deploy stands/);
    const b = make(answering(() => json(500, { error: { message: 'boom' } })));
    expect(await b.hb.send()).toMatchObject({ sent: false, reason: 'marketplace_unavailable' });
    const c = make(answering(() => json(401, {})));
    expect(await c.hb.send()).toMatchObject({ sent: false, reason: 'not_authenticated' });
    const d = make(answering(() => json(404, {})));
    expect(await d.hb.send()).toMatchObject({ sent: false, reason: 'rejected' });
    const e = make(answering(() => json(400, { error: { code: 'empty_manifest', message: 'no' } })));
    expect(await e.hb.send()).toMatchObject({ sent: false, reason: 'rejected' });
    expect(e.lines[0]).toContain('empty_manifest');
    const g = make(answering(() => json(413, {})));
    expect(await g.hb.send()).toMatchObject({ sent: false, reason: 'too_many_packages' });
  });

  it('never throws, whatever goes wrong inside', async () => {
    await install('@vendor/sub', 'subscription_install');
    await link();
    const { hb, lines } = make(answering(() => json(200, R.production.body)), {
      resolveToken: async () => {
        throw new Error('keychain locked');
      },
    });
    expect(await hb.send()).toMatchObject({ sent: false, reason: 'failed' });
    expect(lines[0]).toMatch(/keychain locked.*The deploy stands/);
  });

  it('an other-environment answer is recorded as ignored with no summary', async () => {
    await install('@vendor/sub', 'subscription_install');
    await link();
    const { hb, lines } = make(answering(() => json(200, R.otherEnvironment.body)));
    expect(await hb.send()).toMatchObject({ sent: true, ignored: true, ending: [] });
    expect(lines).toEqual([]);
  });

  it('--json prints the result object (also when something went wrong), and nothing for a skip without a message', async () => {
    await install('@vendor/sub', 'subscription_install');
    await link();
    const ok = make(answering(() => json(200, R.production.body)), { json: true });
    await ok.hb.send();
    expect(ok.jsons).toHaveLength(1);
    expect(ok.jsons[0]).toMatchObject({ heartbeat: { sent: true, ending: [{ packageId: '@vendor/omitted' }] } });

    const down = make(jest.fn(async () => { throw new Error('x'); }), { json: true });
    await down.hb.send();
    expect(down.jsons[0]).toMatchObject({ heartbeat: { sent: false, reason: 'marketplace_unavailable' } });

    const staging = make(jest.fn(), { json: true, env: 'staging' });
    await staging.hb.send();
    expect(staging.jsons).toEqual([]);
  });

  it('--quiet keeps only the warnings when the default output is used', async () => {
    const { Logger } = jest.requireMock('../../logger') as { Logger: Record<string, jest.Mock> };
    Object.values(Logger).forEach((m) => m.mockClear());
    await install('@vendor/sub', 'subscription_install');
    await link();
    const quietHb = new DeployHeartbeat({ env: 'production', root, quiet: true, resolveToken: async () => 'tok', fetchImpl: asFetch(answering(() => json(200, R.production.body))) });
    // The real Logger silences warn and important under --quiet (found live), so the warning must reach stderr directly.
    const stderr = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
    try {
      await quietHb.send();
      // The summary goes to Logger.info (a no-op under quiet); the failed-package warning must still be shown.
      expect(stderr).toHaveBeenCalledWith(expect.stringContaining('WARN: The marketplace could not update'));
    } finally {
      stderr.mockRestore();
    }
    expect(Logger.warn).not.toHaveBeenCalled();
  });
});

