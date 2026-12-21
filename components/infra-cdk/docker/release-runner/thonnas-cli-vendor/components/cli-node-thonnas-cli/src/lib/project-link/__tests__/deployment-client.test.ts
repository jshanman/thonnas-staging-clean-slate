/**
 * Deployment client (FEAT-010 phase 2, AC-1.1, AC-1.2, AC-4.1): every answer of the shared contract fixture, the bounded retry and the
 * shared time budget.
 *
 * @usecase Project@1.0.0
 * @action report_deployment
 */

import contract from '../../../../test/fixtures/contracts/deployment.contract.json';
import { Deadline } from '../deadline';
import { DeploymentBody, postDeployment, RETRY_WAITS_MS } from '../deployment-client';

const REGISTRY = 'https://market.example.test';
const PROJECT_ID = 'd'.repeat(24);
const json = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const asFetch = (fn: unknown) => fn as unknown as typeof fetch;
const BODY = contract.deployments.new.request as DeploymentBody;

describe('postDeployment', () => {
  const sleeps: number[] = [];
  const sleepImpl = async (ms: number) => {
    sleeps.push(ms);
  };
  beforeEach(() => {
    sleeps.length = 0;
  });
  const post = (f: unknown, extra: Record<string, unknown> = {}) =>
    postDeployment({ registryUrl: `${REGISTRY}/`, projectId: PROJECT_ID, token: 'tok', body: BODY, deadline: new Deadline(7000), fetchImpl: asFetch(f), sleepImpl, ...extra });

  it('posts the body with the bearer token to the project route', async () => {
    const f = jest.fn(async () => json(201, contract.deployments.new.response));
    await post(f);
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`${REGISTRY}/api/v1/projects/${PROJECT_ID}/deployments`);
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual(BODY);
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer tok');
    expect(init.signal).toBeDefined();
  });

  it('reads the contract answers: new, repeat, other environment', async () => {
    expect(await post(async () => json(201, contract.deployments.new.response))).toEqual({ kind: 'recorded', deploymentId: contract.ids.a, status: 'current', created: true });
    expect(await post(async () => json(200, contract.deployments.repeat.response))).toMatchObject({ kind: 'recorded', created: false });
    expect(await post(async () => json(200, contract.deployments.other_env.response))).toEqual({ kind: 'ignored', env: 'staging' });
  });

  it('maps 401, 404, 409, 400 and 413 without retrying', async () => {
    for (const [status, kind] of [[401, 'not_authenticated'], [404, 'project_not_found'], [409, 'conflict']] as const) {
      const f = jest.fn(async () => json(status, { error: { code: status === 404 ? 'project_not_found' : 'x' } }));
      expect(await post(f)).toEqual({ kind });
      expect(f).toHaveBeenCalledTimes(1);
    }
    for (const status of [400, 413]) {
      const f = jest.fn(async () => json(status, { error: { code: 'invalid_deployment', message: 'bad' } }));
      expect(await post(f)).toEqual({ kind: 'rejected', status, code: 'invalid_deployment', message: 'bad' });
      expect(f).toHaveBeenCalledTimes(1);
    }
  });

  it('a bare 404 (an older server, a proxy) is kept for later, not read as an unknown project', async () => {
    const f = jest.fn(async () => json(404, { message: 'Cannot POST' }));
    expect(await post(f)).toMatchObject({ kind: 'unavailable', status: 404 });
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('retries a 500 twice with the documented waits, then gives up as unavailable', async () => {
    const f = jest.fn(async () => json(500, { error: { message: 'boom' } }));
    expect(await post(f)).toEqual({ kind: 'unavailable', reason: 'boom', status: 500 });
    expect(f).toHaveBeenCalledTimes(3);
    expect(sleeps).toEqual([...RETRY_WAITS_MS]);
  });

  it('retries a network error and succeeds when a later attempt works', async () => {
    let n = 0;
    const f = jest.fn(async () => {
      n += 1;
      if (n === 1) throw Object.assign(new Error('x'), { cause: { code: 'ECONNREFUSED' } });
      return json(201, contract.deployments.new.response);
    });
    expect(await post(f)).toMatchObject({ kind: 'recorded' });
    expect(f).toHaveBeenCalledTimes(2);
  });

  it('does not read a malformed success answer as success and does not retry it', async () => {
    const f = jest.fn(async () => json(200, { hello: 'world' }));
    expect(await post(f)).toMatchObject({ kind: 'unavailable', status: 200 });
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('stops retrying when the shared deadline is used up', async () => {
    let t = 0;
    const deadline = new Deadline(1000, () => t);
    const f = jest.fn(async () => {
      t += 2000;
      throw new Error('slow');
    });
    expect(await post(f, { deadline })).toMatchObject({ kind: 'unavailable' });
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('makes no call at all with an expired deadline', async () => {
    const f = jest.fn();
    expect(await post(f, { deadline: new Deadline(0) })).toMatchObject({ kind: 'unavailable' });
    expect(f).not.toHaveBeenCalled();
  });

  it('never puts the token into the outcome', async () => {
    const out = await post(async () => json(500, { error: { message: 'x' } }));
    expect(JSON.stringify(out)).not.toContain('tok');
  });
});

