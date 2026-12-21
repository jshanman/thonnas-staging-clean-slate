import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import {
  DeleteParameterCommand,
  PutParameterCommand,
} from '@aws-sdk/client-ssm';
import { DeleteStackCommand, DescribeStacksCommand } from '@aws-sdk/client-cloudformation';
import { DeleteObjectsCommand, ListObjectsV2Command, PutObjectCommand } from '@aws-sdk/client-s3';
import { InvokeCommand } from '@aws-sdk/client-lambda';
import { ListObjectVersionsCommand } from '@aws-sdk/client-s3';
import { createBeaconApp } from './app';
import { beaconChildEnv, buildBeaconCdkArgs } from './cdk-runner';
import { beaconBucketName } from './names';
import { NOT_PROVISIONED_MESSAGE, deprovisionBeacon, dryRunProvision, provisionBeacon, readManifestFile, triggerBeacon, type BeaconDeps, type BeaconOptions } from './provision';

jest.setTimeout(180000);
const SENTINEL = 'SENTINEL-beacon-secret-9f8e7d6c';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'beacon-prov-'));
const handlerDir = path.join(tmp, 'handler');
fs.mkdirSync(handlerDir);
fs.writeFileSync(path.join(handlerDir, 'index.js'), 'exports.handler=async()=>({})');

const base: BeaconOptions = {
  env: 'production',
  projectRoot: tmp,
  project: 'shop',
  probeStacks: ['ShopProductionApi'],
  region: 'us-east-2',
  accountId: '123456789012',
  secret: SENTINEL,
  handlerDir,
};

type Cmd = { constructor: { name: string }; input: any };
function fakes(stackState: 'present' | 'absent' = 'present') {
  const calls: Cmd[] = [];
  let present = stackState === 'present';
  const missing = Object.assign(new Error('Stack with id X does not exist'), { name: 'ValidationError' });
  const deps = {
    ssm: { send: jest.fn(async (c: Cmd) => { calls.push(c); if (c instanceof DeleteParameterCommand && !present && stackState === 'absent') throw Object.assign(new Error('nf'), { name: 'ParameterNotFound' }); return {}; }) },
    s3: { send: jest.fn(async (c: Cmd) => { calls.push(c); if (c instanceof ListObjectsV2Command) return { Contents: [{ Key: 'state.json' }], IsTruncated: false }; return {}; }) },
    cfn: { send: jest.fn(async (c: Cmd) => {
      calls.push(c);
      if (c instanceof DeleteStackCommand) { present = false; return {}; }
      if (c instanceof DescribeStacksCommand) { if (!present) throw missing; return { Stacks: [{ StackStatus: 'CREATE_COMPLETE' }] }; }
      return {};
    }) },
    lambda: { send: jest.fn(async (c: Cmd) => { calls.push(c); return { StatusCode: 200 }; }) },
    resolveAccount: jest.fn(async () => '123456789012'),
    runCdkDeploy: jest.fn(async () => { calls.push({ constructor: { name: 'CdkDeploy' }, input: {} }); }),
    sleep: async () => undefined,
    log: () => undefined,
  } as unknown as BeaconDeps & { ssm: { send: jest.Mock }; runCdkDeploy: jest.Mock };
  return { deps, calls };
}
const names = (calls: Cmd[]) => calls.map((c) => c.constructor.name);


const manifestFile = path.join(tmp, 'manifest.json');
fs.writeFileSync(manifestFile, JSON.stringify({ deployedAt: '2026-01-01T00:00:00.000Z', packages: [{ packageId: '@v/p', version: '1.0.0' }] }));
const deployArgs = { projectId: 'p1', deploymentId: 'dep-1', registryUrl: 'https://market.example.test', manifestFile };

describe('beacon provision (infra apply)', () => {
  beforeEach(() => { jest.clearAllMocks(); });

  it.each(['staging', 'beta', 'development'])('refuses env %s and touches nothing', async (env) => {
    const { deps, calls } = fakes();
    const out = path.join(tmp, `out-${env}`);
    await expect(provisionBeacon({ ...base, env }, deps)).rejects.toThrow(/production only/);
    await expect(provisionBeacon({ ...base, env, dryRun: true, out }, deps)).rejects.toThrow(/production only/);
    await expect(deprovisionBeacon({ ...base, env }, deps)).rejects.toThrow(/production only/);
    await expect(triggerBeacon({ ...base, env, ...deployArgs }, deps)).rejects.toThrow(/production only/);
    expect(calls).toEqual([]);
    expect(fs.existsSync(out)).toBe(false);
  });

  it('dry-run writes beacon.template.json with no AWS or planner call, no secret and no deployment data', async () => {
    const { deps, calls } = fakes();
    const out = path.join(tmp, 'dry');
    await provisionBeacon({ ...base, dryRun: true, out }, { ...deps, planStacks: jest.fn(async () => { throw new Error('planner called'); }) });
    expect(calls).toEqual([]);
    expect(deps.resolveAccount).not.toHaveBeenCalled();
    const text = fs.readFileSync(path.join(out, 'beacon.template.json'), 'utf8');
    expect(text).not.toContain(SENTINEL);
    for (const forbidden of ['BEACON_DEPLOYMENT_ID', 'BEACON_PROJECT_ID', 'BEACON_REGISTRY_URL', 'dep-1', 'market.example.test']) {
      expect(text).not.toContain(forbidden);
    }
    expect(text).toContain('BEACON_STATE_BUCKET');
    expect(text).toContain('state.json');
  });

  it('dry-run without --probe-stacks uses a placeholder name and is identical on repeat (one beacon)', async () => {
    const o1 = path.join(tmp, 'dry-placeholder');
    const o2 = path.join(tmp, 'dry-placeholder2');
    await dryRunProvision({ ...base, probeStacks: undefined, out: o1 });
    await dryRunProvision({ ...base, probeStacks: undefined, out: o2 });
    const t1 = fs.readFileSync(path.join(o1, 'beacon.template.json'), 'utf8');
    expect(t1).toContain('ShopProductionPlaceholder');
    expect(t1).toBe(fs.readFileSync(path.join(o2, 'beacon.template.json'), 'utf8'));
    expect(Object.values<any>(JSON.parse(t1).Resources).filter((r) => r.Type === 'AWS::Lambda::Function')).toHaveLength(1);
  });

  it('real provision: secret to SSM, then the stack; no manifest upload, no invoke', async () => {
    const { deps, calls } = fakes();
    await provisionBeacon(base, deps);
    expect(names(calls)).toEqual(['PutParameterCommand', 'CdkDeploy']);
    const put = calls[0] as unknown as PutParameterCommand;
    expect(put.input).toMatchObject({ Name: '/thonnas/shop/production/beacon/secret', Type: 'SecureString', Value: SENTINEL, Overwrite: true });
    expect(JSON.stringify(deps.runCdkDeploy.mock.calls[0][0])).not.toContain(SENTINEL);
  });

  it('is idempotent: a second run repeats the same calls', async () => {
    const { deps, calls } = fakes();
    await provisionBeacon(base, deps);
    await provisionBeacon(base, deps);
    expect(names(calls)).toEqual(['PutParameterCommand', 'CdkDeploy', 'PutParameterCommand', 'CdkDeploy']);
  });

  it('requires the secret env, takes stacks from the planner when --probe-stacks is absent', async () => {
    const { deps } = fakes();
    await expect(provisionBeacon({ ...base, secret: undefined }, deps)).rejects.toThrow(/THONNAS_BEACON_SECRET/);
    const planStacks = jest.fn(async () => ['PlannedA', 'PlannedB']);
    await provisionBeacon({ ...base, probeStacks: undefined }, { ...deps, planStacks });
    expect((deps.runCdkDeploy.mock.calls[0][0] as any).config.probeStacks).toEqual(['PlannedA', 'PlannedB']);
    await expect(provisionBeacon({ ...base, probeStacks: undefined }, { ...deps, planStacks: async () => [] })).rejects.toThrow(/No stacks to probe/);
  });

  it('error messages never contain the secret', async () => {
    const { deps } = fakes();
    deps.ssm.send.mockImplementation(async () => { throw new Error('ssm down'); });
    const err = await provisionBeacon(base, deps).catch((e: Error) => e);
    expect(String((err as Error).message)).not.toContain(SENTINEL);
  });

  it('cdk args are exclusive for the beacon stack and the child env drops the secret', () => {
    const args = buildBeaconCdkArgs('ShopProductionBeacon', path.join(tmp, 'o'), tmp);
    expect(args.slice(0, 2)).toEqual(['deploy', 'ShopProductionBeacon']);
    expect(args).toContain('--exclusively');
    expect(args.join(' ')).toContain('app-main.js');
    const env = beaconChildEnv({ THONNAS_BEACON_SECRET: SENTINEL, X: '1' }, { project: 'a' } as any, 'o');
    expect(env.THONNAS_BEACON_SECRET).toBeUndefined();
    expect(JSON.stringify(env)).not.toContain(SENTINEL);
  });

  it('readManifestFile accepts both shapes', async () => {
    const f1 = path.join(tmp, 'a.json');
    fs.writeFileSync(f1, JSON.stringify({ deployedAt: 'T', packages: [] }));
    expect(await readManifestFile(f1)).toEqual({ deployedAt: 'T', packages: [] });
    fs.writeFileSync(f1, JSON.stringify([{ packageId: 'a', version: '1' }]));
    expect((await readManifestFile(f1)).packages).toHaveLength(1);
    fs.writeFileSync(f1, '{"x":1}');
    await expect(readManifestFile(f1)).rejects.toThrow();
  });

  it('rejects plain http registry URLs except loopback (trigger)', async () => {
    const { deps } = fakes();
    await expect(triggerBeacon({ ...base, ...deployArgs, registryUrl: 'http://market.example.test' }, deps)).rejects.toThrow(/https/);
    const out = path.join(tmp, 'loop');
    await triggerBeacon({ ...base, ...deployArgs, registryUrl: 'http://127.0.0.1:3000', dryRun: true, out }, deps);
    expect(fs.existsSync(path.join(out, 'beacon.state.json'))).toBe(true);
  });

  it('dry run and real provision synthesize the same template for the same inputs', async () => {
    const out = path.join(tmp, 'same');
    await dryRunProvision({ ...base, out });
    const dry = JSON.parse(fs.readFileSync(path.join(out, 'beacon.template.json'), 'utf8'));
    const { deps } = fakes();
    await provisionBeacon(base, deps);
    const config = (deps.runCdkDeploy.mock.calls[0][0] as any).config;
    const outdir = fs.mkdtempSync(path.join(os.tmpdir(), 'same-'));
    const { app, stackName } = createBeaconApp(config, outdir);
    expect(app.synth().getStackByName(stackName).template).toEqual(dry);
  });
});

describe('beacon trigger (release)', () => {
  it('writes state.json THEN invokes; refreshes the secret first; the state holds no secret', async () => {
    const { deps, calls } = fakes('present');
    await triggerBeacon({ ...base, ...deployArgs }, deps);
    expect(names(calls).filter((n) => n !== 'DescribeStacksCommand')).toEqual(['PutParameterCommand', 'PutObjectCommand', 'InvokeCommand']);
    const put = calls.find((c) => c instanceof PutObjectCommand) as unknown as PutObjectCommand;
    expect(put.input.Key).toBe('state.json');
    expect(put.input.Bucket).toBe(beaconBucketName('shop', 'production', '123456789012', 'us-east-2'));
    const state = JSON.parse(String(put.input.Body));
    expect(state).toEqual({
      projectId: 'p1', env: 'production', deploymentId: 'dep-1', registryUrl: 'https://market.example.test',
      deployedAt: '2026-01-01T00:00:00.000Z', packages: [{ packageId: '@v/p', version: '1.0.0' }],
    });
    expect(String(put.input.Body)).not.toContain(SENTINEL);
  });

  it('without a secret env it does not touch SSM', async () => {
    const { deps, calls } = fakes('present');
    await triggerBeacon({ ...base, ...deployArgs, secret: undefined }, deps);
    expect(names(calls)).not.toContain('PutParameterCommand');
  });

  it('without deployment args it only invokes (state unchanged)', async () => {
    const { deps, calls } = fakes('present');
    await triggerBeacon({ ...base, secret: undefined }, deps);
    expect(names(calls).filter((n) => n !== 'DescribeStacksCommand')).toEqual(['InvokeCommand']);
  });

  it.each([
    ['projectId'], ['deploymentId'], ['registryUrl'], ['manifestFile'],
  ])('fails when only %s is missing from the four deployment args', async (missing) => {
    const { deps, calls } = fakes('present');
    await expect(triggerBeacon({ ...base, ...deployArgs, [missing]: undefined }, deps)).rejects.toThrow(/together/);
    expect(calls).toEqual([]);
  });

  it('rejects an unsafe deployment id', async () => {
    const { deps } = fakes('present');
    await expect(triggerBeacon({ ...base, ...deployArgs, deploymentId: '../x' }, deps)).rejects.toThrow(/unsupported/);
  });

  it('fails with a clear message when the beacon stack does not exist and writes nothing', async () => {
    const { deps, calls } = fakes('absent');
    await expect(triggerBeacon({ ...base, ...deployArgs }, deps)).rejects.toThrow(NOT_PROVISIONED_MESSAGE);
    expect(names(calls)).toEqual(['DescribeStacksCommand']);
  });

  it('a function error fails the trigger', async () => {
    const { deps } = fakes('present');
    deps.lambda.send = jest.fn(async () => ({ StatusCode: 200, FunctionError: 'Unhandled' })) as any;
    await expect(triggerBeacon(base, deps)).rejects.toThrow(/error/);
  });

  it('--dry-run with deployment args and --out writes beacon.state.json only (no AWS, no secret)', async () => {
    const { deps, calls } = fakes('present');
    const out = path.join(tmp, 'state-dry');
    await triggerBeacon({ ...base, ...deployArgs, dryRun: true, out }, deps);
    expect(calls).toEqual([]);
    expect(fs.readdirSync(out)).toEqual(['beacon.state.json']);
    const text = fs.readFileSync(path.join(out, 'beacon.state.json'), 'utf8');
    expect(JSON.parse(text).deploymentId).toBe('dep-1');
    expect(text).not.toContain(SENTINEL);
  });

  it('--dry-run without --out or without args only logs', async () => {
    const { deps, calls } = fakes('present');
    const logs: string[] = [];
    deps.log = (m: string) => logs.push(m);
    await triggerBeacon({ ...base, ...deployArgs, dryRun: true }, deps);
    await triggerBeacon({ ...base, dryRun: true, out: path.join(tmp, 'never') }, deps);
    expect(calls).toEqual([]);
    expect(logs).toHaveLength(2);
    expect(fs.existsSync(path.join(tmp, 'never'))).toBe(false);
  });

  it('--local runs the handler in-process', async () => {
    const { deps, calls } = fakes();
    const post = jest.fn(async () => ({ status: 200, body: { status: 'renewed' } }));
    const result = await triggerBeacon({ ...base, ...deployArgs, local: true }, deps, {
      probe: async () => true, post, now: () => new Date(0), getSecret: async () => SENTINEL,
      env: { BEACON_PROJECT_ID: 'p1', BEACON_ENV: 'production', BEACON_DEPLOYMENT_ID: 'dep-1', BEACON_REGISTRY_URL: 'https://m.test' },
    });
    expect(result).toEqual({ pings: 1, answer: 'renewed' });
    expect(calls).toEqual([]);
    await expect(triggerBeacon({ ...base, local: true }, deps)).rejects.toThrow(/deployment arguments/);
  });
});

describe('beacon deprovision', () => {
  it('empties the bucket (including state.json), deletes the stack, then the parameter', async () => {
    const { deps, calls } = fakes('present');
    await deprovisionBeacon(base, deps);
    expect(names(calls).filter((n) => n !== 'DescribeStacksCommand')).toEqual([
      'ListObjectsV2Command', 'DeleteObjectsCommand', 'ListObjectVersionsCommand', 'DeleteStackCommand', 'DeleteParameterCommand',
    ]);
    const del = calls.find((c) => c instanceof DeleteObjectsCommand) as unknown as DeleteObjectsCommand;
    expect(del.input.Bucket).toBe(beaconBucketName('shop', 'production', '123456789012', 'us-east-2'));
    expect(del.input.Delete?.Objects).toEqual([{ Key: 'state.json' }]);
  });

  it('is a no-op when absent (parameter not found tolerated) and names the region', async () => {
    const { deps, calls } = fakes('absent');
    const logs: string[] = [];
    deps.log = (m: string) => logs.push(m);
    await expect(deprovisionBeacon({ ...base, region: 'eu-west-1' }, deps)).resolves.toBeUndefined();
    expect(names(calls)).not.toContain('DeleteStackCommand');
    expect(names(calls)).not.toContain('DeleteObjectsCommand');
    expect(logs.join('\n')).toContain('eu-west-1');
  });

  it('dry run changes nothing', async () => {
    const { deps, calls } = fakes();
    await deprovisionBeacon({ ...base, dryRun: true }, deps);
    expect(calls).toEqual([]);
  });

  it('fails (no stack delete) when DeleteObjects reports errors', async () => {
    const { deps, calls } = fakes('present');
    deps.s3.send = jest.fn(async (c: Cmd) => {
      calls.push(c);
      if (c instanceof ListObjectsV2Command) return { Contents: [{ Key: 'a' }], IsTruncated: false };
      if (c instanceof DeleteObjectsCommand) return { Errors: [{ Key: 'a', Code: 'AccessDenied' }] };
      return {};
    }) as any;
    await expect(deprovisionBeacon(base, deps)).rejects.toThrow(/AccessDenied/);
    expect(names(calls)).not.toContain('DeleteStackCommand');
    expect(names(calls)).not.toContain('DeleteParameterCommand');
  });

  it('also deletes object versions and delete markers', async () => {
    const { deps, calls } = fakes('present');
    deps.s3.send = jest.fn(async (c: Cmd) => {
      calls.push(c);
      if (c instanceof ListObjectVersionsCommand) return { Versions: [{ Key: 'k', VersionId: 'v1' }], DeleteMarkers: [{ Key: 'k', VersionId: 'v2' }], IsTruncated: false };
      return {};
    }) as any;
    await deprovisionBeacon(base, deps);
    const del = calls.filter((c) => c instanceof DeleteObjectsCommand) as unknown as DeleteObjectsCommand[];
    expect(del[0].input.Delete?.Objects).toEqual([{ Key: 'k', VersionId: 'v1' }, { Key: 'k', VersionId: 'v2' }]);
  });
});

