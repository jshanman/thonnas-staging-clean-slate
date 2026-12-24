import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { DomainEventEnvelope } from '@thonnas/contracts';
import { createSqsThonnasEventConsumer, parseSqsEnvelope } from './consumer.js';
import type { SqsReceiveClient } from './config.js';

function envelope(overrides: Partial<DomainEventEnvelope> = {}): DomainEventEnvelope {
  return {
    eventType: 'commerce.entitlement.granted',
    aggregateId: 'u1',
    payload: { userId: 'u1' },
    occurredAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('createSqsThonnasEventConsumer', () => {
  it('dispatches matching eventType and deletes the message', async () => {
    let deleted = false;
    const client: SqsReceiveClient = {
      async receive() {
        return [{ body: JSON.stringify(envelope()), receiptHandle: 'rh-1', messageId: 'm1' }];
      },
      async delete() {
        deleted = true;
      },
    };
    const seen: string[] = [];
    const consumer = createSqsThonnasEventConsumer(client, {
      region: 'us-east-1',
      topicArn: 'arn:aws:sns:us-east-1:1:topic',
      consumerId: 'tm-user-entitlements',
      envName: 'development',
    });
    consumer.register('commerce.entitlement.granted', async (e) => {
      seen.push(e.eventType);
    });
    await consumer.pollOnce();
    assert.deepEqual(seen, ['commerce.entitlement.granted']);
    assert.equal(deleted, true);
    assert.equal(consumer.queueUrl, 'https://sqs.us-east-1.amazonaws.com/1/dv-thonnas-tm-user-entitlements');
  });

  it('does not delete on handler error and continues the batch', async () => {
    const deleted: string[] = [];
    const logs: string[] = [];
    const client: SqsReceiveClient = {
      async receive() {
        return [
          { body: JSON.stringify(envelope({ correlationId: 'c-bad' })), receiptHandle: 'bad', messageId: 'm-bad' },
          { body: JSON.stringify(envelope({ correlationId: 'c-ok' })), receiptHandle: 'ok', messageId: 'm-ok' },
        ];
      },
      async delete(input) {
        deleted.push(input.ReceiptHandle);
      },
    };
    const consumer = createSqsThonnasEventConsumer(
      client,
      {
        region: 'us-east-1',
        topicArn: 'arn:aws:sns:us-east-1:1:topic',
        consumerId: 'tm-user-entitlements',
        envName: 'development',
      },
      {
        logger: {
          error(message, fields) {
            logs.push(`${message}:${fields?.correlationId ?? ''}`);
          },
        },
      },
    );
    consumer.register('commerce.entitlement.granted', async (e) => {
      if (e.correlationId === 'c-bad') throw new Error('boom');
    });
    await consumer.pollOnce();
    assert.deepEqual(deleted, ['ok']);
    assert.equal(logs.some((line) => line.includes('handler failed') && line.includes('c-bad')), true);
  });

  it('does not delete when the handler exceeds timeout', async () => {
    let deleted = false;
    let release!: () => void;
    const hang = new Promise<void>((resolve) => {
      release = resolve;
    });
    const client: SqsReceiveClient = {
      async receive() {
        return [{ body: JSON.stringify(envelope()), receiptHandle: 'slow', messageId: 'm-slow' }];
      },
      async delete() {
        deleted = true;
      },
    };
    const consumer = createSqsThonnasEventConsumer(
      client,
      {
        region: 'us-east-1',
        topicArn: 'arn:aws:sns:us-east-1:1:topic',
        consumerId: 'tm-user-entitlements',
        envName: 'development',
      },
      { handlerTimeoutMs: 20, logger: { error() {} } },
    );
    consumer.register('commerce.entitlement.granted', async () => hang);
    await consumer.pollOnce();
    assert.equal(deleted, false);
    release();
  });

  it('stop() ends polling and waits for in-flight handlers', async () => {
    let calls = 0;
    const client: SqsReceiveClient = {
      async receive(input) {
        calls += 1;
        if (calls === 1) {
          return [{ body: JSON.stringify(envelope()), receiptHandle: 'inflight', messageId: 'm-in' }];
        }
        await new Promise<void>((resolve) => {
          const done = () => resolve();
          input.abortSignal?.addEventListener('abort', done, { once: true });
          setTimeout(done, 200);
        });
        return [];
      },
      async delete() {},
    };
    let finished = false;
    const consumer = createSqsThonnasEventConsumer(client, {
      region: 'us-east-1',
      topicArn: 'arn:aws:sns:us-east-1:1:topic',
      consumerId: 'tm-user-entitlements',
      envName: 'development',
    });
    consumer.register('commerce.entitlement.granted', async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
      finished = true;
    });
    await consumer.start();
    await new Promise((resolve) => setTimeout(resolve, 10));
    await consumer.stop();
    assert.equal(finished, true);
  });

  it('re-resolves the queue URL from env on a later poll', async () => {
    const seen: string[] = [];
    const previousMap = process.env.QUEUE_SNS_QUEUE_URL_MAP;
    const previousEndpoint = process.env.INFRA_LOCALSTACK_ENDPOINT;
    delete process.env.QUEUE_SNS_QUEUE_URL_MAP;
    delete process.env.INFRA_LOCALSTACK_ENDPOINT;
    const client: SqsReceiveClient = {
      async receive(input) {
        seen.push(input.QueueUrl);
        return [];
      },
      async delete() {},
    };
    try {
      const consumer = createSqsThonnasEventConsumer(client, {
        region: 'us-east-1',
        topicArn: 'arn:aws:sns:us-east-1:000000000000:development-thonnas-events',
        consumerId: 'tm-ecommerce-guest-claim',
        queueUrl: 'development-thonnas-tm-ecommerce-guest-claim',
      });
      await consumer.pollOnce();
      process.env.INFRA_LOCALSTACK_ENDPOINT = 'http://infra-localstack:4566';
      process.env.QUEUE_SNS_QUEUE_URL_MAP = JSON.stringify({
        'tm-ecommerce-guest-claim':
          'http://infra-localstack:4566/000000000000/development-thonnas-tm-ecommerce-guest-claim',
      });
      await consumer.pollOnce();
      assert.equal(seen[0], 'development-thonnas-tm-ecommerce-guest-claim');
      assert.equal(
        seen[1],
        'http://infra-localstack:4566/000000000000/development-thonnas-tm-ecommerce-guest-claim',
      );
    } finally {
      if (previousMap == null) delete process.env.QUEUE_SNS_QUEUE_URL_MAP;
      else process.env.QUEUE_SNS_QUEUE_URL_MAP = previousMap;
      if (previousEndpoint == null) delete process.env.INFRA_LOCALSTACK_ENDPOINT;
      else process.env.INFRA_LOCALSTACK_ENDPOINT = previousEndpoint;
    }
  });

  it('unwraps SNS notification bodies', () => {
    const inner = envelope({ correlationId: 'corr' });
    const parsed = parseSqsEnvelope(
      JSON.stringify({ Type: 'Notification', Message: JSON.stringify(inner) }),
    );
    assert.equal(parsed.correlationId, 'corr');
    assert.equal(parsed.eventType, 'commerce.entitlement.granted');
  });
});

