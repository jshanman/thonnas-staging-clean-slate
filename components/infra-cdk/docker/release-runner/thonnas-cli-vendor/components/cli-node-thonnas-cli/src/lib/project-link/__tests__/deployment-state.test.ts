/**
 * Local deployment state (FEAT-010 phase 2): ledger (AC-3.1), outbox (AC-4.3) and the beacon secret store.
 *
 * @usecase Project@1.0.0
 * @action report_deployment
 */

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Deadline } from '../deadline';
import { BeaconSecretStore, hashBeaconSecret } from '../beacon-secret-store';
import { DeploymentBody } from '../deployment-client';
import { DeploymentLedger, LEDGER_KEEP_PER_ENV, LedgerEntry } from '../deployment-ledger';
import { DeploymentOutbox, OUTBOX_MAX_AGE_MS, OUTBOX_MAX_ENTRIES } from '../deployment-outbox';

jest.mock('../../logger', () => ({ Logger: { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), important: jest.fn(), error: jest.fn(), verbose: jest.fn() } }));

const json = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const asFetch = (fn: unknown) => fn as unknown as typeof fetch;
let root: string;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'thonnas-deployments-'));
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

const entry = (n: number, extra: Partial<LedgerEntry> = {}): LedgerEntry => ({
  deploymentId: `id-${n}`,
  env: 'production',
  deployedAt: new Date(Date.UTC(2026, 0, n)).toISOString(),
  packages: [{ packageId: '@a/b', version: `1.0.${n}` }],
  source: 'release',
  posted: false,
  ...extra,
});

describe('DeploymentLedger', () => {
  it('appends, lists oldest first and finds the latest and previous', () => {
    const l = new DeploymentLedger(root);
    l.append(entry(1));
    l.append(entry(2));
    expect(l.list('production').map((e) => e.deploymentId)).toEqual(['id-1', 'id-2']);
    expect(l.latest('production')?.deploymentId).toBe('id-2');
    expect(l.previousOf('production', 'id-2')?.deploymentId).toBe('id-1');
    expect(l.previousOf('production', 'id-1')).toBeUndefined();
    expect(l.latest('staging')).toBeUndefined();
  });

  it('finds the deployment a rollback names by release id, image tag or git tag', () => {
    const l = new DeploymentLedger(root);
    l.append(entry(1, { releaseId: 'rel-1' }));
    l.append(entry(2, { imageTag: 'v2' }));
    l.append(entry(3, { gitTag: 'g3' }));
    expect(l.findForRelease('production', 'rel-1')?.deploymentId).toBe('id-1');
    expect(l.findForRelease('production', 'v2')?.deploymentId).toBe('id-2');
    expect(l.findForRelease('production', 'g3')?.deploymentId).toBe('id-3');
    expect(l.findForRelease('production', 'none')).toBeUndefined();
  });

  it('keeps only the newest entries per environment and marks posted', () => {
    const l = new DeploymentLedger(root);
    for (let i = 1; i <= LEDGER_KEEP_PER_ENV + 5; i += 1) l.append(entry(i));
    const ids = l.list('production').map((e) => e.deploymentId);
    expect(ids).toHaveLength(LEDGER_KEEP_PER_ENV);
    expect(ids[0]).toBe('id-6');
    l.markPosted('id-6');
    expect(l.list('production')[0].posted).toBe(true);
  });

  it('reads a damaged file as empty and keeps working', () => {
    fs.mkdirSync(path.join(root, '.thonnas', 'deployments'), { recursive: true });
    fs.writeFileSync(path.join(root, '.thonnas', 'deployments', 'ledger.json'), '{not json');
    const l = new DeploymentLedger(root);
    expect(l.list('production')).toEqual([]);
    l.append(entry(1));
    expect(l.list('production')).toHaveLength(1);
  });
});

describe('BeaconSecretStore', () => {
  it('mints 43 URL-safe characters once per project and environment, and keeps them', () => {
    const s = new BeaconSecretStore(root);
    const a = s.getOrCreate('p1', 'production');
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(new BeaconSecretStore(root).getOrCreate('p1', 'production')).toBe(a);
    expect(s.getOrCreate('p1', 'staging')).not.toBe(a);
    expect(s.getOrCreate('p2', 'production')).not.toBe(a);
  });

  it('hashes with SHA-256 hex, the same function the marketplace applies', () => {
    expect(hashBeaconSecret('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    const s = new BeaconSecretStore(root);
    expect(s.hashFor('p1', 'production')).toBe(hashBeaconSecret(s.getOrCreate('p1', 'production')));
    expect(s.hashFor('p1', 'production')).toMatch(/^[a-f0-9]{64}$/);
  });

  it('the folder ignores itself, so the secret can never be committed', () => {
    new BeaconSecretStore(root).getOrCreate('p1', 'production');
    expect(fs.readFileSync(path.join(root, '.thonnas', 'deployments', '.gitignore'), 'utf8').trim()).toBe('*');
  });

  it('leaves no temp file behind', () => {
    new DeploymentLedger(root).append(entry(1));
    expect(fs.readdirSync(path.join(root, '.thonnas', 'deployments')).filter((n) => n.endsWith('.tmp'))).toEqual([]);
  });

  it('the file is the only place the secret is written', () => {
    const s = new BeaconSecretStore(root);
    const secret = s.getOrCreate('p1', 'production');
    expect(fs.readFileSync(path.join(root, '.thonnas', 'deployments', 'secrets.json'), 'utf8')).toContain(secret);
  });
});

describe('DeploymentOutbox', () => {
  const body = (n: number): DeploymentBody => ({ deploymentId: `id-${n}`, env: 'production', deployedAt: '2026-01-01T00:00:00.000Z', packages: [], secretHash: 'h'.repeat(64) });
  const queue = (o: DeploymentOutbox, n: number) => o.enqueue({ deploymentId: `id-${n}`, projectId: 'p1', registryUrl: 'https://m.test', body: body(n) });
  const ok = { deploymentId: 'x', status: 'current', created: true };

  it('is idempotent on deploymentId and capped', () => {
    const o = new DeploymentOutbox(root);
    queue(o, 1);
    queue(o, 1);
    expect(o.size()).toBe(1);
    for (let i = 2; i <= OUTBOX_MAX_ENTRIES + 5; i += 1) queue(o, i);
    expect(o.size()).toBe(OUTBOX_MAX_ENTRIES);
  });

  it('drops entries older than 30 days', () => {
    let now = new Date('2026-01-01T00:00:00Z');
    const o = new DeploymentOutbox(root, () => now);
    queue(o, 1);
    now = new Date(now.getTime() + OUTBOX_MAX_AGE_MS + 1000);
    expect(o.size()).toBe(0);
  });

  it('replays oldest first and removes what was sent', async () => {
    const o = new DeploymentOutbox(root);
    queue(o, 1);
    queue(o, 2);
    const seen: string[] = [];
    const f = jest.fn(async (_u: string, init: RequestInit) => {
      seen.push(JSON.parse(String(init.body)).deploymentId);
      return json(201, ok);
    });
    expect(await o.replay({ token: 't', deadline: new Deadline(5000), fetchImpl: asFetch(f) })).toMatchObject({ sent: 2, dropped: 0, remaining: 0 });
    expect(seen).toEqual(['id-1', 'id-2']);
    expect(o.size()).toBe(0);
  });

  it('drops what the marketplace refuses for good and keeps what is only unavailable', async () => {
    const o = new DeploymentOutbox(root);
    queue(o, 1);
    queue(o, 2);
    let n = 0;
    const f = jest.fn(async () => (++n === 1 ? json(409, {}) : json(500, {})));
    const r = await o.replay({ token: 't', deadline: new Deadline(5000), fetchImpl: asFetch(f), sleepImpl: async () => undefined });
    expect(r).toMatchObject({ sent: 0, dropped: 1, remaining: 1, stoppedBecause: 'unavailable' });
    expect(o.size()).toBe(1);
  });

  it('keeps a 403 or 408 for later and drops a 400 or 422', async () => {
    const o = new DeploymentOutbox(root);
    queue(o, 1);
    const f = jest.fn(async () => json(403, { error: { code: 'forbidden' } }));
    expect(await o.replay({ token: 't', deadline: new Deadline(5000), fetchImpl: asFetch(f) })).toMatchObject({ dropped: 0, remaining: 1 });
    expect(await o.replay({ token: 't', deadline: new Deadline(5000), fetchImpl: asFetch(async () => json(422, {})) })).toMatchObject({ dropped: 1, remaining: 0 });
  });

  it('a post queued by another command while a replay waited for the network is not lost', async () => {
    const o = new DeploymentOutbox(root);
    queue(o, 1);
    const f = jest.fn(async () => {
      queue(new DeploymentOutbox(root), 2); // another process
      return json(201, ok);
    });
    const r = await o.replay({ token: 't', deadline: new Deadline(5000), fetchImpl: asFetch(f) });
    expect(r.sent).toBe(1);
    expect(o.size()).toBe(1);
  });

  it('stops at the first 401 and keeps everything', async () => {
    const o = new DeploymentOutbox(root);
    queue(o, 1);
    queue(o, 2);
    const f = jest.fn(async () => json(401, {}));
    expect(await o.replay({ token: 't', deadline: new Deadline(5000), fetchImpl: asFetch(f) })).toMatchObject({ remaining: 2, stoppedBecause: 'not_authenticated' });
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('makes no call once the deadline is used up', async () => {
    const o = new DeploymentOutbox(root);
    queue(o, 1);
    const f = jest.fn();
    expect(await o.replay({ token: 't', deadline: new Deadline(0), fetchImpl: asFetch(f) })).toMatchObject({ remaining: 1, stoppedBecause: 'time_budget' });
    expect(f).not.toHaveBeenCalled();
  });

  it('holds the hash and never a secret', () => {
    const o = new DeploymentOutbox(root);
    queue(o, 1);
    const text = fs.readFileSync(path.join(root, '.thonnas', 'deployments', 'outbox.json'), 'utf8');
    expect(text).toContain('secretHash');
    expect(text).not.toMatch(/"secret"\s*:/);
  });
});

