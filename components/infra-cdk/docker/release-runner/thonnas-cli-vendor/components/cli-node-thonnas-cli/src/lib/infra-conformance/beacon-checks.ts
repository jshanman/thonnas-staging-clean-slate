/**
 * FEAT-010 phase 3 (AC-12.1, AC-12.2, AC-12.4): the offline conformance checks of the `infra.thonnas-beacon` strategy. They never call a cloud
 * API and never contact a real marketplace: the provider is run with `--dry-run` (which only writes the template), and the declared handler is
 * run with a fake probe against a local HTTP server that records every request and validates it against the shared contract fixture.
 *
 * @usecase Project@1.0.0
 * @action run_conformance
 */

import { ChildProcess, spawn } from 'child_process';
import * as fs from 'fs-extra';
import * as http from 'http';
import * as os from 'os';
import * as path from 'path';
import { isDeepStrictEqual } from 'util';
import { buildInfraProviderCommandLine } from '../infra-provider-shell';
import contract from './deployment.contract.json';
import { disallowedActions, disallowedResources, leftoverPolicies, parseTemplate, resourcesOfType, CfnTemplate } from './beacon-template';
import { Check, expectThat, fail } from './runner';

export interface ExecResult {
  code: number | null;
  stdout: string;
  stderr: string;
}

/** `timeoutMs` overrides EXEC_TIMEOUT_MS for one call. */
export type Exec = (commandLine: string, options: { cwd: string; env: NodeJS.ProcessEnv; timeoutMs?: number }) => Promise<ExecResult>;

export interface BeaconTarget {
  /** Provider component key, printed in the report. */
  key: string;
  /** Provider component directory (commands run here; `beacon.handler` is relative to it). */
  directory: string;
  /** thonnas.infra_provider command prefixes. */
  commands: { beaconProvision?: string; beaconTrigger?: string; beaconDeprovision?: string };
  /** thonnas.beacon: `not-applicable` or the handler module path. */
  beacon?: 'not-applicable' | { handler: string };
}

export interface BeaconContext {
  target: BeaconTarget;
  exec: Exec;
  /** Planted in the environment of every provider call: it must never show up in any output. */
  sentinelSecret: string;
  workDir: string;
}

export const SENTINEL_SECRET = 'conformance-sentinel-secret-ABCDEFGHIJKLMNOPQRSTUV';

/** A provider call that takes longer than this fails its check instead of hanging the suite. */
export const EXEC_TIMEOUT_MS = Number(process.env.THONNAS_CONFORMANCE_TIMEOUT_MS) || 120_000;

// @intent The command runs through a shell, so `child` is the shell and the provider is its child. Killing only the shell leaves the
// provider running (and, on Windows, its working directory locked), so the whole tree is killed.
export function killProcessTree(child: ChildProcess): void {
  if (child.pid === undefined) return;
  if (process.platform === 'win32') {
    const killer = spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    killer.on('error', () => child.kill());
    return;
  }
  try {
    // the child leads its own process group (spawned detached), so the negative pid reaches the provider too
    process.kill(-child.pid, 'SIGKILL');
  } catch {
    child.kill('SIGKILL');
  }
}

// @intent The default provider runner: a shell command in the provider's directory, killed with everything it started when it runs too long
export const spawnExec: Exec = (commandLine, { cwd, env, timeoutMs }) =>
  new Promise((resolve, reject) => {
    const limit = timeoutMs ?? EXEC_TIMEOUT_MS;
    // detached on POSIX only: it makes the shell a process group leader for killProcessTree; on Windows it would open a console window
    const child = spawn(commandLine, { cwd, env, shell: true, detached: process.platform !== 'win32', windowsHide: true });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      killProcessTree(child);
      reject(new Error(`the provider command did not finish within ${limit} ms`));
    }, limit);
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    });
  });

// @intent The offline tier must not reach the developer's cloud account: drop every AWS_* variable and point the SDK at a dead local endpoint
export function offlineEnv(base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(base)) if (!key.toUpperCase().startsWith('AWS_')) env[key] = value;
  return {
    ...env,
    AWS_REGION: 'us-east-1',
    AWS_DEFAULT_REGION: 'us-east-1',
    AWS_ACCESS_KEY_ID: 'conformance',
    AWS_SECRET_ACCESS_KEY: 'conformance',
    AWS_EC2_METADATA_DISABLED: 'true',
    AWS_ENDPOINT_URL: 'http://127.0.0.1:9',
  };
}

const IDS = contract.ids as { a: string; b: string };
/** The deployment the contract's unknown and heal pings use. */
const UNKNOWN_ID = contract.pings.unknown.request.deploymentId;
const PROJECT = contract.pings.renewed.request.projectId;

const PROVIDER_ENV = (ctx: BeaconContext): NodeJS.ProcessEnv => ({
  ...offlineEnv(),
  THONNAS_BEACON_SECRET: ctx.sentinelSecret,
  THONNAS_PROJECT_NAME: process.env.THONNAS_PROJECT_NAME ?? 'conformance-project',
});

const MANIFEST = { deployedAt: '2026-01-10T00:00:00.000Z', packages: [{ packageId: '@vendor/pkg', version: '1.2.3' }] };

// @intent `beaconTrigger --dry-run --out <dir>` with deployment data: the provider writes the state it would store, without a cloud call
async function trigger(ctx: BeaconContext, over: { env?: string; deploymentId?: string } = {}): Promise<ExecResult & { out: string }> {
  const prefix = ctx.target.commands.beaconTrigger;
  if (!prefix) fail('the provider declares no beaconTrigger command');
  const out = await fs.mkdtemp(path.join(ctx.workDir, 'state-'));
  const manifest = path.join(ctx.workDir, 'manifest.json');
  await fs.writeJson(manifest, MANIFEST);
  const args = [
    '--env', over.env ?? 'production',
    '--project-root', ctx.workDir,
    '--project-id', PROJECT,
    '--deployment-id', over.deploymentId ?? IDS.a,
    '--registry-url', 'https://market.example',
    '--manifest-file', manifest,
    '--dry-run',
    '--out', out,
  ];
  const result = await ctx.exec(buildInfraProviderCommandLine(prefix, args), { cwd: ctx.target.directory, env: PROVIDER_ENV(ctx) });
  return { ...result, out };
}

// @intent `beaconProvision --dry-run --out <dir>`: the provider writes the beacon template it would deploy, without a cloud call
async function provision(ctx: BeaconContext, over: { env?: string; out?: string } = {}): Promise<ExecResult & { out: string }> {
  const prefix = ctx.target.commands.beaconProvision;
  if (!prefix) fail('the provider declares no beaconProvision command');
  const out = over.out ?? (await fs.mkdtemp(path.join(ctx.workDir, 'out-')));
  const args = ['--env', over.env ?? 'production', '--project-root', ctx.workDir, '--dry-run', '--out', out];
  const result = await ctx.exec(buildInfraProviderCommandLine(prefix, args), { cwd: ctx.target.directory, env: PROVIDER_ENV(ctx) });
  return { ...result, out };
}

async function templateOf(ctx: BeaconContext): Promise<{ template: CfnTemplate; text: string; run: ExecResult }> {
  const run = await provision(ctx);
  if (run.code !== 0) fail(`beaconProvision --dry-run exited with ${run.code}: ${(run.stderr || run.stdout).trim().slice(-300)}`);
  const file = path.join(run.out, 'beacon.template.json');
  if (!(await fs.pathExists(file))) fail('beaconProvision --dry-run --out <dir> did not write <dir>/beacon.template.json');
  const text = await fs.readFile(file, 'utf8');
  try {
    return { template: parseTemplate(text), text, run };
  } catch (error) {
    return fail(`beacon.template.json is not a usable template: ${(error as Error).message}`);
  }
}

// ---- local fake marketplace (records requests, answers like the contract fixture) ----

type FakeMode = 'renewed' | 'unknown_then_heal' | 'down' | 'slow';

class FakeBeaconMarketplace {
  readonly requests: Array<{ path: string; authorization?: string; body: unknown }> = [];
  mode: FakeMode = 'renewed';
  private server?: http.Server;
  url = '';

  async start(): Promise<void> {
    this.server = http.createServer((req, res) => {
      let raw = '';
      req.on('data', (d) => (raw += d));
      req.on('end', () => {
        let body: unknown = null;
        try { body = JSON.parse(raw); } catch { /* recorded as null */ }
        this.requests.push({ path: req.url ?? '', authorization: req.headers.authorization, body });
        if (this.mode === 'down') return void req.socket.destroy();
        if (this.mode === 'slow') return; // never answers
        const b = body as { manifest?: unknown; healthy?: boolean } | null;
        let answer: unknown = contract.pings.renewed.response;
        if (this.mode === 'unknown_then_heal') answer = b?.manifest ? contract.pings.heal.response : contract.pings.unknown.response;
        else if (b && b.healthy === false) answer = contract.pings.unhealthy.response;
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify(answer));
      });
    });
    await new Promise<void>((resolve) => this.server!.listen(0, '127.0.0.1', resolve));
    this.url = `http://127.0.0.1:${(this.server!.address() as { port: number }).port}`;
  }

  async stop(): Promise<void> {
    (this.server as http.Server & { closeAllConnections?: () => void })?.closeAllConnections?.();
    await new Promise<void>((resolve) => (this.server ? this.server.close(() => resolve()) : resolve()));
  }
}

interface HandlerModule {
  createHandler: (deps: Record<string, unknown>) => () => Promise<{ pings: number; answer?: string; silent?: string }>;
}

function loadHandler(ctx: BeaconContext): HandlerModule {
  const beacon = ctx.target.beacon;
  if (!beacon || beacon === 'not-applicable') return fail('the provider declares no thonnas.beacon.handler');
  const file = path.resolve(ctx.target.directory, beacon.handler);
  if (!fs.existsSync(file)) return fail(`the handler module ${beacon.handler} does not exist (build the component first)`);
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const mod = require(file) as Partial<HandlerModule>;
  if (typeof mod.createHandler !== 'function') return fail(`${beacon.handler} does not export createHandler({ probe, post, now, env, timeoutMs, readManifest })`);
  return mod as HandlerModule;
}

// @intent Run the declared handler against the local fake marketplace with a fake probe and capture its log
async function runHandler(
  ctx: BeaconContext,
  fake: FakeBeaconMarketplace,
  options: { probe: () => Promise<boolean>; deploymentId?: string; timeoutMs?: number; withManifest?: boolean },
): Promise<{ result: { pings: number; answer?: string; silent?: string }; logs: string[]; elapsedMs: number }> {
  const { createHandler } = loadHandler(ctx);
  const logs: string[] = [];
  const handler = createHandler({
    probe: options.probe,
    post: async (request: { url: string; headers: Record<string, string>; body: string; timeoutMs: number }) => {
      const response = await fetch(request.url, { method: 'POST', headers: request.headers, body: request.body, signal: AbortSignal.timeout(request.timeoutMs) });
      return { status: response.status, body: await response.json() };
    },
    now: () => new Date('2026-01-18T00:00:00.000Z'),
    env: { BEACON_PROJECT_ID: PROJECT, BEACON_ENV: 'production', BEACON_DEPLOYMENT_ID: options.deploymentId ?? IDS.a, BEACON_REGISTRY_URL: fake.url },
    timeoutMs: options.timeoutMs ?? 2000,
    getSecret: async () => ctx.sentinelSecret,
    readManifest: options.withManifest === false ? undefined : async () => contract.pings.heal.request.manifest,
    log: (m: string) => logs.push(m),
  });
  const started = Date.now();
  // a handler that ignores its own timeout must fail the check, not hang the suite
  const limit = (options.timeoutMs ?? 2000) + 4000;
  let timer: NodeJS.Timeout | undefined;
  const result = await Promise.race([
    handler(),
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`the handler did not return within ${limit} ms although it was given timeoutMs ${options.timeoutMs ?? 2000}`)), limit);
    }),
  ]).finally(() => clearTimeout(timer));
  return { result, logs, elapsedMs: Date.now() - started };
}

const withFake = async (mode: FakeMode, work: (fake: FakeBeaconMarketplace) => Promise<void>): Promise<void> => {
  const fake = new FakeBeaconMarketplace();
  fake.mode = mode;
  await fake.start();
  try {
    await work(fake);
  } finally {
    await fake.stop();
  }
};

export function makeWorkDir(): Promise<string> {
  return fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-conformance-'));
}

// @intent The offline checks of US-12 for the beacon strategy, in the order a component author fixes them
export function beaconChecks(): Check<BeaconContext>[] {
  const notApplicable = (ctx: BeaconContext) => ctx.target.beacon === 'not-applicable';
  const guard = (run: Check<BeaconContext>['run']): Check<BeaconContext>['run'] => (ctx) => (notApplicable(ctx) ? 'skip' : run(ctx));

  return [
    {
      name: 'declares-the-commands',
      describes: 'the provider declares beaconProvision, beaconTrigger and beaconDeprovision (or thonnas.beacon "not-applicable")',
      run: (ctx) => {
        if (notApplicable(ctx)) return;
        const { beaconProvision, beaconTrigger, beaconDeprovision } = ctx.target.commands;
        expectThat(beaconProvision && beaconTrigger && beaconDeprovision, 'declare all three of beaconProvision, beaconTrigger and beaconDeprovision under thonnas.infra_provider, or set thonnas.beacon to "not-applicable"');
      },
    },
    {
      name: 'provisions-production-only',
      describes: 'beaconProvision for a non-production environment exits non-zero and writes nothing',
      run: guard(async (ctx) => {
        const out = await fs.mkdtemp(path.join(ctx.workDir, 'staging-'));
        const run = await provision(ctx, { env: 'staging', out });
        expectThat(run.code !== 0, 'beaconProvision --env staging succeeded; a beacon is for production only');
        // a provider that fails for an unrelated reason (a typo, a missing build) must not pass this check: the production call has to work with the same arguments
        const production = await provision(ctx, { env: 'production' });
        expectThat(production.code === 0, `beaconProvision --env production --dry-run failed too (${(production.stderr || production.stdout).trim().slice(-200)}), so the staging refusal proves nothing`);
        const stagingTrigger = await trigger(ctx, { env: 'staging' });
        expectThat(stagingTrigger.code !== 0, 'beaconTrigger --env staging succeeded; a beacon is for production only');
        expectThat((await fs.readdir(stagingTrigger.out)).length === 0, 'beaconTrigger --env staging wrote state; it must write nothing');
        expectThat((await fs.readdir(out)).length === 0, 'beaconProvision --env staging wrote output; it must write nothing');
      }),
    },
    {
      name: 'one-beacon-and-idempotent',
      describes: 'provisioning twice yields the same single beacon (one function, one schedule, identical template); no deployment data is part of it',
      run: guard(async (ctx) => {
        const first = await templateOf(ctx);
        const second = await templateOf(ctx);
        expectThat(first.text === second.text, 'two provisions produced different templates; applying again must change nothing (one beacon per project and environment)');
        expectThat(resourcesOfType(first.template, 'AWS::Lambda::Function').length === 1, 'the beacon must have exactly one function');
        expectThat(resourcesOfType(first.template, 'AWS::Scheduler::Schedule').length === 1, 'the beacon must have exactly one schedule');
        expectThat(!first.text.includes(IDS.a) && !first.text.includes(IDS.b), 'the beacon template carries a deployment id; the deployment is data a release hands over with beaconTrigger, not part of the beacon');
      }),
    },
    {
      name: 'trigger-hands-over-the-deployment',
      describes: 'beaconTrigger with deployment data produces exactly {projectId, env, deploymentId, registryUrl, deployedAt, packages}, replaced (not merged) by the next deployment, with no secret',
      run: guard(async (ctx) => {
        const read = async (id: string) => {
          const run = await trigger(ctx, { deploymentId: id });
          if (run.code !== 0) fail(`beaconTrigger --dry-run exited with ${run.code}: ${(run.stderr || run.stdout).trim().slice(-300)}`);
          const file = path.join(run.out, 'beacon.state.json');
          if (!(await fs.pathExists(file))) fail('beaconTrigger --dry-run --out <dir> with deployment data did not write <dir>/beacon.state.json');
          const text = await fs.readFile(file, 'utf8');
          expectThat(!text.includes(ctx.sentinelSecret), 'the beacon secret appears in beacon.state.json');
          expectThat(!`${run.stdout}\n${run.stderr}`.includes(ctx.sentinelSecret), 'the beacon secret appears in the provider output');
          return JSON.parse(text) as Record<string, unknown>;
        };
        const first = await read(IDS.a);
        expectThat(
          isDeepStrictEqual(Object.keys(first).sort(), ['deployedAt', 'deploymentId', 'env', 'packages', 'projectId', 'registryUrl']),
          `the state must have exactly projectId, env, deploymentId, registryUrl, deployedAt and packages; got ${Object.keys(first).sort().join(', ')}`,
        );
        expectThat(first.deploymentId === IDS.a && first.projectId === PROJECT && first.env === 'production' && first.registryUrl === 'https://market.example', 'the state does not carry the arguments the CLI passed');
        expectThat(isDeepStrictEqual(first.packages, MANIFEST.packages) && first.deployedAt === MANIFEST.deployedAt, 'the state does not carry the manifest the CLI passed');
        const second = await read(IDS.b);
        expectThat(second.deploymentId === IDS.b && !JSON.stringify(second).includes(IDS.a), 'the next deployment must replace the previous one, not add to it');
      }),
    },
    {
      name: 'no-always-on-billable-resource',
      describes: 'only a function, its schedule, roles, a log group and a bucket: no VPC, subnet, NAT gateway, instance or database',
      run: guard(async (ctx) => {
        const bad = disallowedResources((await templateOf(ctx)).template);
        expectThat(bad.length === 0, `resource types outside the beacon allowlist: ${bad.join(', ')}`);
      }),
    },
    {
      name: 'role-is-read-only',
      describes: 'the function role only describes or gets state, writes its own logs, and the scheduler only invokes the function; no wildcard actions',
      run: guard(async (ctx) => {
        const bad = disallowedActions((await templateOf(ctx)).template);
        expectThat(bad.length === 0, `actions that are not read-only: ${bad.join(', ')}`);
      }),
    },
    {
      name: 'destroy-leaves-nothing',
      describes: 'no resource is retained or snapshotted when the beacon is removed',
      run: guard(async (ctx) => {
        const bad = leftoverPolicies((await templateOf(ctx)).template);
        expectThat(bad.length === 0, `resources that survive a destroy: ${bad.join(', ')}`);
      }),
    },
    {
      name: 'secret-never-in-the-template',
      describes: 'a planted secret does not appear in the template, its outputs or the provider output',
      run: guard(async (ctx) => {
        const { text, run } = await templateOf(ctx);
        expectThat(!text.includes(ctx.sentinelSecret), 'the beacon secret appears in beacon.template.json; keep it in a secret store and read it at run time');
        expectThat(!`${run.stdout}\n${run.stderr}`.includes(ctx.sentinelSecret), 'the beacon secret appears in the provider output');
      }),
    },
    {
      name: 'handler-ping-fields',
      describes: 'the handler sends exactly {projectId, env, deploymentId, healthy} to /api/v1/beacon/pings with the secret only in the Authorization header',
      run: guard(async (ctx) => {
        await withFake('renewed', async (fake) => {
          const { result, logs } = await runHandler(ctx, fake, { probe: async () => true });
          expectThat(fake.requests.length === 1, `the handler sent ${fake.requests.length} requests, expected 1`);
          const request = fake.requests[0];
          expectThat(request.path === '/api/v1/beacon/pings', `the handler posted to ${request.path}`);
          expectThat(isDeepStrictEqual(request.body, contract.pings.renewed.request), `the ping body ${JSON.stringify(request.body)} differs from the contract ${JSON.stringify(contract.pings.renewed.request)}`);
          expectThat(request.authorization === `Bearer ${ctx.sentinelSecret}`, 'the secret must be sent as "Authorization: Bearer <secret>"');
          expectThat(!JSON.stringify(request.body).includes(ctx.sentinelSecret), 'the secret appears in the ping body');
          expectThat(!logs.join('\n').includes(ctx.sentinelSecret), 'the secret appears in the handler log');
          expectThat(result.answer === 'renewed', `the handler did not report the marketplace answer (got ${result.answer})`);
        });
      }),
    },
    {
      name: 'handler-reports-unhealthy-or-stays-silent',
      describes: 'when the probe says the stacks are gone the handler sends healthy:false or nothing; when the probe fails it sends nothing',
      run: guard(async (ctx) => {
        await withFake('renewed', async (fake) => {
          await runHandler(ctx, fake, { probe: async () => false });
          expectThat(fake.requests.length <= 1, 'an unhealthy beacon sent more than one request');
          if (fake.requests.length === 1) expectThat(isDeepStrictEqual(fake.requests[0].body, contract.pings.unhealthy.request), `an unhealthy ping must be ${JSON.stringify(contract.pings.unhealthy.request)}`);
        });
        await withFake('renewed', async (fake) => {
          await runHandler(ctx, fake, {
            probe: async () => {
              throw new Error('probe failed');
            },
          });
          expectThat(fake.requests.length === 0, 'the handler pinged although its probe failed; a broken beacon must stay silent so the lease lapses');
        });
      }),
    },
    {
      name: 'handler-heals-an-unknown-deployment',
      describes: 'after unknown_deployment the handler sends the manifest once, and only then',
      run: guard(async (ctx) => {
        await withFake('unknown_then_heal', async (fake) => {
          await runHandler(ctx, fake, { probe: async () => true, deploymentId: UNKNOWN_ID });
          expectThat(fake.requests.length === 2, `expected one ping and one heal ping, got ${fake.requests.length}`);
          expectThat(!('manifest' in (fake.requests[0].body as object)), 'the first ping must not carry the manifest');
          expectThat(isDeepStrictEqual(fake.requests[1].body, contract.pings.heal.request), `the heal ping ${JSON.stringify(fake.requests[1].body)} differs from the contract`);
        });
      }),
    },
    {
      name: 'handler-survives-an-unreachable-marketplace',
      describes: 'a marketplace that is down or never answers does not make the handler throw or hang',
      run: guard(async (ctx) => {
        for (const mode of ['down', 'slow'] as const) {
          await withFake(mode, async (fake) => {
            const { elapsedMs } = await runHandler(ctx, fake, { probe: async () => true, timeoutMs: 400 }).catch((error: unknown) => fail(`the handler threw when the marketplace was ${mode}: ${(error as Error).message}`));
            expectThat(elapsedMs < 4000, `the handler took ${elapsedMs} ms when the marketplace was ${mode}`);
          });
        }
      }),
    },
  ];
}

