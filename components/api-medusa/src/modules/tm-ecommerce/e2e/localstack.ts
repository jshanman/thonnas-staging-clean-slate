// @intent Development LocalStack: topic/queues/DLQs matching queue-sns naming for e2e
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import {
  CreateQueueCommand,
  DeleteMessageCommand,
  GetQueueAttributesCommand,
  GetQueueUrlCommand,
  PurgeQueueCommand,
  ReceiveMessageCommand,
  SQSClient,
  SendMessageCommand,
  SetQueueAttributesCommand,
} from '@aws-sdk/client-sqs';
import {
  CreateTopicCommand,
  ListSubscriptionsByTopicCommand,
  SNSClient,
  SetSubscriptionAttributesCommand,
  SubscribeCommand,
} from '@aws-sdk/client-sns';

const execFileAsync = promisify(execFile);

export const E2E_ENV = 'e2e';
export const E2E_REGION = 'us-east-1';
export const E2E_ACCOUNT = '000000000000';
export const GUEST_CLAIM_ID = 'tm-ecommerce-guest-claim';
export const ENTITLEMENTS_ID = 'tm-user-entitlements';

export type ProvisionedBus = {
  endpoint?: string;
  region: string;
  topicArn: string;
  topicName: string;
  queues: Record<string, { queueUrl: string; queueArn: string; dlqUrl: string; queueName: string }>;
  sns: SNSClient;
  sqs: SQSClient;
};

const CONTAINER = 'tm-ecommerce-e2e-localstack';

export function isLiveAws(): boolean {
  return (
    process.env.TM_ECOMMERCE_E2E_TARGET === 'aws' ||
    process.env.THONNAS_ENV === 'beta' ||
    process.env.npm_lifecycle_event === 'test:e2e:beta'
  );
}

export function busRegion(): string {
  if (isLiveAws()) {
    return process.env.AWS_REGION || process.env.AWS_DEFAULT_REGION || 'us-east-2';
  }
  return E2E_REGION;
}

function awsClientConfig(opts: { endpoint?: string; region: string }) {
  if (opts.endpoint) {
    return {
      region: opts.region,
      endpoint: opts.endpoint,
      credentials: { accessKeyId: 'test', secretAccessKey: 'test' },
    };
  }
  return { region: opts.region };
}

export function queueName(consumerId: string): string {
  return `${E2E_ENV}-thonnas-${consumerId}`;
}

export function dlqName(consumerId: string): string {
  return `${queueName(consumerId)}-dlq`;
}

export function topicName(): string {
  return `${E2E_ENV}-thonnas-events`;
}

export function pathStyleQueueUrl(endpoint: string, name: string): string {
  return `${endpoint.replace(/\/$/, '')}/${E2E_ACCOUNT}/${name}`;
}

export function rewriteQueueUrl(
  returned: string | undefined,
  endpoint: string | undefined,
  name: string,
): string {
  if (!returned) {
    if (!endpoint) throw new Error(`GetQueueUrl returned no URL for ${name}`);
    return pathStyleQueueUrl(endpoint, name);
  }
  if (!endpoint) return returned;
  try {
    const queue = new URL(returned);
    const ep = new URL(endpoint);
    if (
      queue.hostname.includes('localstack.cloud') ||
      queue.hostname === 'localhost' ||
      queue.hostname === 'localstack'
    ) {
      return `${ep.origin}${queue.pathname}`;
    }
    return returned;
  } catch {
    return pathStyleQueueUrl(endpoint, name);
  }
}

async function snsSqsReady(endpoint: string): Promise<boolean> {
  try {
    const res = await fetch(`${endpoint.replace(/\/$/, '')}/_localstack/health`, {
      signal: AbortSignal.timeout(2000),
    });
    if (!res.ok) return false;
    const body = (await res.json()) as { services?: Record<string, string> };
    return isReady(body.services?.sns) && isReady(body.services?.sqs);
  } catch {
    return false;
  }
}

function isReady(status: string | undefined): boolean {
  return status === 'available' || status === 'running';
}

async function docker(args: string[]): Promise<{ stdout: string; stderr: string }> {
  return execFileAsync('docker', args, { encoding: 'utf8' });
}

async function waitForSnsSqs(endpoint: string, timeoutMs = 60_000): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await snsSqsReady(endpoint)) return endpoint;
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`LocalStack SNS/SQS were not ready at ${endpoint} after ${timeoutMs}ms`);
}

async function containerHostPort(name: string): Promise<string | undefined> {
  try {
    const { stdout } = await docker(['port', name, '4566/tcp']);
    const match = stdout.trim().match(/:(\d+)\s*$/m);
    return match?.[1];
  } catch {
    return undefined;
  }
}

/** @intent Live beta AWS (default credential chain) or Development LocalStack */
export async function ensureBus(): Promise<{ endpoint?: string; region: string }> {
  if (isLiveAws()) {
    return { region: busRegion() };
  }
  const endpoint = await ensureLocalstack();
  return { endpoint, region: busRegion() };
}

/** @intent Reuse Development LocalStack when SNS+SQS are on; otherwise start a dedicated emulator */
export async function ensureLocalstack(): Promise<string> {
  const preferred = (process.env.INFRA_LOCALSTACK_ENDPOINT || 'http://127.0.0.1:4566').replace(
    /infra-localstack/g,
    '127.0.0.1',
  );
  if (await snsSqsReady(preferred)) return preferred;

  const existingPort = await containerHostPort(CONTAINER);
  if (existingPort) {
    try {
      await docker(['start', CONTAINER]);
    } catch {
      /* already running */
    }
    return waitForSnsSqs(`http://127.0.0.1:${existingPort}`);
  }

  const hostPort = process.env.TM_ECOMMERCE_E2E_LOCALSTACK_PORT || '4567';
  await docker([
    'run',
    '-d',
    '--name',
    CONTAINER,
    '-p',
    `${hostPort}:4566`,
    '-e',
    'SERVICES=sns,sqs',
    '-e',
    'EAGER_SERVICE_LOADING=1',
    'localstack/localstack:4.14.0',
  ]);
  return waitForSnsSqs(`http://127.0.0.1:${hostPort}`);
}

async function ensureQueue(
  sqs: SQSClient,
  endpoint: string | undefined,
  name: string,
  attributes: Record<string, string>,
): Promise<{ queueUrl: string; queueArn: string }> {
  try {
    await sqs.send(new CreateQueueCommand({ QueueName: name, Attributes: attributes }));
  } catch (error) {
    const msg = String((error as Error).name || (error as Error).message);
    if (!/QueueNameExists|already exists/i.test(msg)) throw error;
  }
  const urlOut = await sqs.send(new GetQueueUrlCommand({ QueueName: name }));
  const queueUrl = rewriteQueueUrl(urlOut.QueueUrl, endpoint, name);
  if (Object.keys(attributes).length > 0) {
    await sqs.send(new SetQueueAttributesCommand({ QueueUrl: queueUrl, Attributes: attributes }));
  }
  const attrs = await sqs.send(
    new GetQueueAttributesCommand({ QueueUrl: queueUrl, AttributeNames: ['QueueArn'] }),
  );
  const queueArn = attrs.Attributes?.QueueArn;
  if (!queueArn) throw new Error(`No QueueArn for ${name}`);
  return { queueUrl, queueArn };
}

async function subscribeQueue(
  sns: SNSClient,
  topicArn: string,
  queueArn: string,
  eventTypes: string[],
): Promise<void> {
  const listed = await sns.send(new ListSubscriptionsByTopicCommand({ TopicArn: topicArn }));
  const existing = (listed.Subscriptions ?? []).find(
    (s) => s.Protocol === 'sqs' && s.Endpoint === queueArn && s.SubscriptionArn && s.SubscriptionArn !== 'PendingConfirmation',
  );
  const filter = JSON.stringify({ eventType: eventTypes });
  if (existing?.SubscriptionArn) {
    await sns.send(
      new SetSubscriptionAttributesCommand({
        SubscriptionArn: existing.SubscriptionArn,
        AttributeName: 'RawMessageDelivery',
        AttributeValue: 'true',
      }),
    );
    await sns.send(
      new SetSubscriptionAttributesCommand({
        SubscriptionArn: existing.SubscriptionArn,
        AttributeName: 'FilterPolicy',
        AttributeValue: filter,
      }),
    );
    return;
  }
  await sns.send(
    new SubscribeCommand({
      TopicArn: topicArn,
      Protocol: 'sqs',
      Endpoint: queueArn,
      Attributes: {
        RawMessageDelivery: 'true',
        FilterPolicy: filter,
      },
    }),
  );
}

/** @intent Idempotent topic + guest-claim/entitlements queues with fast DLQ for e2e */
export async function provisionE2eBus(input: {
  endpoint?: string;
  region: string;
}): Promise<ProvisionedBus> {
  const { endpoint, region } = input;
  const sns = new SNSClient(awsClientConfig({ endpoint, region }));
  const sqs = new SQSClient(awsClientConfig({ endpoint, region }));
  const created = await sns.send(new CreateTopicCommand({ Name: topicName() }));
  const topicArn = created.TopicArn;
  if (!topicArn) throw new Error('CreateTopic returned no ARN');

  const consumers: Array<{ id: string; events: string[] }> = [
    { id: GUEST_CLAIM_ID, events: ['user.registered'] },
    {
      id: ENTITLEMENTS_ID,
      events: ['commerce.entitlement.granted', 'commerce.entitlement.revoked'],
    },
  ];
  const queues: ProvisionedBus['queues'] = {};
  for (const consumer of consumers) {
    const dlq = await ensureQueue(sqs, endpoint, dlqName(consumer.id), {
      MessageRetentionPeriod: String(14 * 24 * 60 * 60),
    });
    const main = await ensureQueue(sqs, endpoint, queueName(consumer.id), {
      VisibilityTimeout: '2',
      RedrivePolicy: JSON.stringify({
        deadLetterTargetArn: dlq.queueArn,
        maxReceiveCount: 3,
      }),
    });
    await sqs.send(
      new SetQueueAttributesCommand({
        QueueUrl: main.queueUrl,
        Attributes: {
          Policy: JSON.stringify({
            Version: '2012-10-17',
            Statement: [
              {
                Sid: 'AllowSns',
                Effect: 'Allow',
                Principal: { Service: 'sns.amazonaws.com' },
                Action: 'sqs:SendMessage',
                Resource: main.queueArn,
                Condition: { ArnEquals: { 'aws:SourceArn': topicArn } },
              },
            ],
          }),
        },
      }),
    );
    await subscribeQueue(sns, topicArn, main.queueArn, consumer.events);
    queues[consumer.id] = {
      queueUrl: main.queueUrl,
      queueArn: main.queueArn,
      dlqUrl: dlq.queueUrl,
      queueName: queueName(consumer.id),
    };
  }

  if (isLiveAws()) {
    await new Promise((r) => setTimeout(r, 1500));
  }

  return {
    endpoint,
    region,
    topicArn,
    topicName: topicName(),
    queues,
    sns,
    sqs,
  };
}

export async function purgeQueue(sqs: SQSClient, queueUrl: string): Promise<void> {
  try {
    await sqs.send(new PurgeQueueCommand({ QueueUrl: queueUrl }));
  } catch (error) {
    const msg = String((error as Error).message || '');
    if (!/PurgeQueueInProgress|does not exist/i.test(msg)) {
      await drainQueue(sqs, queueUrl);
    }
  }
}

export async function purgeBus(bus: ProvisionedBus): Promise<void> {
  for (const q of Object.values(bus.queues)) {
    await purgeQueue(bus.sqs, q.queueUrl);
    await purgeQueue(bus.sqs, q.dlqUrl);
  }
}

async function drainQueue(sqs: SQSClient, queueUrl: string): Promise<void> {
  for (let i = 0; i < 25; i += 1) {
    const out = await sqs.send(
      new ReceiveMessageCommand({
        QueueUrl: queueUrl,
        WaitTimeSeconds: 0,
        MaxNumberOfMessages: 10,
        VisibilityTimeout: 30,
      }),
    );
    if (!out.Messages?.length) return;
    for (const message of out.Messages) {
      if (message.ReceiptHandle) {
        await sqs.send(
          new DeleteMessageCommand({ QueueUrl: queueUrl, ReceiptHandle: message.ReceiptHandle }),
        );
      }
    }
  }
}

export async function sendPoison(sqs: SQSClient, queueUrl: string, body: string): Promise<void> {
  await sqs.send(new SendMessageCommand({ QueueUrl: queueUrl, MessageBody: body }));
}

export async function receiveBodies(
  sqs: SQSClient,
  queueUrl: string,
  waitSeconds = 1,
): Promise<string[]> {
  const out = await sqs.send(
    new ReceiveMessageCommand({
      QueueUrl: queueUrl,
      WaitTimeSeconds: waitSeconds,
      MaxNumberOfMessages: 10,
      VisibilityTimeout: 1,
    }),
  );
  return (out.Messages ?? []).map((m) => m.Body ?? '');
}

export async function receiveAndDelete(
  sqs: SQSClient,
  queueUrl: string,
  waitSeconds = 2,
): Promise<string[]> {
  const out = await sqs.send(
    new ReceiveMessageCommand({
      QueueUrl: queueUrl,
      WaitTimeSeconds: waitSeconds,
      MaxNumberOfMessages: 10,
      VisibilityTimeout: 30,
    }),
  );
  const bodies: string[] = [];
  for (const message of out.Messages ?? []) {
    bodies.push(message.Body ?? '');
    if (message.ReceiptHandle) {
      await sqs.send(
        new DeleteMessageCommand({ QueueUrl: queueUrl, ReceiptHandle: message.ReceiptHandle }),
      );
    }
  }
  return bodies;
}

export async function approxVisible(sqs: SQSClient, queueUrl: string): Promise<number> {
  const attrs = await sqs.send(
    new GetQueueAttributesCommand({
      QueueUrl: queueUrl,
      AttributeNames: ['ApproximateNumberOfMessages'],
    }),
  );
  return Number(attrs.Attributes?.ApproximateNumberOfMessages ?? 0);
}

export async function waitUntil(
  label: string,
  fn: () => Promise<boolean>,
  timeoutMs = 20_000,
): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await fn()) return;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`timed out waiting for ${label}`);
}

