import 'reflect-metadata';
import { COMMERCE_EVENT_TYPES, createInProcessThonnasEvents, type ThonnasEventConsumer } from '@thonnas/contracts';
import { EntitlementProjectionWiring } from './entitlement-projection.wiring';
import { TM_ECOMMERCE_EVENT_CONSUMER, TM_ECOMMERCE_PROJECTION_ACTIVE, TM_ECOMMERCE_USER_ATTRIBUTES } from './entitlement-projection.tokens';
import { createStrictUserAttributesPort } from './entitlements/strict-attributes.fixtures';

const TYPES = [COMMERCE_EVENT_TYPES.entitlementGranted, COMMERCE_EVENT_TYPES.entitlementRevoked];
const counting = () => {
  const counts = new Map<string, number>();
  const consumer: ThonnasEventConsumer = { register: (type) => void counts.set(type, (counts.get(type) ?? 0) + 1) };
  return { consumer, counts };
};
const attributes = createStrictUserAttributesPort(createInProcessThonnasEvents().events);

describe('the Nest wiring of the entitlement projection', () => {
  it('binds the three tokens it names', () => {
    expect([TM_ECOMMERCE_EVENT_CONSUMER, TM_ECOMMERCE_USER_ATTRIBUTES, TM_ECOMMERCE_PROJECTION_ACTIVE]).toEqual(['TM_ECOMMERCE_EVENT_CONSUMER', 'TM_ECOMMERCE_USER_ATTRIBUTES', 'TM_ECOMMERCE_PROJECTION_ACTIVE']);
  });

  it('registers nothing unless the host turns it on (the default is off: exactly one writer while the legacy consumer lives)', () => {
    for (const active of [undefined, false]) {
      const { consumer, counts } = counting();
      new EntitlementProjectionWiring(consumer, attributes, active).onModuleInit();
      expect(counts.size).toBe(0);
    }
  });

  it('registers one handler per entitlement event type when on', () => {
    const { consumer, counts } = counting();
    new EntitlementProjectionWiring(consumer, attributes, true).onModuleInit();
    expect(TYPES.map((t) => counts.get(t))).toEqual([1, 1]);
  });

  it('without a consumer nothing is consumed and nothing throws', () => {
    expect(() => new EntitlementProjectionWiring(undefined, attributes, true).onModuleInit()).not.toThrow();
  });

  it('an active projection without the attributes port stops the start instead of dropping events', () => {
    const { consumer } = counting();
    expect(() => new EntitlementProjectionWiring(consumer, undefined, true).onModuleInit()).toThrow('TM_ECOMMERCE_USER_ATTRIBUTES');
  });

  it('end to end on the in-process bus: a grant reaches the port when on, and not when off', async () => {
    for (const active of [true, false]) {
      const bus = createInProcessThonnasEvents();
      const port = createStrictUserAttributesPort(bus.events);
      new EntitlementProjectionWiring(bus.consumer, port, active).onModuleInit();
      await bus.emit({ eventType: COMMERCE_EVENT_TYPES.entitlementGranted, aggregateId: 'u1', occurredAt: '2026-01-01T00:00:00.000Z', payload: { userId: 'u1', email: 'a@b.c', permissionIds: ['tm.pro'], sku: 'S', sourcePurchaseId: 'o:S' } });
      expect(Object.keys(await port.getNamespace('u1', 'commerce')).length > 0).toBe(active);
    }
  });
});

