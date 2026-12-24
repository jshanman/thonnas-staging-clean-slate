/**
 * Local Development e2e for FEAT-001 commerce events.
 * Uses the Development LocalStack emulator (SNS+SQS) with an isolated `e2e`
 * topic/queue prefix so running compose pollers on `development-*` are not stolen.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { after, afterEach, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { GetQueueAttributesCommand } from '@aws-sdk/client-sqs';
import { ListSubscriptionsByTopicCommand } from '@aws-sdk/client-sns';
import type { DomainEventEnvelope, ThonnasEvents } from '@thonnas/contracts';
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
  type SubscriberLogger,
} from '../../tm-events-sns/index.ts';
import {
  memoryCommerceBagStore,
  registerTmUserEntitlementsConsumer,
} from '../../../../../api-nest/src/modules/tm-user/entitlements.consumer.ts';
import {
  E2E_ENV,
  ENTITLEMENTS_ID,
  GUEST_CLAIM_ID,
  dlqName,
  ensureBus,
  isLiveAws,
  provisionE2eBus,
  purgeBus,
  queueName,
  approxVisible,
  receiveAndDelete,
  sendPoison,
  topicName,
  waitUntil,
  type ProvisionedBus,
} from './localstack.ts';
import { e2eSnsClient, e2eSqsClient } from './sdk-clients.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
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

function quietLogger(): SubscriberLogger {
  return {
    error() {},
  };
}

type CapturedLog = {
  message: string;
  reason?: string;
  eventType?: string;
  correlationId?: string;
};

function capturingLogger(): { entries: CapturedLog[]; logger: SubscriberLogger } {
  const entries: CapturedLog[] = [];
  return {
    entries,
    logger: {
      error(message, fields) {
        entries.push({
          message,
          reason: fields?.reason,
          eventType: fields?.eventType,
          correlationId: fields?.correlationId,
        });
      },
    },
  };
}

function grantEnvelope(userId: string, sourcePurchaseId: string): DomainEventEnvelope {
  return {
    eventType: 'commerce.entitlement.granted',
    aggregateId: userId,
    occurredAt: new Date().toISOString(),
    payload: {
      userId,
      email: `${userId}@example.com`,
      permissionIds: ['tm.starter'],
      sku: 'TM-STARTER',
      sourcePurchaseId,
    },
  };
}

function loadClaims(relFromSlice: string): {
  publishes?: string[];
  subscribes?: Array<{ consumerId: string; events: string[]; filter?: { eventType?: string[] } }>;
} {
  return JSON.parse(readFileSync(join(HERE, relFromSlice), 'utf8')) as {
    publishes?: string[];
    subscribes?: Array<{ consumerId: string; events: string[]; filter?: { eventType?: string[] } }>;
  };
}

describe(
  `tm-ecommerce ${isLiveAws() ? 'beta AWS' : 'Development LocalStack'} events e2e`,
  { concurrency: 1, timeout: isLiveAws() ? 180_000 : 120_000 },
  () => {
  let bus: ProvisionedBus;
  let events: ThonnasEvents;
  const pollers: SqsThonnasEventConsumer[] = [];

  async function snsEvents(): Promise<ThonnasEvents> {
    return createSnsThonnasEvents(e2eSnsClient(bus.endpoint, bus.region), {
      region: bus.region,
      topicArn: bus.topicArn,
      endpoint: bus.endpoint,
      envName: E2E_ENV,
    });
  }

  async function startConsumer(consumerId: string): Promise<SqsThonnasEventConsumer> {
    return startCustomConsumer(consumerId);
  }

  async function startCustomConsumer(
    consumerId: string,
    extra: {
      logger?: SubscriberLogger;
      handlerTimeoutMs?: number;
      drainTimeoutMs?: number;
      visibilityTimeoutSeconds?: number;
      longPollSeconds?: number;
    } = {},
  ): Promise<SqsThonnasEventConsumer> {
    const queueUrl = bus.queues[consumerId]?.queueUrl;
    assert.ok(queueUrl, `missing queue for ${consumerId}`);
    const consumer = createSqsThonnasEventConsumer(
      e2eSqsClient(bus.endpoint, bus.region),
      {
        region: bus.region,
        topicArn: bus.topicArn,
        endpoint: bus.endpoint,
        envName: E2E_ENV,
        consumerId,
        queueUrl,
      },
      {
        logger: extra.logger ?? quietLogger(),
        longPollSeconds: extra.longPollSeconds ?? 1,
        visibilityTimeoutSeconds: extra.visibilityTimeoutSeconds ?? 2,
        handlerTimeoutMs: extra.handlerTimeoutMs ?? 5_000,
        drainTimeoutMs: extra.drainTimeoutMs ?? 8_000,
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
    const target = await ensureBus();
    bus = await provisionE2eBus(target);
    events = await snsEvents();
  });

  afterEach(async () => {
    await stopPollers();
    await purgeBus(bus);
  });

  after(async () => {
    await stopPollers();
  });

  it('provisions topic, queues, DLQs, and eventType filters from thonnas-events.json claims', async () => {
    const ecommerce = loadClaims('../thonnas-events.json');
    const tmUser = loadClaims(
      '../../../../../api-nest/src/modules/tm-user/thonnas-events.json',
    );
    const guest = ecommerce.subscribes?.find((s) => s.consumerId === GUEST_CLAIM_ID);
    const entitlements = tmUser.subscribes?.find((s) => s.consumerId === ENTITLEMENTS_ID);
    assert.ok(guest);
    assert.ok(entitlements);
    assert.deepEqual(guest.events, ['user.registered']);
    assert.deepEqual(entitlements.events, [
      'commerce.entitlement.granted',
      'commerce.entitlement.revoked',
    ]);
    assert.equal(bus.topicName, topicName());
    assert.equal(bus.queues[GUEST_CLAIM_ID]?.queueName, queueName(GUEST_CLAIM_ID));
    assert.equal(bus.queues[ENTITLEMENTS_ID]?.queueName, queueName(ENTITLEMENTS_ID));

    for (const id of [GUEST_CLAIM_ID, ENTITLEMENTS_ID]) {
      const attrs = await bus.sqs.send(
        new GetQueueAttributesCommand({
          QueueUrl: bus.queues[id].queueUrl,
          AttributeNames: ['QueueArn', 'RedrivePolicy'],
        }),
      );
      const redrive = JSON.parse(attrs.Attributes?.RedrivePolicy ?? '{}') as {
        deadLetterTargetArn?: string;
        maxReceiveCount?: number | string;
      };
      assert.match(String(redrive.deadLetterTargetArn), new RegExp(`${dlqName(id)}$`));
      assert.equal(Number(redrive.maxReceiveCount), 3);
      await bus.sqs.send(
        new GetQueueAttributesCommand({
          QueueUrl: bus.queues[id].dlqUrl,
          AttributeNames: ['QueueArn'],
        }),
      );
    }

    const subs = await bus.sns.send(new ListSubscriptionsByTopicCommand({ TopicArn: bus.topicArn }));
    const endpoints = (subs.Subscriptions ?? []).map((s) => s.Endpoint ?? '');
    assert.equal(endpoints.some((e) => e.endsWith(queueName(GUEST_CLAIM_ID))), true);
    assert.equal(endpoints.some((e) => e.endsWith(queueName(ENTITLEMENTS_ID))), true);
  });

  it('guest paid checkout does not publish commerce.entitlement.granted', async () => {
    const seen: string[] = [];
    const entitlements = await startConsumer(ENTITLEMENTS_ID);
    entitlements.register('commerce.entitlement.granted', async (envelope) => {
      seen.push(envelope.eventType);
    });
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
    const guest = await checkout.checkoutOneTime({
      cartId: cart.id,
      email: 'guest-no-grant@example.com',
    });
    await applyStripeFixture(checkout, {
      type: 'payment_intent.succeeded',
      confirmationSecret: guest.confirmationSecret,
    });
    await new Promise((r) => setTimeout(r, 2500));
    assert.deepEqual(seen, []);
    const leftover = await receiveAndDelete(bus.sqs, bus.queues[ENTITLEMENTS_ID].queueUrl, 1);
    assert.deepEqual(leftover, []);
  });

  it('logged-in checkout publishes granted and tm-user-entitlements applies commerce permissionIds', async () => {
    const bags = memoryCommerceBagStore();
    const entitlements = await startConsumer(ENTITLEMENTS_ID);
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
      email: 'member@example.com',
      userId: 'user-logged-in',
    });
    await applyStripeFixture(checkout, {
      type: 'payment_intent.succeeded',
      confirmationSecret: paid.confirmationSecret,
    });
    await waitUntil('logged-in grant applied', async () => {
      const bag = await bags.load('user-logged-in');
      return bag.permissionIds.includes('tm.starter');
    });
  });

  it('guest purchase then user.registered claims, grants, and updates the identity bag without HTTP', async () => {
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
      email: 'Guest.Claim@Example.com',
    });
    await applyStripeFixture(checkout, {
      type: 'payment_intent.succeeded',
      confirmationSecret: guest.confirmationSecret,
    });
    assert.equal((await ledger.listPurchasesByEmail('guest.claim@example.com'))[0]?.userId, null);

    await events.publish({
      eventType: USER_EVENT_TYPES.registered,
      aggregateId: 'user-claimed',
      occurredAt: new Date().toISOString(),
      payload: { userId: 'user-claimed', email: 'guest.claim@example.com' },
    });

    await waitUntil('guest claim attached', async () => {
      const purchases = await ledger.listPurchasesByEmail('guest.claim@example.com');
      return purchases[0]?.userId === 'user-claimed';
    });
    await waitUntil('claimed grant applied', async () => {
      const bag = await bags.load('user-claimed');
      return bag.permissionIds.includes('tm.starter');
    });
    const rows = await ledger.listEntitlementsByUserId('user-claimed');
    assert.equal(rows.length, 1);
    assert.equal(rows[0]?.permissionId, 'tm.starter');
  });

  it('user.registered with empty email is a no-op', async () => {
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
    registerTmEcommerceGuestClaim({
      consumer: guestClaim,
      ledger,
      skuLookup: lookup,
      events,
    });
    await guestClaim.start();

    const cartApi = createCartFacade(cartStore, lookup);
    const cart = await cartApi.createCart('web');
    await cartApi.addLine(cart.id, 'TM-STARTER', 1);
    const guest = await checkout.checkoutOneTime({
      cartId: cart.id,
      email: 'keep-guest@example.com',
    });
    await applyStripeFixture(checkout, {
      type: 'payment_intent.succeeded',
      confirmationSecret: guest.confirmationSecret,
    });
    await events.publish({
      eventType: USER_EVENT_TYPES.registered,
      aggregateId: 'user-empty-email',
      occurredAt: new Date().toISOString(),
      payload: { userId: 'user-empty-email', email: '' },
    });
    await new Promise((r) => setTimeout(r, 2000));
    const purchases = await ledger.listPurchasesByEmail('keep-guest@example.com');
    assert.equal(purchases[0]?.userId, null);
    assert.equal((await ledger.listEntitlementsByUserId('user-empty-email')).length, 0);
  });

  it('second user.registered and second grant are idempotent', async () => {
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
      email: 'idempotent@example.com',
    });
    await applyStripeFixture(checkout, {
      type: 'payment_intent.succeeded',
      confirmationSecret: guest.confirmationSecret,
    });
    const registered: DomainEventEnvelope<{ userId: string; email: string }> = {
      eventType: USER_EVENT_TYPES.registered,
      aggregateId: 'user-idem',
      occurredAt: new Date().toISOString(),
      payload: { userId: 'user-idem', email: 'idempotent@example.com' },
    };
    await events.publish(registered);
    await waitUntil('first claim', async () => (await bags.load('user-idem')).permissionIds.includes('tm.starter'));
    await events.publish(registered);
    await events.publish(registered);
    await new Promise((r) => setTimeout(r, 2500));
    const bag = await bags.load('user-idem');
    assert.deepEqual(bag.permissionIds, ['tm.starter']);
    assert.equal(Object.keys(bag.grantSources).length, 1);
    assert.equal((await ledger.listEntitlementsByUserId('user-idem')).length, 1);
  });

  it('refund publishes revoked and removes those permissionIds from the commerce bag', async () => {
    const bags = memoryCommerceBagStore();
    const lookup = skuLookup();
    const ledger = memoryLedgerStore();
    const cartStore = memoryCartStore();
    const orderStore = memoryOrderStore();
    const checkout = createCheckoutFacade({
      cartStore,
      orderStore,
      payment: payment(),
      skuLookup: lookup,
      ledger,
      events,
    });
    const entitlements = await startConsumer(ENTITLEMENTS_ID);
    registerTmUserEntitlementsConsumer({ consumer: entitlements, bags, events });
    await entitlements.start();

    const cartApi = createCartFacade(cartStore, lookup);
    const cart = await cartApi.createCart('web');
    await cartApi.addLine(cart.id, 'TM-STARTER', 1);
    const paid = await checkout.checkoutOneTime({
      cartId: cart.id,
      email: 'refund@example.com',
      userId: 'user-refund',
    });
    await applyStripeFixture(checkout, {
      type: 'payment_intent.succeeded',
      confirmationSecret: paid.confirmationSecret,
    });
    await waitUntil('grant before refund', async () =>
      (await bags.load('user-refund')).permissionIds.includes('tm.starter'),
    );
    await applyStripeFixture(checkout, {
      type: 'charge.refunded',
      confirmationSecret: paid.confirmationSecret,
    });
    await waitUntil('revoke applied', async () => {
      const bag = await bags.load('user-refund');
      return bag.permissionIds.length === 0 && Object.keys(bag.revokedSources).length === 1;
    });
  });

  it('SNS filters isolate guest-claim (user.registered) from entitlements (grant/revoke)', async () => {
    await events.publish({
      eventType: 'commerce.entitlement.granted',
      aggregateId: 'filter-user',
      occurredAt: new Date().toISOString(),
      payload: {
        userId: 'filter-user',
        email: 'filter@example.com',
        permissionIds: ['tm.starter'],
        sku: 'TM-STARTER',
        sourcePurchaseId: 'purchase-filter',
      },
    });
    const guestAfterGrant = await receiveAndDelete(bus.sqs, bus.queues[GUEST_CLAIM_ID].queueUrl, 2);
    assert.equal(
      guestAfterGrant.some((body) => body.includes('commerce.entitlement.granted')),
      false,
      'guest-claim queue must not receive granted',
    );
    const entitlementsAfterGrant = await receiveAndDelete(
      bus.sqs,
      bus.queues[ENTITLEMENTS_ID].queueUrl,
      2,
    );
    assert.equal(
      entitlementsAfterGrant.some((body) => body.includes('commerce.entitlement.granted')),
      true,
      'entitlements queue must receive granted',
    );

    await events.publish({
      eventType: USER_EVENT_TYPES.registered,
      aggregateId: 'filter-user',
      occurredAt: new Date().toISOString(),
      payload: { userId: 'filter-user', email: 'filter@example.com' },
    });
    const entitlementsAfterReg = await receiveAndDelete(
      bus.sqs,
      bus.queues[ENTITLEMENTS_ID].queueUrl,
      2,
    );
    assert.equal(
      entitlementsAfterReg.some((body) => body.includes('user.registered')),
      false,
      'entitlements queue must not receive user.registered',
    );
    const guestAfterReg = await receiveAndDelete(bus.sqs, bus.queues[GUEST_CLAIM_ID].queueUrl, 2);
    assert.equal(
      guestAfterReg.some((body) => body.includes('user.registered')),
      true,
      'guest-claim queue must receive user.registered',
    );
  });

  it('poison message is not deleted and lands on the DLQ without blocking later grants', async () => {
    const bags = memoryCommerceBagStore();
    const entitlements = await startConsumer(ENTITLEMENTS_ID);
    registerTmUserEntitlementsConsumer({ consumer: entitlements, bags, events });
    await entitlements.start();

    await sendPoison(bus.sqs, bus.queues[ENTITLEMENTS_ID].queueUrl, 'not-json{{{');
    await waitUntil(
      'poison on DLQ',
      async () => {
        const bodies = await receiveAndDelete(bus.sqs, bus.queues[ENTITLEMENTS_ID].dlqUrl, 1);
        return bodies.some((b) => b.includes('not-json'));
      },
      15_000,
    );

    await events.publish({
      eventType: 'commerce.entitlement.granted',
      aggregateId: 'user-after-poison',
      occurredAt: new Date().toISOString(),
      payload: {
        userId: 'user-after-poison',
        email: 'after-poison@example.com',
        permissionIds: ['tm.starter'],
        sku: 'TM-STARTER',
        sourcePurchaseId: 'purchase-after-poison',
      },
    });
    await waitUntil('grant after poison', async () =>
      (await bags.load('user-after-poison')).permissionIds.includes('tm.starter'),
    );
  });

  it('timed-out handler is not deleted and later good messages still apply', async () => {
    const bags = memoryCommerceBagStore();
    const hanging = createSqsThonnasEventConsumer(
      e2eSqsClient(bus.endpoint, bus.region),
      {
        region: bus.region,
        topicArn: bus.topicArn,
        endpoint: bus.endpoint,
        envName: E2E_ENV,
        consumerId: ENTITLEMENTS_ID,
        queueUrl: bus.queues[ENTITLEMENTS_ID].queueUrl,
      },
      {
        logger: quietLogger(),
        longPollSeconds: 1,
        visibilityTimeoutSeconds: 2,
        handlerTimeoutMs: 80,
        drainTimeoutMs: 500,
      },
    );
    pollers.push(hanging);
    hanging.register('commerce.entitlement.granted', async () => {
      await new Promise(() => {});
    });
    await hanging.start();
    await events.publish({
      eventType: 'commerce.entitlement.granted',
      aggregateId: 'user-timeout',
      occurredAt: new Date().toISOString(),
      payload: {
        userId: 'user-timeout',
        email: 'timeout@example.com',
        permissionIds: ['tm.starter'],
        sku: 'TM-STARTER',
        sourcePurchaseId: 'purchase-timeout',
      },
    });
    await waitUntil(
      'timeout message on DLQ',
      async () => {
        const bodies = await receiveAndDelete(bus.sqs, bus.queues[ENTITLEMENTS_ID].dlqUrl, 1);
        return bodies.some((b) => b.includes('user-timeout'));
      },
      15_000,
    );
    await hanging.stop();
    pollers.splice(pollers.indexOf(hanging), 1);

    const entitlements = await startConsumer(ENTITLEMENTS_ID);
    registerTmUserEntitlementsConsumer({ consumer: entitlements, bags, events });
    await entitlements.start();
    await events.publish({
      eventType: 'commerce.entitlement.granted',
      aggregateId: 'user-after-timeout',
      occurredAt: new Date().toISOString(),
      payload: {
        userId: 'user-after-timeout',
        email: 'after-timeout@example.com',
        permissionIds: ['tm.starter'],
        sku: 'TM-STARTER',
        sourcePurchaseId: 'purchase-after-timeout',
      },
    });
    await waitUntil('grant after timeout', async () =>
      (await bags.load('user-after-timeout')).permissionIds.includes('tm.starter'),
    );
  });

  it('stop() drains in-flight handlers before returning', async () => {
    let finished = false;
    let started = false;
    const consumer = createSqsThonnasEventConsumer(
      e2eSqsClient(bus.endpoint, bus.region),
      {
        region: bus.region,
        topicArn: bus.topicArn,
        endpoint: bus.endpoint,
        envName: E2E_ENV,
        consumerId: ENTITLEMENTS_ID,
        queueUrl: bus.queues[ENTITLEMENTS_ID].queueUrl,
      },
      {
        logger: quietLogger(),
        longPollSeconds: 1,
        visibilityTimeoutSeconds: 10,
        handlerTimeoutMs: 5_000,
        drainTimeoutMs: 5_000,
      },
    );
    pollers.push(consumer);
    consumer.register('commerce.entitlement.granted', async () => {
      started = true;
      await new Promise((r) => setTimeout(r, 400));
      finished = true;
    });
    await consumer.start();
    await events.publish({
      eventType: 'commerce.entitlement.granted',
      aggregateId: 'user-drain',
      occurredAt: new Date().toISOString(),
      payload: {
        userId: 'user-drain',
        email: 'drain@example.com',
        permissionIds: ['tm.starter'],
        sku: 'TM-STARTER',
        sourcePurchaseId: 'purchase-drain',
      },
    });
    await waitUntil('handler started', async () => started, 10_000);
    await consumer.stop();
    pollers.splice(pollers.indexOf(consumer), 1);
    assert.equal(finished, true);
  });

  describe('failure, timeout, and dead-letter', () => {
    it('throwing handler is not deleted, lands on DLQ, and does not block a later grant', async () => {
      const logs = capturingLogger();
      const bags = memoryCommerceBagStore();
      const consumer = await startCustomConsumer(ENTITLEMENTS_ID, { logger: logs.logger });
      consumer.register('commerce.entitlement.granted', async (envelope) => {
        if (envelope.aggregateId === 'user-throw') throw new Error('handler boom');
      });
      registerTmUserEntitlementsConsumer({ consumer, bags, events });
      await consumer.start();

      await events.publish(grantEnvelope('user-throw', 'purchase-throw'));
      await waitUntil(
        'throw on DLQ',
        async () => {
          const bodies = await receiveAndDelete(bus.sqs, bus.queues[ENTITLEMENTS_ID].dlqUrl, 1);
          return bodies.some((b) => b.includes('user-throw'));
        },
        15_000,
      );
      assert.equal(
        logs.entries.some((e) => e.reason === 'handler' && e.eventType === 'commerce.entitlement.granted'),
        true,
      );
      assert.equal((await bags.load('user-throw')).permissionIds.includes('tm.starter'), false);

      await events.publish(grantEnvelope('user-after-throw', 'purchase-after-throw'));
      await waitUntil('grant after throw', async () =>
        (await bags.load('user-after-throw')).permissionIds.includes('tm.starter'),
      );
    });

    it('transient handler failure retries and succeeds before maxReceiveCount without DLQ', async () => {
      const bags = memoryCommerceBagStore();
      let attempts = 0;
      const consumer = await startCustomConsumer(ENTITLEMENTS_ID);
      consumer.register('commerce.entitlement.granted', async (envelope) => {
        attempts += 1;
        if (attempts < 2) throw new Error('transient');
        const userId = (envelope.payload as { userId: string }).userId;
        await bags.save(userId, {
          permissionIds: ['tm.starter'],
          grantSources: {
            'purchase-retry': { permissionIds: ['tm.starter'], sku: 'TM-STARTER' },
          },
          revokedSources: {},
        });
      });
      await consumer.start();

      await events.publish(grantEnvelope('user-retry', 'purchase-retry'));
      await waitUntil('grant after retry', async () =>
        (await bags.load('user-retry')).permissionIds.includes('tm.starter'),
      );
      assert.ok(attempts >= 2);
      assert.equal(await approxVisible(bus.sqs, bus.queues[ENTITLEMENTS_ID].dlqUrl), 0);
    });

    it('parse failure and a valid grant in the same poll isolate: grant applies, poison goes to DLQ', async () => {
      const bags = memoryCommerceBagStore();
      const logs = capturingLogger();
      const consumer = await startCustomConsumer(ENTITLEMENTS_ID, { logger: logs.logger });
      registerTmUserEntitlementsConsumer({ consumer, bags, events });
      await sendPoison(bus.sqs, bus.queues[ENTITLEMENTS_ID].queueUrl, 'not-json{{{');
      await events.publish(grantEnvelope('user-batch-ok', 'purchase-batch-ok'));
      await consumer.start();

      await waitUntil('batch grant applied', async () =>
        (await bags.load('user-batch-ok')).permissionIds.includes('tm.starter'),
      );
      await waitUntil(
        'batch poison on DLQ',
        async () => {
          const bodies = await receiveAndDelete(bus.sqs, bus.queues[ENTITLEMENTS_ID].dlqUrl, 1);
          return bodies.some((b) => b.includes('not-json'));
        },
        15_000,
      );
      assert.equal(logs.entries.some((e) => e.reason === 'parse'), true);
    });

    it('JSON without eventType is a parse failure and lands on the DLQ', async () => {
      const logs = capturingLogger();
      const consumer = await startCustomConsumer(ENTITLEMENTS_ID, { logger: logs.logger });
      consumer.register('commerce.entitlement.granted', async () => {});
      await consumer.start();
      await sendPoison(
        bus.sqs,
        bus.queues[ENTITLEMENTS_ID].queueUrl,
        JSON.stringify({ payload: { userId: 'no-type' } }),
      );
      await waitUntil(
        'missing eventType on DLQ',
        async () => {
          const bodies = await receiveAndDelete(bus.sqs, bus.queues[ENTITLEMENTS_ID].dlqUrl, 1);
          return bodies.some((b) => b.includes('no-type'));
        },
        15_000,
      );
      assert.equal(logs.entries.some((e) => e.reason === 'parse'), true);
    });

    it('SNS Notification wrapper with invalid Message is a parse failure and lands on the DLQ', async () => {
      const logs = capturingLogger();
      const consumer = await startCustomConsumer(ENTITLEMENTS_ID, { logger: logs.logger });
      consumer.register('commerce.entitlement.granted', async () => {});
      await consumer.start();
      await sendPoison(
        bus.sqs,
        bus.queues[ENTITLEMENTS_ID].queueUrl,
        JSON.stringify({ Type: 'Notification', Message: 'not-an-envelope' }),
      );
      await waitUntil(
        'bad SNS wrapper on DLQ',
        async () => {
          const bodies = await receiveAndDelete(bus.sqs, bus.queues[ENTITLEMENTS_ID].dlqUrl, 1);
          return bodies.some((b) => b.includes('not-an-envelope'));
        },
        15_000,
      );
      assert.equal(logs.entries.some((e) => e.reason === 'parse'), true);
    });

    it('timed-out handler is logged as timeout and is not on the DLQ after the first attempt', async () => {
      const logs = capturingLogger();
      const consumer = await startCustomConsumer(ENTITLEMENTS_ID, {
        logger: logs.logger,
        handlerTimeoutMs: 80,
        visibilityTimeoutSeconds: 8,
        drainTimeoutMs: 200,
      });
      consumer.register('commerce.entitlement.granted', async () => {
        await new Promise(() => {});
      });
      await consumer.start();
      await events.publish(grantEnvelope('user-timeout-first', 'purchase-timeout-first'));
      await waitUntil(
        'timeout logged',
        async () => logs.entries.some((e) => e.reason === 'timeout'),
        10_000,
      );
      const dlq = await receiveAndDelete(bus.sqs, bus.queues[ENTITLEMENTS_ID].dlqUrl, 0);
      assert.equal(
        dlq.some((b) => b.includes('user-timeout-first')),
        false,
        'first timeout must not skip straight to the DLQ',
      );
    });

    it('stop() returns when drain times out on a hanging handler', async () => {
      const logs = capturingLogger();
      let started = false;
      const consumer = await startCustomConsumer(ENTITLEMENTS_ID, {
        logger: logs.logger,
        handlerTimeoutMs: 500,
        drainTimeoutMs: 150,
        visibilityTimeoutSeconds: 30,
      });
      consumer.register('commerce.entitlement.granted', async () => {
        started = true;
        await new Promise(() => {});
      });
      await consumer.start();
      await events.publish(grantEnvelope('user-drain-timeout', 'purchase-drain-timeout'));
      await waitUntil('hanging handler started', async () => started, 10_000);
      const t0 = Date.now();
      await consumer.stop();
      pollers.splice(pollers.indexOf(consumer), 1);
      assert.ok(Date.now() - t0 < 3_000, 'stop() must not wait for the hanging handler');
      assert.equal(logs.entries.some((e) => e.reason === 'drain'), true);
    });

    it('guest-claim handler failure uses the guest-claim DLQ only', async () => {
      const logs = capturingLogger();
      const lookup = skuLookup();
      const ledger = memoryLedgerStore();
      const guestClaim = await startCustomConsumer(GUEST_CLAIM_ID, { logger: logs.logger });
      guestClaim.register('user.registered', async () => {
        throw new Error('guest-claim boom');
      });
      registerTmEcommerceGuestClaim({
        consumer: guestClaim,
        ledger,
        skuLookup: lookup,
        events,
      });
      await guestClaim.start();

      await events.publish({
        eventType: USER_EVENT_TYPES.registered,
        aggregateId: 'user-guest-fail',
        occurredAt: new Date().toISOString(),
        payload: { userId: 'user-guest-fail', email: 'guest-fail@example.com' },
      });
      await waitUntil(
        'guest-claim DLQ',
        async () => {
          const bodies = await receiveAndDelete(bus.sqs, bus.queues[GUEST_CLAIM_ID].dlqUrl, 1);
          return bodies.some((b) => b.includes('user-guest-fail'));
        },
        15_000,
      );
      assert.equal(logs.entries.some((e) => e.reason === 'handler'), true);
      const entitlementsDlq = await receiveAndDelete(bus.sqs, bus.queues[ENTITLEMENTS_ID].dlqUrl, 0);
      assert.equal(entitlementsDlq.some((b) => b.includes('user-guest-fail')), false);
    });
  });
});

