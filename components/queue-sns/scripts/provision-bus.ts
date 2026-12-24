#!/usr/bin/env node
// @intent Create the SNS topic, SQS queues/DLQs, and filtered subscriptions (idempotent)
import {
  CreateQueueCommand,
  GetQueueAttributesCommand,
  GetQueueUrlCommand,
  SQSClient,
  SetQueueAttributesCommand,
} from '@aws-sdk/client-sqs';
import {
  CreateTopicCommand,
  GetTopicAttributesCommand,
  ListSubscriptionsByTopicCommand,
  SNSClient,
  SetSubscriptionAttributesCommand,
  SubscribeCommand,
} from '@aws-sdk/client-sns';
import {
  DEFAULT_MAX_RECEIVE_COUNT,
  DEFAULT_VISIBILITY_TIMEOUT_SECONDS,
  LOCALSTACK_ACCOUNT_ID,
} from './claims-to-queues.ts';
import { buildEventsBusPlan, type EventsBusPlan, type EventsBusQueue } from './events-bus-plan.ts';
import {
  explainAwsError,
  isVerifyOnly,
  resolveContainerEndpoint,
  usesEmulatorCredentials,
  verifyEventsBusPlan,
  type BusVerifier,
} from './emulator.ts';

export type BusApplier = {
  createTopic(name: string): Promise<{ topicArn: string }>;
  ensureQueue(
    name: string,
    attributes: Record<string, string>,
  ): Promise<{ queueUrl: string; queueArn: string }>;
  setQueueAttributes(queueUrl: string, attributes: Record<string, string>): Promise<void>;
  subscribe(input: {
    topicArn: string;
    queueArn: string;
    filterPolicy: Record<string, string[]>;
  }): Promise<void>;
};

export type ApplyEventsBusResult = {
  topicArn: string;
  queues: Array<{ consumerId: string; queueUrl: string; dlqUrl: string }>;
};

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function snsToSqsPolicy(topicArn: string, queueArn: string): string {
  return JSON.stringify({
    Version: '2012-10-17',
    Statement: [
      {
        Sid: 'AllowSnsPublish',
        Effect: 'Allow',
        Principal: { Service: 'sns.amazonaws.com' },
        Action: 'sqs:SendMessage',
        Resource: queueArn,
        Condition: { ArnEquals: { 'aws:SourceArn': topicArn } },
      },
    ],
  });
}

/** @intent Apply topic + DLQ + queue + SNS subscription; safe to re-run */
export async function applyEventsBusPlan(
  plan: EventsBusPlan,
  applier: BusApplier,
): Promise<ApplyEventsBusResult> {
  const { topicArn } = await applier.createTopic(plan.topicName);
  const queues: ApplyEventsBusResult['queues'] = [];
  for (const queue of plan.queues) {
    const applied = await applyQueue(queue, topicArn, applier);
    queues.push(applied);
  }
  return { topicArn, queues };
}

async function applyQueue(
  queue: EventsBusQueue,
  topicArn: string,
  applier: BusApplier,
): Promise<ApplyEventsBusResult['queues'][number]> {
  const dlq = await applier.ensureQueue(queue.dlqName, {
    MessageRetentionPeriod: String(14 * 24 * 60 * 60),
  });
  const main = await applier.ensureQueue(queue.queueName, {
    VisibilityTimeout: String(DEFAULT_VISIBILITY_TIMEOUT_SECONDS),
    RedrivePolicy: JSON.stringify({
      deadLetterTargetArn: dlq.queueArn,
      maxReceiveCount: DEFAULT_MAX_RECEIVE_COUNT,
    }),
  });
  await applier.setQueueAttributes(main.queueUrl, {
    VisibilityTimeout: String(DEFAULT_VISIBILITY_TIMEOUT_SECONDS),
    RedrivePolicy: JSON.stringify({
      deadLetterTargetArn: dlq.queueArn,
      maxReceiveCount: DEFAULT_MAX_RECEIVE_COUNT,
    }),
    Policy: snsToSqsPolicy(topicArn, main.queueArn),
  });
  const filterPolicy: Record<string, string[]> = {
    eventType: queue.filterPolicy.eventType,
  };
  if (queue.filterPolicy.aggregateId?.length) {
    filterPolicy.aggregateId = queue.filterPolicy.aggregateId;
  }
  if (filterPolicy.eventType.length > 0) {
    await applier.subscribe({
      topicArn,
      queueArn: main.queueArn,
      filterPolicy,
    });
  }
  return { consumerId: queue.consumerId, queueUrl: main.queueUrl, dlqUrl: dlq.queueUrl };
}

export function createAwsBusApplier(input: {
  region: string;
  endpoint?: string;
}): BusApplier {
  // @intent LocalStack accepts any keys; the AWS Emulator needs its generated credentials, which the SDK reads from AWS_SHARED_CREDENTIALS_FILE
  const credentials = input.endpoint && !usesEmulatorCredentials()
    ? { accessKeyId: process.env.AWS_ACCESS_KEY_ID || 'test', secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY || 'test' }
    : undefined;
  const clientConfig = {
    region: input.region,
    ...(input.endpoint ? { endpoint: input.endpoint, credentials } : {}),
  };
  const sns = new SNSClient(clientConfig);
  const sqs = new SQSClient(clientConfig);

  const getQueueArn = async (queueUrl: string): Promise<string> => {
    const out = await sqs.send(
      new GetQueueAttributesCommand({ QueueUrl: queueUrl, AttributeNames: ['QueueArn'] }),
    );
    const arn = out.Attributes?.QueueArn;
    if (!arn) throw new Error(`Queue ARN missing for ${queueUrl}`);
    return arn;
  };

  return {
    async createTopic(name) {
      const out = await sns.send(new CreateTopicCommand({ Name: name }));
      if (!out.TopicArn) throw new Error(`CreateTopic returned no ARN for ${name}`);
      return { topicArn: out.TopicArn };
    },
    async ensureQueue(name, attributes) {
      let queueUrl: string | undefined;
      try {
        const out = await sqs.send(new CreateQueueCommand({ QueueName: name, Attributes: attributes }));
        queueUrl = out.QueueUrl;
      } catch (error) {
        const message = (error as Error).name || (error as Error).message || '';
        if (!/QueueNameExists|QueueAlreadyExists/i.test(message) && !/already exists/i.test(String(error))) {
          throw error;
        }
        const existing = await sqs.send(new GetQueueUrlCommand({ QueueName: name }));
        queueUrl = existing.QueueUrl;
      }
      if (!queueUrl) throw new Error(`CreateQueue returned no URL for ${name}`);
      const queueArn = await getQueueArn(queueUrl);
      return { queueUrl, queueArn };
    },
    async setQueueAttributes(queueUrl, attributes) {
      await sqs.send(new SetQueueAttributesCommand({ QueueUrl: queueUrl, Attributes: attributes }));
    },
    async subscribe(input) {
      const listed = await sns.send(new ListSubscriptionsByTopicCommand({ TopicArn: input.topicArn }));
      const existing = (listed.Subscriptions ?? []).find(
        (sub) => sub.Protocol === 'sqs' && sub.Endpoint === input.queueArn && sub.SubscriptionArn && sub.SubscriptionArn !== 'PendingConfirmation',
      );
      const attributes = {
        RawMessageDelivery: 'true',
        FilterPolicy: JSON.stringify(input.filterPolicy),
      };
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
            AttributeValue: attributes.FilterPolicy,
          }),
        );
        return;
      }
      await sns.send(
        new SubscribeCommand({
          TopicArn: input.topicArn,
          Protocol: 'sqs',
          Endpoint: input.queueArn,
          Attributes: attributes,
        }),
      );
    },
  };
}

// @intent With the AWS Emulator, infra-cdk's apply created the resources; this only checks they exist (AC-5.4: a missing one is named)
export function createAwsBusVerifier(input: { region: string; endpoint?: string }): BusVerifier {
  const clientConfig = { region: input.region, ...(input.endpoint ? { endpoint: input.endpoint } : {}) };
  const sns = new SNSClient(clientConfig);
  const sqs = new SQSClient(clientConfig);
  return {
    async topicExists(topicArn) {
      try {
        await sns.send(new GetTopicAttributesCommand({ TopicArn: topicArn }));
        return true;
      } catch (error) {
        if (/NotFound|NonExistent/i.test((error as Error).name ?? '')) return false;
        throw explainAwsError(error, 'SNS GetTopicAttributes', input.endpoint);
      }
    },
    async queueExists(queueName) {
      try {
        await sqs.send(new GetQueueUrlCommand({ QueueName: queueName }));
        return true;
      } catch (error) {
        if (/QueueDoesNotExist|NonExistent|NotFound/i.test((error as Error).name ?? '')) return false;
        throw explainAwsError(error, 'SQS GetQueueUrl', input.endpoint);
      }
    },
  };
}

export async function waitForSns(applier: BusApplier, topicName: string, attempts = 30): Promise<{ topicArn: string }> {
  let lastError: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      return await applier.createTopic(topicName);
    } catch (error) {
      lastError = error;
      await sleep(2000);
    }
  }
  throw new Error(`LocalStack SNS was not ready: ${(lastError as Error)?.message ?? lastError}`);
}

// @intent beta runs against LocalStack (not real SNS/SQS) same as local dev
function resolveCliAccountId(env: string): string {
  const lower = env.toLowerCase();
  if (lower === 'development' || lower === 'local' || lower === 'beta') {
    return process.env.QUEUE_SNS_ACCOUNT_ID?.trim() || LOCALSTACK_ACCOUNT_ID;
  }
  return (
    process.env.QUEUE_SNS_ACCOUNT_ID?.trim() ||
    process.env.CDK_DEFAULT_ACCOUNT?.trim() ||
    process.env.AWS_ACCOUNT_ID?.trim() ||
    ''
  );
}

async function main(): Promise<void> {
  const env = process.env.THONNAS_ENV?.trim() || 'development';
  const projectRoot = process.env.THONNAS_PROJECT_ROOT?.trim() || process.cwd();
  const region =
    process.env.QUEUE_SNS_REGION?.trim() ||
    process.env.AWS_DEFAULT_REGION?.trim() ||
    process.env.AWS_REGION?.trim() ||
    process.env.INFRA_LOCALSTACK_REGION?.trim() ||
    'us-east-1';
  const endpoint =
    process.env.AWS_ENDPOINT_URL?.trim() ||
    process.env.INFRA_LOCALSTACK_ENDPOINT?.trim() ||
    (usesEmulatorCredentials() ? resolveContainerEndpoint(projectRoot) : '');
  const plan = buildEventsBusPlan({
    env,
    region,
    accountId: resolveCliAccountId(env),
    endpoint: endpoint || undefined,
    projectRoot,
  });
  if (isVerifyOnly()) {
    // @intent AWS Emulator selected (QUEUE_SNS_MODE=verify): infra-cdk's apply created the resources; check them and name any that is missing
    const verifier = createAwsBusVerifier({ region, endpoint: endpoint || undefined });
    console.log(`queue-sns: checking the resources infra-cdk's apply created at ${endpoint} (${plan.topicName})`);
    const { found, missing } = await verifyEventsBusPlan(plan, verifier);
    for (const label of found) console.log(`queue-sns: found ${label}`);
    if (missing.length > 0) {
      console.error(`queue-sns: missing after apply: ${missing.join(', ')}. Run \`thonnas start\` (the apply step) or check INFRA_CDK_EMULATOR_APPLY_STRATEGIES.`);
      process.exit(1);
    }
    return;
  }
  const applier = createAwsBusApplier({ region, endpoint: endpoint || undefined });
  console.log(`queue-sns: waiting for SNS at ${endpoint || 'aws'} (${plan.topicName})`);
  await waitForSns(applier, plan.topicName);
  const result = await applyEventsBusPlan(plan, applier);
  console.log(`queue-sns: topic ${result.topicArn}`);
  for (const queue of result.queues) {
    console.log(`queue-sns: queue ${queue.consumerId} ${queue.queueUrl} (dlq ${queue.dlqUrl})`);
  }
}

const invoked = process.argv[1] && /provision-bus\.(ts|js|mjs)$/.test(process.argv[1].replace(/\\/g, '/'));
if (invoked) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}

