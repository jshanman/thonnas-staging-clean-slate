import {
  createAwsSnsPublishClient,
  createAwsSqsReceiveClient,
} from '../modules/tm-events-sns/aws-clients.js';
import { readTmEventsSnsConfig } from '../modules/tm-events-sns/config.js';
import type { SqsReceiveClient } from '../modules/tm-events-sns/config.js';
import {
  bindTmEventsSnsProcessShutdown,
  createSqsThonnasEventConsumer,
  type SqsThonnasEventConsumer,
} from '../modules/tm-events-sns/consumer.js';
import { createSnsThonnasEvents } from '../modules/tm-events-sns/adapter.js';
import {
  createDeferredCatalogSkuLookup,
  resolveMedusaQueryContainer,
} from '../modules/tm-events-sns/deferred-sku-lookup.js';

type SubscriberArgs = {
  container?: {
    resolve: (key: unknown) => unknown;
  };
};

let started = false;
let poller: SqsThonnasEventConsumer | undefined;
let booting: Promise<void> | undefined;
let rememberedContainer: SubscriberArgs['container'] | undefined;

export type TmEventsSnsPoller = SqsThonnasEventConsumer;

/**
 * Medusa subscriber file (locked consume path). Starts an in-process SQS long-poll once.
 * Hosts inject an SQS client; unit tests call startTmEventsSnsPoller with a fake.
 */
export function startTmEventsSnsPoller(
  client: SqsReceiveClient,
  config: {
    region: string;
    topicArn: string;
    consumerId: string;
    envName?: string;
    queueUrl?: string;
    endpoint?: string;
  },
): TmEventsSnsPoller {
  if (started) {
    throw new Error('tm-events-sns poller already started');
  }
  started = true;
  poller = createSqsThonnasEventConsumer(client, config);
  bindTmEventsSnsProcessShutdown(poller);
  return poller;
}

export function resetTmEventsSnsPollerForTests(): void {
  started = false;
  poller = undefined;
  booting = undefined;
  rememberedContainer = undefined;
}

function rememberContainer(container?: SubscriberArgs['container']): void {
  if (container) {
    rememberedContainer = container;
  }
}

function envConfig() {
  return readTmEventsSnsConfig({
    get: (key) => process.env[key] as never,
  });
}

async function wireGuestClaim(consumer: TmEventsSnsPoller): Promise<void> {
  const { registerTmEcommerceGuestClaim } = await import('../modules/tm-ecommerce/guest-claim.js');
  const { getSharedLedgerStore } = await import('../modules/tm-ecommerce/entitlement.ledger.js');
  const config = envConfig();
  const sns = await createAwsSnsPublishClient(config);
  const events = sns ? createSnsThonnasEvents(sns, config) : { publish: async () => undefined };
  const skuLookup = createDeferredCatalogSkuLookup({
    resolveContainer: () => resolveMedusaQueryContainer(rememberedContainer),
  });
  registerTmEcommerceGuestClaim({
    consumer,
    ledger: getSharedLedgerStore(),
    // Guest-claim only reads permissionIds; the catalog record has extra sale fields.
    skuLookup: skuLookup as import('../modules/tm-ecommerce/entitlement.service.js').EntitlementSkuLookup,
    events,
  });
}

export default async function tmEventsSnsSubscriber(args?: SubscriberArgs): Promise<void> {
  rememberContainer(args?.container);
  if (booting) {
    await booting;
    return;
  }
  booting = (async () => {
    const config = {
      ...envConfig(),
      consumerId: process.env.TM_EVENTS_SNS_CONSUMER_ID?.trim() || 'tm-ecommerce-guest-claim',
    };
    const client = await createAwsSqsReceiveClient(config);
    if (!client || !config.topicArn) return;
    const running =
      poller ??
      startTmEventsSnsPoller(client, {
        region: config.region,
        topicArn: config.topicArn,
        consumerId: config.consumerId,
        envName: config.envName,
        queueUrl: config.queueUrl?.trim() || undefined,
        endpoint: config.endpoint,
      });
    try {
      await wireGuestClaim(running);
    } catch (error) {
      console.error('tm-events-sns: guest-claim wiring skipped', error);
    }
    if (running.hasHandlers()) {
      await running.start();
    }
  })();
  await booting;
}

// @intent Medusa loads this file at process start; begin polling without waiting for a domain event
if (process.env.NODE_ENV !== 'test' && process.env.JEST_WORKER_ID == null) {
  void tmEventsSnsSubscriber();
}

export const config = {
  event: 'tm-events-sns.start',
};

