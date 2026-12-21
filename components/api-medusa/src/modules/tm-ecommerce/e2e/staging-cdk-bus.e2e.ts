/**
 * Prove FEAT-001 handlers on the CDK staging bus (not e2e-* and not LocalStack).
 * Attaches to existing {env}-thonnas-events / {env}-thonnas-{consumerId} names.
 */
import assert from 'node:assert/strict';
import { after, afterEach, before, describe, it } from 'node:test';
import { ListTopicsCommand, SNSClient } from '@aws-sdk/client-sns';
import { GetQueueUrlCommand, SQSClient } from '@aws-sdk/client-sqs';
import type { ThonnasEvents } from '@thonnas/contracts';
import { USER_EVENT_TYPES } from '@thonnas/contracts';
import type { CatalogProductRecord } from '../catalog.types.ts';
import { createCatalogSkuLookup, createCartFacade, memoryCartStore } from '../cart.service.ts';
import { createCheckoutFacade, memoryOrderStore } from '../checkout.service.ts';
import { applyStripeFixture } from '../checkout.webhook.ts';
import { memoryLedgerStore } from '../entitlement.ledger.ts';
import { registerTmEcommerceGuestClaim } from '../guest-claim.ts';
import type { PaymentProviderPort } from '../payment.port.ts';
import {
  createSnsThonnasEvents,
  createSqsThonnasEventConsumer,
  type SqsThonnasEventConsumer,
} from '../../tm-events-sns/index.ts';
import {
  memoryCommerceBagStore,
  registerTmUserEntitlementsConsumer,
} from '../../../../../api-nest/src/modules/tm-user/entitlements.consumer.ts';
import {
  ENTITLEMENTS_ID,
  GUEST_CLAIM_ID,
  purgeBus,
  receiveAndDelete,
  waitUntil,
  type ProvisionedBus,
} from './localstack.ts';
import { e2eSnsClient, e2eSqsClient } from './sdk-clients.ts';

const ENV = process.env.THONNAS_ENV?.trim() || 'staging';
const REGION = process.env.AWS_REGION || process.env.AWS_DEFAULT_REGION || 'us-east-1';

const STARTER: CatalogProductRecord = {
  id: 'prod_starter',
  name: 'Starter',
  productType: 'digital',
  currency: 'usd',
  channels: ['web'],
  skus: [
    {
      sku: 'TM-STARTER',
      paymentKind: 'one_time',
      currency: 'usd',
      channelPrices: { web: 999 },
      storeIds: { web: { stripePriceId: 'price_web' } },
      permissionIds: ['tm.starter'],
    },
  ],
};

function payment(): PaymentProviderPort {
  return {
    async startOneTime() {
      return { clientSecret: 'cs_test_abc' };
    },
    async startSubscription() {
      return { clientSecret: 'cs_test_sub', subscriptionId: 'sub_test_1' };
    },
  };
}

function skuLookup() {
  return createCatalogSkuLookup({
    async list() {
      return [STARTER];
    },
    async get(id) {
      return STARTER.id === id ? STARTER : null;
    },
  });
}

// @intent Bind the already-applied CDK bus; do not create e2e-* resources
async function attachCdkBus(): Promise<ProvisionedBus> {
  const sns = new SNSClient({ region: REGION });
  const sqs = new SQSClient({ region: REGION });
  const topicName = `${ENV}-thonnas-events`;
  const listed = await sns.send(new ListTopicsCommand({}));
  const topicArn = listed.Topics?.map((t) => t.TopicArn ?? '').find((arn) => arn.endsWith(`:${topicName}`));
  if (!topicArn) {
    throw new Error(`CDK topic ${topicName} not found in ${REGION}`);
  }

  const queues: ProvisionedBus['queues'] = {};
  for (const id of [GUEST_CLAIM_ID, ENTITLEMENTS_ID]) {
    const queueName = `${ENV}-thonnas-${id}`;
    const dlqName = `${queueName}-dlq`;
    const main = await sqs.send(new GetQueueUrlCommand({ QueueName: queueName }));
    const dlq = await sqs.send(new GetQueueUrlCommand({ QueueName: dlqName }));
    if (!main.QueueUrl || !dlq.QueueUrl) {
      throw new Error(`CDK queue missing for ${id}`);
    }
    queues[id] = {
      queueUrl: main.QueueUrl,
      queueArn: main.QueueUrl.replace('https://sqs.', 'arn:aws:sqs:').replace('.amazonaws.com/', ':').replace('/', ':'),
      dlqUrl: dlq.QueueUrl,
      queueName,
    };
  }

  return { region: REGION, topicArn, topicName, queues, sns, sqs };
}

describe(`tm-ecommerce CDK ${ENV} bus handlers`, { concurrency: 1, timeout: 180_000 }, () => {
  let bus: ProvisionedBus;
  let events: ThonnasEvents;
  const pollers: SqsThonnasEventConsumer[] = [];
  const fired: string[] = [];

  async function startConsumer(consumerId: string): Promise<SqsThonnasEventConsumer> {
    const queueUrl = bus.queues[consumerId]?.queueUrl;
    assert.ok(queueUrl, `missing queue for ${consumerId}`);
    const consumer = createSqsThonnasEventConsumer(
      e2eSqsClient(undefined, bus.region),
      {
        region: bus.region,
        topicArn: bus.topicArn,
        envName: ENV,
        consumerId,
        queueUrl,
      },
      {
        logger: { error() {} },
        longPollSeconds: 2,
        visibilityTimeoutSeconds: 15,
        handlerTimeoutMs: 10_000,
        drainTimeoutMs: 15_000,
      },
    );
    pollers.push(consumer);
    return consumer;
  }

  async function stopPollers(): Promise<void> {
    const running = pollers.splice(0);
    await Promise.all(running.map((c) => c.stop()));
  }

  before(async () => {
    bus = await attachCdkBus();
    events = createSnsThonnasEvents(e2eSnsClient(undefined, bus.region), {
      region: bus.region,
      topicArn: bus.topicArn,
      envName: ENV,
    });
    await purgeBus(bus);
  });

  afterEach(async () => {
    await stopPollers();
    fired.length = 0;
    for (const q of Object.values(bus.queues)) {
      await receiveAndDelete(bus.sqs, q.queueUrl, 1);
      await receiveAndDelete(bus.sqs, q.dlqUrl, 0);
    }
  });

  after(async () => {
    await stopPollers();
  });

  it('logged-in checkout publishes granted and entitlements subscriber applies permissionIds', async () => {
    const bags = memoryCommerceBagStore();
    const entitlements = await startConsumer(ENTITLEMENTS_ID);
    entitlements.register('commerce.entitlement.granted', async () => {
      fired.push('tm-user-entitlements:granted');
    });
    registerTmUserEntitlementsConsumer({ consumer: entitlements, bags, events });
    await entitlements.start();

    const lookup = skuLookup();
    const cartStore = memoryCartStore();
    const checkout = createCheckoutFacade({
      cartStore,
      orderStore: memoryOrderStore(),
      payment: payment(),
      skuLookup: lookup,
      ledger: memoryLedgerStore(),
      events,
    });
    const cartApi = createCartFacade(cartStore, lookup);
    const cart = await cartApi.createCart('web');
    await cartApi.addLine(cart.id, 'TM-STARTER', 1);
    const paid = await checkout.checkoutOneTime({
      cartId: cart.id,
      email: 'member-stg@example.com',
      userId: 'user-logged-in-stg',
    });
    await applyStripeFixture(checkout, {
      type: 'payment_intent.succeeded',
      confirmationSecret: paid.confirmationSecret,
    });
    await waitUntil(
      'logged-in grant applied',
      async () => (await bags.load('user-logged-in-stg')).permissionIds.includes('tm.starter'),
      60_000,
    );
    assert.equal(fired.includes('tm-user-entitlements:granted'), true);
  });

  it('guest purchase then user.registered fires guest-claim, republishes granted, and entitlements applies the bag', async () => {
    const bags = memoryCommerceBagStore();
    const lookup = skuLookup();
    const ledger = memoryLedgerStore();
    const cartStore = memoryCartStore();
    const checkout = createCheckoutFacade({
      cartStore,
      orderStore: memoryOrderStore(),
      payment: payment(),
      skuLookup: lookup,
      ledger,
      events,
    });
    const guestClaim = await startConsumer(GUEST_CLAIM_ID);
    const entitlements = await startConsumer(ENTITLEMENTS_ID);
    guestClaim.register('user.registered', async () => {
      fired.push('tm-ecommerce-guest-claim:user.registered');
    });
    entitlements.register('commerce.entitlement.granted', async () => {
      fired.push('tm-user-entitlements:granted');
    });
    registerTmEcommerceGuestClaim({
      consumer: guestClaim,
      ledger,
      skuLookup: lookup,
      events,
    });
    registerTmUserEntitlementsConsumer({ consumer: entitlements, bags, events });
    await guestClaim.start();
    await entitlements.start();

    const cartApi = createCartFacade(cartStore, lookup);
    const cart = await cartApi.createCart('web');
    await cartApi.addLine(cart.id, 'TM-STARTER', 1);
    const guest = await checkout.checkoutOneTime({
      cartId: cart.id,
      email: 'Guest.Stg@Example.com',
    });
    await applyStripeFixture(checkout, {
      type: 'payment_intent.succeeded',
      confirmationSecret: guest.confirmationSecret,
    });
    assert.equal((await ledger.listPurchasesByEmail('guest.stg@example.com'))[0]?.userId, null);

    await events.publish({
      eventType: USER_EVENT_TYPES.registered,
      aggregateId: 'user-claimed-stg',
      occurredAt: new Date().toISOString(),
      payload: { userId: 'user-claimed-stg', email: 'guest.stg@example.com' },
    });

    await waitUntil(
      'guest claim attached',
      async () =>
        (await ledger.listPurchasesByEmail('guest.stg@example.com'))[0]?.userId === 'user-claimed-stg',
      60_000,
    );
    await waitUntil(
      'claimed grant applied',
      async () => (await bags.load('user-claimed-stg')).permissionIds.includes('tm.starter'),
      60_000,
    );
    assert.equal(fired.includes('tm-ecommerce-guest-claim:user.registered'), true);
    assert.equal(fired.includes('tm-user-entitlements:granted'), true);
    const rows = await ledger.listEntitlementsByUserId('user-claimed-stg');
    assert.equal(rows.length, 1);
    assert.equal(rows[0]?.permissionId, 'tm.starter');
  });
});

