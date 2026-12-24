// @intent api-medusa compiles CommonJS (Node16); @thonnas/contracts is ESM, so
// a type-only import needs an explicit resolution-mode attribute (TS1541).
import type { DomainEventEnvelope, ThonnasEvents } from '@thonnas/contracts' with { 'resolution-mode': 'import' };
import type { SnsPublishClient, TmEventsSnsConfig } from './config.js';

/** @intent Publish catalog envelopes to SNS with eventType message attributes */
export function createSnsThonnasEvents(
  client: SnsPublishClient,
  config: TmEventsSnsConfig,
): ThonnasEvents {
  return {
    async publish<T>(envelope: DomainEventEnvelope<T>): Promise<void> {
      if (!config.topicArn) {
        throw new Error('TM_EVENTS_SNS_TOPIC_ARN is required to publish');
      }
      const attributes: Record<string, { DataType: 'String'; StringValue: string }> = {
        eventType: { DataType: 'String', StringValue: envelope.eventType },
      };
      if (envelope.aggregateId) {
        attributes.aggregateId = { DataType: 'String', StringValue: envelope.aggregateId };
      }
      await client.publish({
        TopicArn: config.topicArn,
        Message: JSON.stringify(envelope),
        MessageAttributes: attributes,
      });
    },
  };
}

