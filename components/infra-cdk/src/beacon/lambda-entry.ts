import { CloudFormationClient, DescribeStacksCommand } from '@aws-sdk/client-cloudformation';
import { GetParameterCommand, SSMClient } from '@aws-sdk/client-ssm';
import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { createHandler, type BeaconManifest, type HandlerDeps, type HandlerResult, type PostRequest, type PostResponse } from './handler';
import { probeStacks } from './health-probe';
import { parseBeaconState, type BeaconState } from './state';

// @intent FEAT-010: the Lambda file (bundled by esbuild into dist/beacon-handler/index.js). Real dependencies only; logic lives in handler.ts.
// Every run reads state.json (project, deployment, registry, manifest) from S3; absent or invalid state means silent.

type Env = Record<string, string | undefined>;

export const fetchPost = async (request: PostRequest): Promise<PostResponse> => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), request.timeoutMs);
  try {
    const response = await fetch(request.url, {
      method: 'POST',
      headers: request.headers,
      body: request.body,
      signal: controller.signal,
    });
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      body = undefined;
    }
    return { status: response.status, body };
  } finally {
    clearTimeout(timer);
  }
};

/** The handler env derived from the state object (non-secret). */
export function envFromState(base: Env, state: BeaconState): Env {
  return {
    ...base,
    BEACON_PROJECT_ID: state.projectId,
    BEACON_ENV: state.env,
    BEACON_DEPLOYMENT_ID: state.deploymentId,
    BEACON_REGISTRY_URL: state.registryUrl,
  };
}

/** The manifest comes from the same object as the deployment id, so they can never disagree. */
export const manifestFromState = (state: BeaconState): BeaconManifest => ({ deployedAt: state.deployedAt, packages: state.packages });

export async function readStateFromS3(env: Env): Promise<BeaconState | undefined> {
  if (!env.BEACON_STATE_BUCKET || !env.BEACON_STATE_KEY) return undefined;
  const region = env.AWS_REGION ?? env.AWS_DEFAULT_REGION;
  try {
    const out = await new S3Client({ region }).send(new GetObjectCommand({ Bucket: env.BEACON_STATE_BUCKET, Key: env.BEACON_STATE_KEY }));
    return parseBeaconState(await out.Body?.transformToString());
  } catch {
    return undefined;
  }
}

export function buildRealDeps(env: Env, overrides: Partial<HandlerDeps> = {}): HandlerDeps {
  const region = env.AWS_REGION ?? env.AWS_DEFAULT_REGION;
  const stackNames = (env.BEACON_PROBE_STACKS ?? '')
    .split(',')
    .map((name) => name.trim())
    .filter(Boolean);
  return {
    env,
    now: () => new Date(),
    post: fetchPost,
    probe: async () => {
      const cfn = new CloudFormationClient({ region });
      return probeStacks(stackNames, async (name) => {
        const out = await cfn.send(new DescribeStacksCommand({ StackName: name }));
        return out.Stacks?.[0];
      });
    },
    getSecret: async () => {
      const name = env.BEACON_SECRET_PARAM;
      if (!name) return undefined;
      const out = await new SSMClient({ region }).send(new GetParameterCommand({ Name: name, WithDecryption: true }));
      return out.Parameter?.Value;
    },
    log: (message) => console.log(message),
    ...overrides,
  };
}

/** One run: read state, then ping. Dependencies are injectable for tests. */
export async function runBeacon(
  env: Env,
  readState: (env: Env) => Promise<BeaconState | undefined> = readStateFromS3,
  makeDeps: (env: Env, overrides: Partial<HandlerDeps>) => HandlerDeps = buildRealDeps,
): Promise<HandlerResult> {
  const state = await readState(env);
  if (!state) {
    console.log('beacon: no valid state, staying silent');
    return { pings: 0, silent: 'state' };
  }
  const runEnv = envFromState(env, state);
  return createHandler(makeDeps(runEnv, { readManifest: async () => manifestFromState(state) }))();
}

export const handler = async (): Promise<HandlerResult> => {
  try {
    return await runBeacon(process.env);
  } catch {
    return { pings: 0, silent: 'unexpected' };
  }
};

