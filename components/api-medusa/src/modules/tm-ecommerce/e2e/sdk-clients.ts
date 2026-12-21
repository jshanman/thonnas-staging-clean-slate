import {
  DeleteMessageCommand,
  ReceiveMessageCommand,
  SQSClient,
} from '@aws-sdk/client-sqs';
import { PublishCommand, SNSClient } from '@aws-sdk/client-sns';
import type { SnsPublishClient, SqsReceiveClient } from '../../tm-events-sns/config.ts';

function clientConfig(endpoint: string | undefined, region: string) {
  if (endpoint) {
    return {
      region,
      endpoint,
      credentials: { accessKeyId: 'test', secretAccessKey: 'test' },
    };
  }
  return { region };
}

export function e2eSnsClient(endpoint: string | undefined, region: string): SnsPublishClient {
  const client = new SNSClient(clientConfig(endpoint, region));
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
}

export function e2eSqsClient(endpoint: string | undefined, region: string): SqsReceiveClient {
  const client = new SQSClient(clientConfig(endpoint, region));
  return {
    async receive(input) {
      const out = await client.send(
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
      await client.send(
        new DeleteMessageCommand({
          QueueUrl: input.QueueUrl,
          ReceiptHandle: input.ReceiptHandle,
        }),
      );
    },
  };
}

