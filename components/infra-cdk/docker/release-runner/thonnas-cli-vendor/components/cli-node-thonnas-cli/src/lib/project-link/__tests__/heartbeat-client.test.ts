/**
 * The deploy heartbeat client (FEAT-003 phase 5b, AC-53.1, AC-53.5). The answers come from the shared contract fixture, so a change of
 * the server contract fails here.
 *
 * @usecase Project@1.0.0
 * @action send_heartbeat
 */

import contract from '../../../../test/fixtures/contracts/heartbeat.contract.json';
import { HeartbeatOutcome, sendHeartbeat } from '../heartbeat-client';

const REGISTRY = 'https://market.example.test';
const PROJECT_ID = 'd'.repeat(24);
const R = contract.responses;
const J = contract.rejections;
const json = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const asFetch = (fn: unknown) => fn as unknown as typeof fetch;
const PACKAGES = [{ packageId: '@vendor/a', version: '1.0.0' }];

describe('sendHeartbeat (the contract fixture)', () => {
  const send = (res: Response | (() => Response), extra: Record<string, unknown> = {}): Promise<HeartbeatOutcome> =>
    sendHeartbeat({ registryUrl: REGISTRY, projectId: PROJECT_ID, token: 't', env: 'production', packages: PACKAGES, fetchImpl: asFetch(async () => (typeof res === 'function' ? res() : res)), ...extra });

  it('posts the environment and the packages with the bearer token to the project route', async () => {
    const f = jest.fn(async () => json(200, R.production.body));
    await sendHeartbeat({ registryUrl: `${REGISTRY}/`, projectId: PROJECT_ID, token: 'tok', env: 'production', packages: PACKAGES, fetchImpl: asFetch(f) });
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`${REGISTRY}/api/v1/projects/${PROJECT_ID}/heartbeats`);
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual({ env: 'production', packages: [{ packageId: '@vendor/a', version: '1.0.0' }] });
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer tok');
    expect(init.signal).toBeDefined();
  });

  it('sends the request shape the contract documents', () => {
    expect(contract.request.body).toEqual({ env: 'production', packages: [{ packageId: '@vendor/pkg', version: '1.2.3' }] });
  });

  it('reads the production answer: ending with its date, reactivated, unchanged and failed', async () => {
    expect(await send(json(200, R.production.body))).toEqual({
      kind: 'recorded',
      env: 'production',
      results: [
        { packageId: '@vendor/omitted', action: 'ending', endsAt: '2026-12-01T00:00:00.000Z' },
        { packageId: '@vendor/listed-again', action: 'reactivated' },
        { packageId: '@vendor/already-ended', action: 'unchanged' },
        { packageId: '@vendor/unreachable', action: 'failed' },
      ],
    });
  });

  it('reads the other-environment answer as ignored', async () => {
    expect(await send(json(200, R.otherEnvironment.body))).toEqual({ kind: 'ignored', env: 'staging' });
  });

  it('ignores fields it does not know and skips a result with an unknown action', async () => {
    const body = { ...R.production.body, extra: 1, results: [{ packageId: '@v/a', action: 'reactivated', more: true }, { packageId: '@v/b', action: 'teleported' }] };
    expect(await send(json(200, body))).toEqual({ kind: 'recorded', env: 'production', results: [{ packageId: '@v/a', action: 'reactivated' }] });
  });

  it('maps the rejections of the contract to typed failures', async () => {
    const withCode = (spec: { status: number; code: string }) => json(spec.status, { error: { code: spec.code, message: 'm' } });
    expect(await send(withCode(J.emptyProductionManifest))).toEqual({ kind: 'invalid_manifest', code: 'empty_manifest', message: 'm' });
    expect(await send(withCode(J.invalidEnv))).toMatchObject({ kind: 'invalid_manifest', code: 'invalid_env' });
    expect(await send(withCode(J.duplicatePackage))).toMatchObject({ kind: 'invalid_manifest', code: 'duplicate_package' });
    expect(await send(withCode(J.tooManyPackages))).toEqual({ kind: 'too_many_packages', message: 'm' });
    expect(await send(json(401, { message: 'Unauthorized' }))).toEqual({ kind: 'not_authenticated' });
    expect(await send(json(404, {}))).toEqual({ kind: 'project_not_found' });
  });

  it('a 400 without a code is still an invalid manifest', async () => {
    expect(await send(json(400, {}))).toEqual({ kind: 'invalid_manifest', code: 'invalid_manifest', message: undefined });
  });

  it('never reads a malformed answer as success', async () => {
    const bad = [
      {},
      { recorded: true },
      { ...R.production.body, recorded: false },
      { ...R.production.body, ignored: 'no' },
      { ...R.production.body, env: 3 },
      { ...R.production.body, results: 'none' },
      { ...R.production.body, results: [{ action: 'ending', endsAt: '2026-12-01T00:00:00.000Z' }] },
      { ...R.production.body, results: [{ packageId: '@v/a', action: 'ending' }] },
      { ...R.production.body, results: [{ packageId: '@v/a', action: 'ending', endsAt: 'not a date' }] },
    ];
    for (const body of bad) expect((await send(json(200, body))).kind).toBe('unavailable');
    expect((await send(new Response('<html>', { status: 200 }))).kind).toBe('unavailable');
  });

  it('reports a server error and an unreachable marketplace as unavailable, with the status or the reason', async () => {
    expect(await send(json(500, { error: { message: 'boom' } }))).toEqual({ kind: 'unavailable', reason: 'boom', status: 500 });
    expect(await send(json(503, 'down'))).toEqual({ kind: 'unavailable', reason: 'HTTP 503', status: 503 });
    const refused = jest.fn(async () => {
      throw Object.assign(new Error('fetch failed'), { cause: { code: 'ECONNREFUSED' } });
    });
    expect(await sendHeartbeat({ registryUrl: REGISTRY, projectId: PROJECT_ID, token: 't', env: 'production', packages: PACKAGES, fetchImpl: asFetch(refused) })).toEqual({ kind: 'unavailable', reason: 'ECONNREFUSED' });
  });

  it('times out (the default is 10 s and the request carries an abort signal)', async () => {
    const hang = (_url: string, init: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'TimeoutError' })));
      });
    const started = Date.now();
    const outcome = await sendHeartbeat({ registryUrl: REGISTRY, projectId: PROJECT_ID, token: 't', env: 'production', packages: PACKAGES, fetchImpl: asFetch(hang), timeoutMs: 30 });
    expect(outcome).toEqual({ kind: 'unavailable', reason: 'timed out' });
    expect(Date.now() - started).toBeLessThan(5000);
  });
});

