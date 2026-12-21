import { describe, expect, it, jest } from '@jest/globals';
import { createHandler, type HandlerDeps, type PostRequest, type PostResponse } from './handler';
import { ProbeError, probeStacks } from './health-probe';
import { handler as lambdaHandler, runBeacon } from './lambda-entry';
import { parseBeaconState } from './state';

const SECRET = 'sentinel-secret-value-123';
const baseEnv = {
  BEACON_PROJECT_ID: 'p1',
  BEACON_ENV: 'production',
  BEACON_DEPLOYMENT_ID: 'dep-1',
  BEACON_REGISTRY_URL: 'https://market.example.test/',
};
const manifest = { deployedAt: '2026-01-01T00:00:00.000Z', packages: [{ packageId: '@v/p', version: '1.0.0' }] };

function make(overrides: Partial<HandlerDeps> = {}, answers: string[] = ['renewed']) {
  const requests: PostRequest[] = [];
  const logs: string[] = [];
  const post = async (req: PostRequest): Promise<PostResponse> => {
    requests.push(req);
    return { status: 200, body: { status: answers[Math.min(requests.length - 1, answers.length - 1)] } };
  };
  const deps: HandlerDeps = {
    probe: async () => true,
    post,
    now: () => new Date(0),
    env: baseEnv,
    getSecret: async () => SECRET,
    log: (m) => logs.push(m),
    timeoutMs: 50,
    ...overrides,
  };
  return { run: createHandler(deps), requests, logs };
}

describe('beacon handler', () => {
  it('sends exactly the contract body and the secret only in the Authorization header', async () => {
    const { run, requests, logs } = make();
    const result = await run();
    expect(result).toEqual({ pings: 1, answer: 'renewed' });
    expect(requests[0].url).toBe('https://market.example.test/api/v1/beacon/pings');
    expect(JSON.parse(requests[0].body)).toEqual({ projectId: 'p1', env: 'production', deploymentId: 'dep-1', healthy: true });
    expect(requests[0].headers.authorization).toBe(`Bearer ${SECRET}`);
    expect(requests[0].body).not.toContain(SECRET);
    expect(logs.join('\n')).not.toContain(SECRET);
  });

  it('reports unhealthy when every stack is gone', async () => {
    const { run, requests } = make({ probe: async () => false }, ['unhealthy']);
    await run();
    expect(JSON.parse(requests[0].body).healthy).toBe(false);
  });

  it('stays silent when the probe fails', async () => {
    const { run, requests } = make({ probe: async () => { throw new ProbeError('AccessDeniedException'); } });
    expect(await run()).toEqual({ pings: 0, silent: 'probe' });
    expect(requests).toHaveLength(0);
  });

  it('stays silent when the secret is unavailable or config incomplete', async () => {
    expect((await make({ getSecret: async () => { throw new Error('x'); } }).run()).silent).toBe('secret');
    expect((await make({ env: {} }).run()).silent).toBe('config');
  });

  it('heals after unknown_deployment with one re-send carrying the manifest', async () => {
    const readManifest = jest.fn(async () => manifest);
    const { run, requests } = make({ readManifest }, ['unknown_deployment', 'renewed']);
    expect(await run()).toEqual({ pings: 2, answer: 'renewed' });
    expect(JSON.parse(requests[0].body)).not.toHaveProperty('manifest');
    expect(JSON.parse(requests[1].body)).toEqual({ projectId: 'p1', env: 'production', deploymentId: 'dep-1', healthy: true, manifest });
    expect(readManifest).toHaveBeenCalledTimes(1);
  });

  it('never reads the manifest unless the answer is unknown_deployment', async () => {
    const readManifest = jest.fn(async () => manifest);
    await make({ readManifest }, ['renewed']).run();
    expect(readManifest).not.toHaveBeenCalled();
  });

  it('does not loop when the manifest is unavailable', async () => {
    const { run, requests } = make({ readManifest: async () => undefined }, ['unknown_deployment']);
    expect((await run()).pings).toBe(1);
    expect(requests).toHaveLength(1);
  });

  it('never throws when the marketplace throws or hangs', async () => {
    const thrown = make({ post: async () => { throw Object.assign(new Error(`boom ${SECRET}`), { name: 'FetchError' }); } });
    expect((await thrown.run()).silent).toBe('post');
    expect(thrown.logs.join('\n')).not.toContain(SECRET);
    const hung = make({ post: () => new Promise<PostResponse>(() => undefined) });
    expect((await hung.run()).silent).toBe('post');
  });

  it('falls back to env.BEACON_SECRET when no getSecret is given', async () => {
    const { run, requests } = make({ getSecret: undefined, env: { ...baseEnv, BEACON_SECRET: 'env-secret' } });
    await run();
    expect(requests[0].headers.authorization).toBe('Bearer env-secret');
  });
});

describe('handler registry URL and manifest key', () => {
  it('stays silent for a non-loopback http registry', async () => {
    const { run, requests } = make({ env: { ...baseEnv, BEACON_REGISTRY_URL: 'http://market.example.test' } });
    expect((await run()).silent).toBe('config');
    expect(requests).toHaveLength(0);
  });
  it('allows loopback http', async () => {
    const { run, requests } = make({ env: { ...baseEnv, BEACON_REGISTRY_URL: 'http://127.0.0.1:4000' } });
    await run();
    expect(requests[0].url).toBe('http://127.0.0.1:4000/api/v1/beacon/pings');
  });
  it('lambda-entry handler never throws and stays silent without state', async () => {
    const result = await lambdaHandler();
    expect(result.pings).toBe(0);
  });

  it('runBeacon is silent when state is absent and builds env + manifest from one state object otherwise', async () => {
    const silent = await runBeacon({}, async () => undefined);
    expect(silent).toEqual({ pings: 0, silent: 'state' });
    const state = { projectId: 'p9', env: 'production', deploymentId: 'dep-9', registryUrl: 'https://m.example.test', deployedAt: '2026-01-01T00:00:00.000Z', packages: [{ packageId: '@v/p', version: '1' }] };
    const requests: PostRequest[] = [];
    const answers = ['unknown_deployment', 'renewed'];
    const result = await runBeacon({}, async () => state, (env, overrides) => ({
      env, now: () => new Date(0), probe: async () => true, getSecret: async () => SECRET, timeoutMs: 50, ...overrides,
      post: async (r) => { requests.push(r); return { status: 200, body: { status: answers[requests.length - 1] } }; },
    }));
    expect(result).toEqual({ pings: 2, answer: 'renewed' });
    expect(JSON.parse(requests[0].body)).toEqual({ projectId: 'p9', env: 'production', deploymentId: 'dep-9', healthy: true });
    expect(JSON.parse(requests[1].body).manifest).toEqual({ deployedAt: state.deployedAt, packages: state.packages });
    expect(requests[0].url).toBe('https://m.example.test/api/v1/beacon/pings');
  });

  it('parseBeaconState rejects invalid state', () => {
    const ok = { projectId: 'p', env: 'production', deploymentId: 'd-1', registryUrl: 'https://m.test', deployedAt: 'T', packages: [] };
    expect(parseBeaconState(JSON.stringify(ok))).toEqual(ok);
    expect(parseBeaconState(undefined)).toBeUndefined();
    expect(parseBeaconState('not json')).toBeUndefined();
    expect(parseBeaconState(JSON.stringify({ ...ok, registryUrl: 'http://evil.test' }))).toBeUndefined();
    expect(parseBeaconState(JSON.stringify({ ...ok, deploymentId: '../x' }))).toBeUndefined();
    expect(parseBeaconState(JSON.stringify({ ...ok, packages: [{ packageId: 'a' }] }))).toBeUndefined();
    expect(parseBeaconState(JSON.stringify({ ...ok, projectId: undefined }))).toBeUndefined();
  });
});

describe('probeStacks', () => {
  const missing = Object.assign(new Error('Stack with id X does not exist'), { name: 'ValidationError' });
  it('is healthy when one stack is complete', async () => {
    expect(await probeStacks(['A', 'B'], async (n) => (n === 'A' ? undefined : { StackStatus: 'UPDATE_COMPLETE' }))).toBe(true);
  });
  it('is unhealthy when all are missing, deleted or rolled back', async () => {
    const statuses: Record<string, unknown> = { A: { StackStatus: 'DELETE_COMPLETE' }, B: { StackStatus: 'ROLLBACK_COMPLETE' } };
    expect(await probeStacks(['A', 'B', 'C'], async (n) => { if (n === 'C') throw missing; return statuses[n] as { StackStatus: string }; })).toBe(false);
  });
  it.each(['CREATE_FAILED', 'DELETE_COMPLETE', 'ROLLBACK_COMPLETE'])('%s counts as gone', async (status) => {
    expect(await probeStacks(['A'], async () => ({ StackStatus: status }))).toBe(false);
  });
  it.each(['UPDATE_COMPLETE', 'CREATE_COMPLETE', 'UPDATE_ROLLBACK_COMPLETE'])('%s is healthy', async (status) => {
    expect(await probeStacks(['A'], async () => ({ StackStatus: status }))).toBe(true);
  });
  it.each([
    'CREATE_IN_PROGRESS', 'UPDATE_IN_PROGRESS', 'UPDATE_COMPLETE_CLEANUP_IN_PROGRESS', 'UPDATE_ROLLBACK_IN_PROGRESS',
    'UPDATE_ROLLBACK_COMPLETE_CLEANUP_IN_PROGRESS', 'ROLLBACK_IN_PROGRESS', 'DELETE_IN_PROGRESS', 'REVIEW_IN_PROGRESS',
    'UPDATE_ROLLBACK_FAILED', 'ROLLBACK_FAILED', 'DELETE_FAILED',
  ])('%s is indeterminate (ProbeError, handler silent)', async (status) => {
    await expect(probeStacks(['A'], async () => ({ StackStatus: status }))).rejects.toBeInstanceOf(ProbeError);
  });
  it('a healthy stack wins over an indeterminate one; gone + indeterminate is indeterminate', async () => {
    expect(await probeStacks(['A', 'B'], async (n) => ({ StackStatus: n === 'A' ? 'UPDATE_IN_PROGRESS' : 'UPDATE_COMPLETE' }))).toBe(true);
    await expect(probeStacks(['A', 'B'], async (n) => ({ StackStatus: n === 'A' ? 'UPDATE_IN_PROGRESS' : 'DELETE_COMPLETE' }))).rejects.toBeInstanceOf(ProbeError);
  });
  it('the handler stays silent for an indeterminate stack', async () => {
    const { run, requests } = make({ probe: () => probeStacks(['A'], async () => ({ StackStatus: 'UPDATE_IN_PROGRESS' })) });
    expect((await run()).silent).toBe('probe');
    expect(requests).toHaveLength(0);
  });
  it.each(['AccessDenied', 'Throttling', 'NetworkingError'])('throws ProbeError on %s', async (name) => {
    await expect(probeStacks(['A'], async () => { throw Object.assign(new Error('x'), { name }); })).rejects.toBeInstanceOf(ProbeError);
  });
  it('throws when no stacks are configured', async () => {
    await expect(probeStacks([], async () => undefined)).rejects.toBeInstanceOf(ProbeError);
  });
});

