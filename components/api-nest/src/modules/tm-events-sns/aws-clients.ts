import type { ConfigValueReader, SnsPublishClient, SqsReceiveClient, TmEventsSnsConfig } from './config.js';
import { readTmEventsSnsConfig } from './config.js';

/**
 * Optional AWS SDK wiring. Feature modules must not import this file.
 * Hosts that want live SNS construct clients here and pass them into createSnsThonnasEvents.
 */
export type AwsSdkFactory = {
  sns(config: TmEventsSnsConfig): SnsPublishClient;
  sqs(config: TmEventsSnsConfig): SqsReceiveClient;
};

/** @intent Document ConfigService keys without reading process.env */
export function nestConfigReader(get: ConfigValueReader['get']): ConfigValueReader {
  return { get };
}

function localstackCredentials(endpoint?: string) {
  if (!endpoint?.trim()) return undefined;
  return { accessKeyId: 'test', secretAccessKey: 'test' };
}

/** @intent Build an SNS publish client from AWS SDK when the package is installed */
export async function createAwsSnsPublishClient(
  config: TmEventsSnsConfig,
): Promise<SnsPublishClient | undefined> {
  if (!config.topicArn?.trim()) return undefined;
  try {
    const { SNSClient, PublishCommand } = await import('@aws-sdk/client-sns');
    const client = new SNSClient({
      region: config.region,
      ...(config.endpoint ? { endpoint: config.endpoint, credentials: localstackCredentials(config.endpoint) } : {}),
    });
    return {
      async publish(input) {
        await client.send(
          new PublishCommand({
            TopicArn: input.TopicArn,
            Message: input.Message,
            MessageAttributes: input.MessageAttributes,
          }),
        );
      },
    };
  } catch {
    return undefined;
  }
}

/** @intent Build an SQS receive client from AWS SDK when the package is installed */
export async function createAwsSqsReceiveClient(
  config: TmEventsSnsConfig,
): Promise<SqsReceiveClient | undefined> {
  try {
    const { SQSClient, ReceiveMessageCommand, DeleteMessageCommand } = await import('@aws-sdk/client-sqs');
    let boundEndpoint = config.endpoint;
    let boundRegion = config.region;
    let client = new SQSClient({
      region: boundRegion,
      ...(boundEndpoint ? { endpoint: boundEndpoint, credentials: localstackCredentials(boundEndpoint) } : {}),
    });
    function sdk() {
      const live = readTmEventsSnsConfig({ get: (key) => process.env[key] });
      const nextEndpoint = live.endpoint || config.endpoint;
      const nextRegion = live.region || config.region;
      if (nextEndpoint === boundEndpoint && nextRegion === boundRegion) return client;
      boundEndpoint = nextEndpoint;
      boundRegion = nextRegion;
      client = new SQSClient({
        region: boundRegion,
        ...(boundEndpoint ? { endpoint: boundEndpoint, credentials: localstackCredentials(boundEndpoint) } : {}),
      });
      return client;
    }
    return {
      async receive(input) {
        const out = await sdk().send(
          new ReceiveMessageCommand({
            QueueUrl: input.QueueUrl,
            WaitTimeSeconds: input.WaitTimeSeconds,
            VisibilityTimeout: input.VisibilityTimeout,
            MaxNumberOfMessages: input.MaxNumberOfMessages ?? 10,
          }),
          input.abortSignal ? { abortSignal: input.abortSignal } : undefined,
        );
        return (out.Messages ?? []).map((message) => ({
          body: message.Body ?? '',
          receiptHandle: message.ReceiptHandle ?? '',
          messageId: message.MessageId,
        }));
      },
      async delete(input) {
        await sdk().send(
          new DeleteMessageCommand({
            QueueUrl: input.QueueUrl,
            ReceiptHandle: input.ReceiptHandle,
          }),
        );
      },
    };
  } catch {
    return undefined;
  }
}

