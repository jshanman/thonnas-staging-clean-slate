import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createSnsThonnasEvents } from './adapter.js';
import type { SnsPublishClient } from './config.js';

describe('createSnsThonnasEvents', () => {
  it('publishes JSON envelope with eventType attribute', async () => {
    const calls: unknown[] = [];
    const client: SnsPublishClient = {
      async publish(input) {
        calls.push(input);
      },
    };
    const events = createSnsThonnasEvents(client, {
      region: 'us-east-1',
      topicArn: 'arn:aws:sns:us-east-1:1:topic',
    });
    await events.publish({
      eventType: 'user.registered',
      aggregateId: 'u1',
      payload: { userId: 'u1', email: 'a@b.c' },
      occurredAt: '2026-01-01T00:00:00.000Z',
    });
    assert.equal(calls.length, 1);
    const sent = calls[0] as { Message: string; MessageAttributes: Record<string, { StringValue: string }> };
    assert.equal(JSON.parse(sent.Message).eventType, 'user.registered');
    assert.equal(sent.MessageAttributes.eventType.StringValue, 'user.registered');
    assert.equal(sent.MessageAttributes.aggregateId.StringValue, 'u1');
  });
});

