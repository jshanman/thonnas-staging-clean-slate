// @intent Which local AWS emulator the project uses, and how queue-sns talks to it (FEAT-001). No dependencies, no AWS calls.
import { readFileSync } from 'node:fs';
import path from 'node:path';

export const SELECTION_VARIABLE = 'INFRA_CDK_AWS_EMULATOR';
export const EMULATOR_KEY = 'infra-aws-emulator';
export const DEFAULT_SELECTION = 'infra-localstack';
/** In-network URL of the AWS Emulator: the TLS proxy, which containers verify with the proxy CA. */
export const EMULATOR_CONTAINER_ENDPOINT = 'https://infra-aws-emulator:9297';
export const LOCALSTACK_CONTAINER_ENDPOINT = 'http://infra-localstack:4566';

type Env = Record<string, string | undefined>;

const nonEmpty = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;

/** Same order as infra-docker and infra-cdk: the environment, project/config.json (development, then default), then infra-localstack. */
export function selectedEmulator(
  projectRoot: string,
  env: Env = process.env,
  readFile: (file: string) => string = (file) => readFileSync(file, 'utf8'),
): string {
  const fromEnv = nonEmpty(env[SELECTION_VARIABLE]);
  if (fromEnv) return fromEnv;
  try {
    const config = JSON.parse(readFile(path.join(projectRoot, 'project', 'config.json'))) as Record<string, Record<string, unknown> | undefined>;
    const fromConfig = nonEmpty(config.development?.[SELECTION_VARIABLE]) ?? nonEmpty(config.default?.[SELECTION_VARIABLE]);
    if (fromConfig) return fromConfig;
  } catch {
    // a missing or unreadable file means the project sets nothing
  }
  return DEFAULT_SELECTION;
}

export const isEmulatorSelected = (projectRoot: string, env: Env = process.env, readFile?: (file: string) => string): boolean =>
  selectedEmulator(projectRoot, env, readFile) === EMULATOR_KEY;

/**
 * Endpoint for the exported values and for the clients. With the AWS Emulator selected a stale LocalStack default
 * (config resolve writes manifest defaults into .env) is ignored; INFRA_AWS_EMULATOR_ENDPOINT may override the URL.
 */
export function resolveContainerEndpoint(projectRoot: string, env: Env = process.env, readFile?: (file: string) => string): string {
  if (isEmulatorSelected(projectRoot, env, readFile)) {
    return nonEmpty(env.INFRA_AWS_EMULATOR_ENDPOINT) ?? EMULATOR_CONTAINER_ENDPOINT;
  }
  return nonEmpty(env.INFRA_LOCALSTACK_ENDPOINT) ?? nonEmpty(env.AWS_ENDPOINT_URL) ?? LOCALSTACK_CONTAINER_ENDPOINT;
}

/** The compose service passes the generated credentials file only when the AWS Emulator is selected. */
export const usesEmulatorCredentials = (env: Env = process.env): boolean => nonEmpty(env.AWS_SHARED_CREDENTIALS_FILE) !== undefined;

/**
 * @intent Verify-only provisioning is an explicit mode (QUEUE_SNS_MODE=verify, set by the compose service only when the AWS Emulator is
 * selected), never inferred from a credentials file: a developer with AWS_SHARED_CREDENTIALS_FILE set must still get provisioning.
 */
export const isVerifyOnly = (env: Env = process.env): boolean => nonEmpty(env.QUEUE_SNS_MODE)?.toLowerCase() === 'verify';

/** @intent AC-4.4: an operation the emulator does not implement (HTTP 501) must end the run with a clear error, not look like success */
export function explainAwsError(error: unknown, operation: string, endpoint: string | undefined): Error {
  const status = (error as { $metadata?: { httpStatusCode?: number } })?.$metadata?.httpStatusCode;
  const name = (error as Error)?.name ?? 'Error';
  const message = (error as Error)?.message ?? String(error);
  if (status === 501 || /not implemented|NotImplemented/i.test(`${name} ${message}`)) {
    return new Error(`queue-sns: ${operation} is not implemented by the emulator at ${endpoint ?? 'AWS'} (HTTP ${status ?? 501}): ${message}`);
  }
  if (name === 'AccessDenied' || status === 403) {
    return new Error(`queue-sns: ${operation} was denied by the emulator at ${endpoint ?? 'AWS'}: ${message}. With the AWS Emulator selected the generated credentials file must be used.`);
  }
  return new Error(`queue-sns: ${operation} failed at ${endpoint ?? 'AWS'} (${name}): ${message}`);
}

export type BusVerifier = {
  topicExists(topicArn: string): Promise<boolean>;
  queueExists(queueName: string): Promise<boolean>;
};

export type VerifyResult = { found: string[]; missing: string[] };

/**
 * @intent With the emulator, infra-cdk's apply created the topic, queues and DLQs; provisioning only checks that they exist.
 * Names the plan expects come from queue-sns's own plan, so a mismatch with what apply created shows up here.
 */
export async function verifyEventsBusPlan(
  plan: { topicArn: string; queues: Array<{ queueName: string; dlqName: string }> },
  verifier: BusVerifier,
): Promise<VerifyResult> {
  const found: string[] = [];
  const missing: string[] = [];
  const check = async (label: string, exists: Promise<boolean>) => (await exists ? found : missing).push(label);
  await check(`topic ${plan.topicArn}`, verifier.topicExists(plan.topicArn));
  for (const queue of plan.queues) {
    await check(`queue ${queue.queueName}`, verifier.queueExists(queue.queueName));
    await check(`queue ${queue.dlqName}`, verifier.queueExists(queue.dlqName));
  }
  return { found, missing };
}

