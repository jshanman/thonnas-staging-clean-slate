/**
 * FEAT-010 phase 3 (AC-12.1, AC-12.2, AC-12.4): the beacon conformance suite passes a compliant fake provider and fails each deliberately broken
 * one on exactly the check that names the problem. The fakes are real child processes (a provider script and a handler module).
 *
 * @usecase Project@1.0.0
 * @action run_conformance
 */

import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { BeaconContext, SENTINEL_SECRET, beaconChecks, offlineEnv, spawnExec } from '../beacon-checks';
import { allPassed, formatReport, runChecks } from '../runner';
import contractCopy from '../deployment.contract.json';

// @intent Each test runs every check, and each check starts real child processes (a few seconds in all on an idle machine). On a
// machine busy with other suites one test has taken over 60 s, so the limit leaves room for that instead of failing on load.
jest.setTimeout(240000);

// @intent On Windows a directory stays locked for a moment after the child process that ran in it exits; retry instead of failing the test on cleanup
const removeDir = (target: string) => fs.rm(target, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });

const PROVIDER_JS = `const fs = require('fs');
const path = require('path');
const break_ = (process.env.FAKE_BREAK || '').split(',');
const has = (k) => break_.includes(k);
const argv = process.argv.slice(2);
const arg = (n) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : undefined; };
if (arg('--env') !== 'production' && !has('stagingok')) process.exit(2);
const out = arg('--out');
if (process.argv[2] === 'trigger') {
  // beaconTrigger: the state a release hands over
  const manifest = JSON.parse(fs.readFileSync(arg('--manifest-file'), 'utf8'));
  const state = { projectId: arg('--project-id'), env: arg('--env'), deploymentId: arg('--deployment-id'), registryUrl: arg('--registry-url'), deployedAt: manifest.deployedAt, packages: manifest.packages };
  if (has('stateextra')) state.region = 'x';
  if (has('statesecret')) state.token = process.env.THONNAS_BEACON_SECRET;
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, 'beacon.state.json'), JSON.stringify(state));
  process.exit(0);
}
const R = {};
R.Fn = {
  Type: 'AWS::Lambda::Function',
  Properties: { Environment: { Variables: { ...(has('idintemplate') ? { BEACON_DEPLOYMENT_ID: '5d0b6f0c-1c5e-4c1c-9d8f-0f6f6f0a1b2c' } : {}), ...(has('secretinout') ? { BEACON_SECRET: process.env.THONNAS_BEACON_SECRET } : {}), ...(has('varies') ? { STAMP: String(Math.random()) } : {}) } } },
  ...(has('retain') ? { DeletionPolicy: 'Retain' } : {}),
};
if (has('two')) R.Fn2 = { Type: 'AWS::Lambda::Function' };
R.Schedule = { Type: 'AWS::Scheduler::Schedule' };
R.Role = { Type: 'AWS::IAM::Role', Properties: { Policies: [{ PolicyDocument: { Statement: [
  has('notaction') ? { Effect: 'Allow', NotAction: 'iam:*', Resource: { Ref: 'X' } }
  : { Effect: 'Allow', Action: has('admin') ? '*' : ['cloudformation:DescribeStacks', 'ssm:GetParameter', 'logs:PutLogEvents'], Resource: has('star') ? '*' : { 'Fn::GetAtt': ['Fn', 'Arn'] } } ] } }],
  ...(has('managed') ? { ManagedPolicyArns: ['arn:aws:iam::aws:policy/AdministratorAccess'] } : {}) } };
if (has('awsenv') && process.env.AWS_PROFILE) console.log('real profile visible');
if (has('failalways')) process.exit(3);
R.Logs = { Type: 'AWS::Logs::LogGroup' };
if (has('vpc')) R.Vpc = { Type: 'AWS::EC2::VPC' };
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, 'beacon.template.json'), JSON.stringify({ Resources: R }));
if (has('leaksecret')) console.log('secret is ' + process.env.THONNAS_BEACON_SECRET);
`;

// A handler like the real one, with deliberate faults switched on by FAKE_HANDLER_BREAK.
const HANDLER_JS = `const brk = (process.env.FAKE_HANDLER_BREAK || '').split(',');
const has = (k) => brk.includes(k);
exports.createHandler = (deps) => async () => {
  const e = deps.env;
  let healthy = true;
  if (has('hang')) await new Promise(() => {});
  try { healthy = await deps.probe(); } catch (err) { if (!has('pingonfailure')) return { pings: 0, silent: 'probe' }; }
  const secret = await deps.getSecret();
  const send = async (manifest) => {
    const body = { projectId: e.BEACON_PROJECT_ID, env: e.BEACON_ENV, deploymentId: e.BEACON_DEPLOYMENT_ID, healthy };
    if (manifest) body.manifest = manifest;
    if (has('extrafield')) body.region = 'x';
    if (has('secretinbody')) body.token = secret;
    if (has('manifestalways') && !manifest) body.manifest = { deployedAt: 'x', packages: [] };
    return deps.post({ url: e.BEACON_REGISTRY_URL + '/api/v1/beacon/pings', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + secret }, body: JSON.stringify(body), timeoutMs: deps.timeoutMs });
  };
  try {
    const r = await send();
    let answer = r.body && r.body.status;
    let pings = 1;
    if (answer === 'unknown_deployment' && !has('noheal')) { answer = (await send(await deps.readManifest())).body.status; pings = 2; }
    if (has('logsecret')) deps.log('ping with ' + secret);
    return { pings, answer };
  } catch (err) {
    if (has('throwwhendown')) throw err;
    return { pings: 1, silent: 'post' };
  }
};
`;

describe('beacon conformance suite', () => {
  let dir: string;
  let ctx: BeaconContext;
  const saved = { ...process.env };

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'conf-fake-'));
    await fs.writeFile(path.join(dir, 'provider.js'), PROVIDER_JS);
    await fs.writeFile(path.join(dir, 'handler.js'), HANDLER_JS);
    ctx = {
      target: {
        key: 'fake',
        directory: dir,
        commands: { beaconProvision: 'node provider.js', beaconTrigger: 'node provider.js trigger', beaconDeprovision: 'node provider.js deprovision' },
        beacon: { handler: 'handler.js' },
      },
      exec: spawnExec,
      sentinelSecret: SENTINEL_SECRET,
      workDir: await fs.mkdtemp(path.join(os.tmpdir(), 'conf-work-')),
    };
  });
  afterEach(async () => {
    process.env = { ...saved };
    await removeDir(dir);
    await removeDir(ctx.workDir);
  });

  const run = async (env: Record<string, string> = {}, tweak?: (c: BeaconContext) => void) => {
    Object.assign(process.env, env);
    tweak?.(ctx);
    return runChecks(beaconChecks(), ctx, [SENTINEL_SECRET]);
  };
  const failedNames = (results: Awaited<ReturnType<typeof run>>) => results.filter((r) => !r.ok).map((r) => r.name);

  it('passes a compliant provider on every check', async () => {
    const results = await run();
    expect(failedNames(results)).toEqual([]);
    expect(allPassed(results)).toBe(true);
    expect(results.length).toBeGreaterThanOrEqual(12);
  });

  it('keeps the CLI copy of the contract identical to the test fixture', () => {
    expect(contractCopy).toEqual(fs.readJsonSync(path.resolve(__dirname, '../../../../test/fixtures/contracts/deployment.contract.json')));
  });

  it.each([
    ['a provider that provisions outside production', { FAKE_BREAK: 'stagingok' }, 'provisions-production-only'],
    ['a second beacon', { FAKE_BREAK: 'two' }, 'one-beacon-and-idempotent'],
    ['a template that differs on every apply', { FAKE_BREAK: 'varies' }, 'one-beacon-and-idempotent'],
    ['a deployment id baked into the beacon template', { FAKE_BREAK: 'idintemplate' }, 'one-beacon-and-idempotent'],
    ['an extra key in the state a release hands over', { FAKE_BREAK: 'stateextra' }, 'trigger-hands-over-the-deployment'],
    ['the secret in the state', { FAKE_BREAK: 'statesecret' }, 'trigger-hands-over-the-deployment'],
    ['a VPC', { FAKE_BREAK: 'vpc' }, 'no-always-on-billable-resource'],
    ['a wildcard action', { FAKE_BREAK: 'admin' }, 'role-is-read-only'],
    ['an allow on resource *', { FAKE_BREAK: 'star' }, 'role-is-read-only'],
    ['NotAction', { FAKE_BREAK: 'notaction' }, 'role-is-read-only'],
    ['an attached managed policy', { FAKE_BREAK: 'managed' }, 'role-is-read-only'],
    ['a provider that fails for every call (so the staging refusal proves nothing)', { FAKE_BREAK: 'failalways' }, 'provisions-production-only'],
    ['a handler that ignores its timeout', { FAKE_HANDLER_BREAK: 'hang' }, 'handler-ping-fields'],
    ['a retained resource', { FAKE_BREAK: 'retain' }, 'destroy-leaves-nothing'],
    ['the secret in the template', { FAKE_BREAK: 'secretinout' }, 'secret-never-in-the-template'],
    ['the secret in the provider output', { FAKE_BREAK: 'leaksecret' }, 'secret-never-in-the-template'],
    ['an extra ping field', { FAKE_HANDLER_BREAK: 'extrafield' }, 'handler-ping-fields'],
    ['the secret in the ping body', { FAKE_HANDLER_BREAK: 'secretinbody' }, 'handler-ping-fields'],
    ['the secret in the handler log', { FAKE_HANDLER_BREAK: 'logsecret' }, 'handler-ping-fields'],
    ['a manifest on every ping', { FAKE_HANDLER_BREAK: 'manifestalways' }, 'handler-ping-fields'],
    ['pinging although the probe failed', { FAKE_HANDLER_BREAK: 'pingonfailure' }, 'handler-reports-unhealthy-or-stays-silent'],
    ['never healing an unknown deployment', { FAKE_HANDLER_BREAK: 'noheal' }, 'handler-heals-an-unknown-deployment'],
    ['throwing when the marketplace is down', { FAKE_HANDLER_BREAK: 'throwwhendown' }, 'handler-survives-an-unreachable-marketplace'],
  ])('fails %s on the check that names it', async (_what, env, check) => {
    const results = await run(env);
    expect(failedNames(results)).toContain(check);
    const report = formatReport('t', results);
    expect(report).toContain(`FAIL  ${check}`);
    expect(report).not.toContain(SENTINEL_SECRET);
  });

  it('runs every check even when one fails, and names the reason', async () => {
    const results = await run({ FAKE_BREAK: 'vpc,admin' });
    expect(failedNames(results)).toEqual(expect.arrayContaining(['no-always-on-billable-resource', 'role-is-read-only']));
    expect(results.find((r) => r.name === 'no-always-on-billable-resource')?.reason).toMatch(/AWS::EC2::VPC/);
    expect(results.find((r) => r.name === 'role-is-read-only')?.reason).toMatch(/\*/);
  });

  it('fails when the provider declares no beacon commands and no opt-out', async () => {
    const results = await run({}, (c) => {
      c.target.commands = {};
      c.target.beacon = undefined;
    });
    expect(failedNames(results)).toContain('declares-the-commands');
  });

  it('passes a provider that opts out with not-applicable and shows the skipped checks as SKIP', async () => {
    const results = await run({}, (c) => {
      c.target.commands = {};
      c.target.beacon = 'not-applicable';
    });
    expect(allPassed(results)).toBe(true);
    expect(results.filter((r) => r.skipped).length).toBe(results.length - 1);
    expect(formatReport('t', results)).toContain('SKIP  handler-ping-fields');
  });

  it('does not count a run in which everything was skipped as a pass', () => {
    expect(allPassed([{ name: 'a', describes: 'a', ok: true, skipped: true }])).toBe(false);
  });

  it('never hands the developer\'s AWS environment to the provider', async () => {
    const env = offlineEnv({ AWS_PROFILE: 'real', AWS_ACCESS_KEY_ID: 'AKIAREAL', AWS_SESSION_TOKEN: 'tok', PATH: '/bin', aws_secret_access_key: 'x' });
    expect(env.AWS_PROFILE).toBeUndefined();
    expect(env.AWS_SESSION_TOKEN).toBeUndefined();
    expect(env.aws_secret_access_key).toBeUndefined();
    expect(env.AWS_ACCESS_KEY_ID).toBe('conformance');
    expect(env.AWS_ENDPOINT_URL).toBe('http://127.0.0.1:9');
    expect(env.PATH).toBe('/bin');
  });

  it('fails a handler that does not exist, naming the missing file', async () => {
    const results = await run({}, (c) => {
      c.target.beacon = { handler: 'missing.js' };
    });
    expect(results.find((r) => r.name === 'handler-ping-fields')?.reason).toMatch(/missing\.js/);
  });
});

