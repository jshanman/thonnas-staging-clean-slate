import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { DeleteStackCommand, DescribeStacksCommand } from '@aws-sdk/client-cloudformation';
import { InvokeCommand } from '@aws-sdk/client-lambda';
import { DeleteObjectsCommand, ListObjectVersionsCommand, ListObjectsV2Command, PutObjectCommand } from '@aws-sdk/client-s3';
import { DeleteParameterCommand, PutParameterCommand } from '@aws-sdk/client-ssm';
import { createBeaconApp, defaultHandlerDir, type BeaconAppConfig } from './app';
import { createHandler, type BeaconManifest, type HandlerResult } from './handler';
import { buildRealDeps, envFromState, manifestFromState } from './lambda-entry';
import type { BeaconState } from './state';
import { isStackMissingError } from './health-probe';
import {
  BEACON_SECRET_ENV,
  STATE_KEY,
  assertSafeDeploymentId,
  isAllowedRegistryUrl,
  beaconBucketName,
  beaconFunctionName,
  beaconSecretParameterName,
  beaconStackName,
  isProductionEnv,
} from './names';

// @intent FEAT-010 (US-10): provision / trigger / deprovision for the AWS beacon. Every AWS-facing call goes through injected
// clients so the paths are unit-testable. The secret exists only in THONNAS_BEACON_SECRET and in the SSM SecureString.

export interface AwsClientLike {
  send(command: any): Promise<any>; // eslint-disable-line @typescript-eslint/no-explicit-any
}

export interface BeaconDeps {
  ssm: AwsClientLike;
  s3: AwsClientLike;
  cfn: AwsClientLike;
  lambda: AwsClientLike;
  resolveAccount: () => Promise<string>;
  /** Runs `cdk deploy` for the beacon app only (exclusively). */
  runCdkDeploy: (args: { config: BeaconAppConfig; stackName: string; outDir: string; projectRoot: string }) => Promise<void>;
  /** Computes the exact stack names from the planner when --probe-stacks is absent (may use AWS; never used by dry-run). */
  planStacks?: () => Promise<string[]>;
  /** e.g. CDK bootstrap check; real deploy only. */
  beforeDeploy?: () => Promise<void>;
  sleep?: (ms: number) => Promise<void>;
  log?: (message: string) => void;
}

export interface BeaconOptions {
  env: string;
  projectRoot: string;
  /** Project name (SSM path and resource names). */
  project: string;
  projectId?: string;
  deploymentId?: string;
  registryUrl?: string;
  manifestFile?: string;
  probeStacks?: string[];
  region: string;
  accountId?: string;
  dryRun?: boolean;
  out?: string;
  /** Secret value from THONNAS_BEACON_SECRET (never a flag). */
  secret?: string;
  handlerDir?: string;
  local?: boolean;
}

const DRY_RUN_ACCOUNT = '000000000000';
const log = (deps: Pick<BeaconDeps, 'log'>, message: string): void => (deps.log ?? console.log)(message);

export function assertProduction(env: string, command: string): void {
  if (!isProductionEnv(env)) {
    throw new Error(`${command} is for production only (got env "${env}"); nothing was changed.`);
  }
}

const required = (value: string | undefined, flag: string): string => {
  if (!value || !value.trim()) throw new Error(`${flag} is required`);
  return value.trim();
};

export const beaconOutDir = (projectRoot: string, env: string): string =>
  path.join(projectRoot, 'components', 'infra-cdk', 'generated', env, 'beacon', 'cdk.out');

/** Accepts `{deployedAt, packages}` or a bare packages array; returns the shape the ping API takes. */
export async function readManifestFile(file: string, now: () => Date = () => new Date()): Promise<BeaconManifest> {
  const parsed = JSON.parse(await fs.readFile(file, 'utf8')) as unknown;
  if (Array.isArray(parsed)) return { deployedAt: now().toISOString(), packages: parsed as BeaconManifest['packages'] };
  const obj = parsed as Partial<BeaconManifest> | undefined;
  if (!obj || !Array.isArray(obj.packages)) throw new Error(`manifest file ${path.basename(file)} has no packages array`);
  return { deployedAt: obj.deployedAt ?? now().toISOString(), packages: obj.packages };
}

function buildConfig(options: BeaconOptions, probeStacks: string[], account: string): BeaconAppConfig {
  return {
    project: options.project,
    env: options.env,
    probeStacks,
    account,
    region: options.region,
    handlerDir: options.handlerDir,
  };
}

function validRegistryUrl(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error('--registry-url must be a valid URL');
  }
  if (!isAllowedRegistryUrl(value)) {
    throw new Error('--registry-url must be https (http is allowed only for localhost, 127.0.0.1 or [::1])');
  }
  return value.replace(/\/+$/, '');
}

export async function synthTemplate(config: BeaconAppConfig): Promise<Record<string, unknown>> {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), `thonnas-beacon-${randomUUID().slice(0, 8)}-`));
  try {
    const { app, stackName } = createBeaconApp({ ...config, handlerDir: config.handlerDir ?? defaultHandlerDir() }, tmp);
    return app.synth().getStackByName(stackName).template as Record<string, unknown>;
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
}

/** Dry run: synthesize only and write <out>/beacon.template.json. No AWS, no planner, no secret needed. */
export async function dryRunProvision(options: BeaconOptions, deps: Pick<BeaconDeps, 'log'> = {}): Promise<string> {
  assertProduction(options.env, 'beacon-provision');
  const out = required(options.out, '--out');
  // The planner is never called in a dry run: without --probe-stacks a single placeholder name stands in.
  const probeStacks = options.probeStacks?.length
    ? options.probeStacks
    : [`${beaconStackName(options.project, options.env).replace(/Beacon$/, '')}Placeholder`];
  const config = buildConfig(options, probeStacks, options.accountId ?? DRY_RUN_ACCOUNT);
  const template = await synthTemplate(config);
  await fs.mkdir(out, { recursive: true });
  const file = path.join(out, 'beacon.template.json');
  await fs.writeFile(file, `${JSON.stringify(template, null, 2)}\n`, 'utf8');
  log(deps, `[beacon] dry-run: wrote ${file} (no AWS call)`);
  return file;
}

/** Creates or updates the beacon (infra apply). Secret to SSM, then the stack. No state, no manifest, no invoke. */
export async function provisionBeacon(options: BeaconOptions, deps: BeaconDeps): Promise<void> {
  assertProduction(options.env, 'beacon-provision');
  if (options.dryRun) {
    await dryRunProvision(options, deps);
    return;
  }
  const secret = options.secret?.trim();
  if (!secret) throw new Error(`${BEACON_SECRET_ENV} is required in the environment`);
  const probeStacks = options.probeStacks?.length ? options.probeStacks : await deps.planStacks?.();
  if (!probeStacks?.length) throw new Error('No stacks to probe: pass --probe-stacks or run infra apply first');
  const account = options.accountId ?? (await deps.resolveAccount());
  const config = buildConfig(options, probeStacks, account);
  const stackName = beaconStackName(options.project, options.env);
  const parameter = beaconSecretParameterName(options.project, options.env);

  // 1. Secret first. SDK only; never in the template.
  await deps.ssm.send(new PutParameterCommand({ Name: parameter, Type: 'SecureString', Value: secret, Overwrite: true }));
  log(deps, `[beacon] secret stored in SSM parameter ${parameter}`);

  // 2. Stack (only the beacon app, exclusively).
  await deps.beforeDeploy?.();
  await deps.runCdkDeploy({ config, stackName, outDir: beaconOutDir(options.projectRoot, options.env), projectRoot: options.projectRoot });
  log(deps, `[beacon] provisioned ${stackName}`);
}

async function stackExists(cfn: AwsClientLike, stackName: string): Promise<{ exists: boolean; status?: string }> {
  try {
    const out = await cfn.send(new DescribeStacksCommand({ StackName: stackName }));
    const status = out?.Stacks?.[0]?.StackStatus as string | undefined;
    return { exists: Boolean(out?.Stacks?.length) && status !== 'DELETE_COMPLETE', status };
  } catch (error) {
    if (isStackMissingError(error)) return { exists: false };
    throw error;
  }
}

async function deleteKeys(
  s3: AwsClientLike,
  bucket: string,
  objects: Array<{ Key: string; VersionId?: string }>,
): Promise<void> {
  if (!objects.length) return;
  const out = await s3.send(new DeleteObjectsCommand({ Bucket: bucket, Delete: { Objects: objects, Quiet: true } }));
  const errors = (out?.Errors ?? []) as Array<{ Key?: string; Code?: string }>;
  if (errors.length) {
    throw new Error(`Could not delete ${errors.length} object(s) from ${bucket} (${errors[0]?.Code ?? 'error'}); beacon stack not deleted`);
  }
}

async function emptyBucket(s3: AwsClientLike, bucket: string): Promise<void> {
  let token: string | undefined;
  do {
    let page: { Contents?: Array<{ Key?: string }>; IsTruncated?: boolean; NextContinuationToken?: string };
    try {
      page = await s3.send(new ListObjectsV2Command({ Bucket: bucket, ContinuationToken: token }));
    } catch (error) {
      if ((error as { name?: string })?.name === 'NoSuchBucket') return;
      throw error;
    }
    const keys = (page.Contents ?? []).map((o) => o.Key).filter((k): k is string => Boolean(k));
    await deleteKeys(s3, bucket, keys.map((Key) => ({ Key })));
    token = page.IsTruncated ? page.NextContinuationToken : undefined;
  } while (token);
  // Versions and delete markers too (the bucket is unversioned today; this keeps "leaves nothing" independent of that).
  let keyMarker: string | undefined;
  let versionMarker: string | undefined;
  do {
    const page = (await s3.send(new ListObjectVersionsCommand({ Bucket: bucket, KeyMarker: keyMarker, VersionIdMarker: versionMarker }))) as {
      Versions?: Array<{ Key?: string; VersionId?: string }>;
      DeleteMarkers?: Array<{ Key?: string; VersionId?: string }>;
      IsTruncated?: boolean;
      NextKeyMarker?: string;
      NextVersionIdMarker?: string;
    };
    const objects = [...(page.Versions ?? []), ...(page.DeleteMarkers ?? [])]
      .filter((v): v is { Key: string; VersionId?: string } => Boolean(v.Key))
      .map((v) => ({ Key: v.Key, VersionId: v.VersionId }));
    await deleteKeys(s3, bucket, objects);
    keyMarker = page.IsTruncated ? page.NextKeyMarker : undefined;
    versionMarker = page.IsTruncated ? page.NextVersionIdMarker : undefined;
  } while (keyMarker || versionMarker);
}

async function waitDeleted(deps: BeaconDeps, stackName: string): Promise<void> {
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  for (let attempt = 0; attempt < 120; attempt += 1) {
    const state = await stackExists(deps.cfn, stackName);
    if (!state.exists) return;
    if (state.status === 'DELETE_FAILED') throw new Error(`Beacon stack ${stackName} failed to delete (DELETE_FAILED)`);
    await sleep(5000);
  }
  throw new Error(`Timed out waiting for ${stackName} to delete`);
}

/** Idempotent; a no-op (exit 0) when nothing exists. Empties the bucket, destroys the stack, deletes the secret parameter. */
export async function deprovisionBeacon(options: BeaconOptions, deps: BeaconDeps): Promise<void> {
  assertProduction(options.env, 'beacon-deprovision');
  const stackName = beaconStackName(options.project, options.env);
  const parameter = beaconSecretParameterName(options.project, options.env);
  if (options.dryRun) {
    log(deps, `[beacon] dry-run: would empty the manifest bucket, delete stack ${stackName} and parameter ${parameter}`);
    return;
  }
  const account = options.accountId ?? (await deps.resolveAccount());
  const bucket = beaconBucketName(options.project, options.env, account, options.region);
  const state = await stackExists(deps.cfn, stackName);
  if (state.exists) {
    await emptyBucket(deps.s3, bucket);
    await deps.cfn.send(new DeleteStackCommand({ StackName: stackName }));
    await waitDeleted(deps, stackName);
    log(deps, `[beacon] destroyed ${stackName}`);
  } else {
    log(deps, `[beacon] stack ${stackName} not found in region ${options.region} (nothing to destroy; pass --region if it was deployed elsewhere)`);
  }
  try {
    await deps.ssm.send(new DeleteParameterCommand({ Name: parameter }));
    log(deps, `[beacon] deleted parameter ${parameter}`);
  } catch (error) {
    if ((error as { name?: string })?.name !== 'ParameterNotFound') throw error;
  }
}

export interface DeploymentArgs {
  projectId: string;
  deploymentId: string;
  registryUrl: string;
  manifestFile: string;
}

/** The four deployment args come all together or none. */
export function deploymentArgsOf(options: BeaconOptions): DeploymentArgs | undefined {
  const given = [options.projectId, options.deploymentId, options.registryUrl, options.manifestFile].map((v) => Boolean(v?.trim()));
  if (given.every((g) => !g)) return undefined;
  if (!given.every(Boolean)) {
    throw new Error('--project-id, --deployment-id, --registry-url and --manifest-file must be given together (or none of them)');
  }
  return {
    projectId: options.projectId!.trim(),
    deploymentId: assertSafeDeploymentId(options.deploymentId!.trim()),
    registryUrl: validRegistryUrl(options.registryUrl!.trim()),
    manifestFile: options.manifestFile!,
  };
}

export async function buildBeaconState(options: BeaconOptions, args: DeploymentArgs): Promise<BeaconState> {
  const manifest = await readManifestFile(args.manifestFile);
  return {
    projectId: args.projectId,
    env: options.env,
    deploymentId: args.deploymentId,
    registryUrl: args.registryUrl,
    deployedAt: manifest.deployedAt,
    packages: manifest.packages,
  };
}

export const NOT_PROVISIONED_MESSAGE = 'the beacon is not provisioned: run thonnas infra apply for production';

/**
 * Release-time trigger: with deployment args writes state.json (then invokes); without them only invokes.
 * `--local` runs the handler in-process from the given args. Dry run never touches AWS.
 */
export async function triggerBeacon(
  options: BeaconOptions,
  deps: BeaconDeps,
  localDeps?: Parameters<typeof createHandler>[0],
): Promise<HandlerResult | { statusCode?: number; functionError?: string }> {
  assertProduction(options.env, 'beacon-trigger');
  const args = deploymentArgsOf(options);
  const state = args ? await buildBeaconState(options, args) : undefined;

  if (options.dryRun) {
    if (state && options.out) {
      await fs.mkdir(options.out, { recursive: true });
      const file = path.join(options.out, 'beacon.state.json');
      await fs.writeFile(file, `${JSON.stringify(state, null, 2)}\n`, 'utf8');
      log(deps, `[beacon] dry-run: wrote ${file} (no AWS call)`);
    } else {
      log(deps, `[beacon] dry-run: would ${state ? 'write the state object and ' : ''}invoke ${beaconFunctionName(options.project, options.env)}`);
    }
    return {};
  }

  if (options.local) {
    if (!state) throw new Error('--local needs the deployment arguments (--project-id, --deployment-id, --registry-url, --manifest-file)');
    const env = {
      ...envFromState({ BEACON_PROBE_STACKS: options.probeStacks?.join(','), AWS_REGION: options.region }, state),
    };
    const handlerDeps =
      localDeps ?? buildRealDeps(env, { getSecret: async () => options.secret, readManifest: async () => manifestFromState(state) });
    const result = await createHandler(handlerDeps)();
    log(deps, `[beacon] local run: pings=${result.pings}${result.answer ? ` answer=${result.answer}` : ''}${result.silent ? ` silent=${result.silent}` : ''}`);
    return result;
  }

  const stackName = beaconStackName(options.project, options.env);
  if (!(await stackExists(deps.cfn, stackName)).exists) throw new Error(NOT_PROVISIONED_MESSAGE);

  // Refresh the secret when the CLI supplies it (deleting its secrets.json and releasing rotates it).
  if (options.secret?.trim()) {
    await deps.ssm.send(
      new PutParameterCommand({
        Name: beaconSecretParameterName(options.project, options.env),
        Type: 'SecureString',
        Value: options.secret.trim(),
        Overwrite: true,
      }),
    );
  }
  if (state) {
    const account = options.accountId ?? (await deps.resolveAccount());
    await deps.s3.send(
      new PutObjectCommand({
        Bucket: beaconBucketName(options.project, options.env, account, options.region),
        Key: STATE_KEY,
        Body: JSON.stringify(state),
        ContentType: 'application/json',
      }),
    );
    log(deps, '[beacon] state written');
  }
  const out = await deps.lambda.send(
    new InvokeCommand({ FunctionName: beaconFunctionName(options.project, options.env), InvocationType: 'RequestResponse' }),
  );
  const result = { statusCode: out?.StatusCode as number | undefined, functionError: out?.FunctionError as string | undefined };
  if (result.functionError) throw new Error(`Beacon function returned an error (${result.functionError})`);
  log(deps, `[beacon] invoked (status ${result.statusCode})`);
  return result;
}

