import { COMMERCE_EVENT_TYPES, USER_EVENT_TYPES, createInProcessThonnasEvents, type AttributeValue, type DomainEventEnvelope, type ThonnasEventConsumer, type UserAttributesPort } from '@thonnas/contracts';
import { COMMERCE_NAMESPACE, decodeSourceId, encodeSourceId, grantKey, legacySeed, revokedKey, permissionIdsOf, readPermissionIds, registerEntitlementProjection } from './commerce-projection';
import { KeyedLock } from './keyed-lock';
import { REAL_PROVIDER_NAME_PATTERN, createStrictUserAttributesPort } from './strict-attributes.fixtures';

const createInMemoryUserAttributesPort = createStrictUserAttributesPort;

const T = '2026-01-01T00:00:00.000Z';
const grant = (userId: string, sourcePurchaseId: string, permissionIds: string[], extra: Record<string, unknown> = {}): DomainEventEnvelope => ({
  eventType: COMMERCE_EVENT_TYPES.entitlementGranted,
  aggregateId: userId,
  occurredAt: T,
  payload: { userId, email: 'a@b.c', permissionIds, sku: `SKU-${sourcePurchaseId}`, sourcePurchaseId, ...extra },
});
const revoke = (userId: string, sourcePurchaseId: string): DomainEventEnvelope => ({
  eventType: COMMERCE_EVENT_TYPES.entitlementRevoked,
  aggregateId: userId,
  occurredAt: T,
  payload: { userId, permissionIds: [], sku: `SKU-${sourcePurchaseId}`, sourcePurchaseId },
});

function rig() {
  const bus = createInProcessThonnasEvents();
  const attributes = createInMemoryUserAttributesPort(bus.events);
  registerEntitlementProjection({ consumer: bus.consumer, attributes, active: true });
  return { bus, attributes };
}

/** A port whose every call yields to the event loop first, so two events of one user interleave the way two requests do. */
const slow = (port: UserAttributesPort): UserAttributesPort => {
  const tick = () => new Promise<void>((resolve) => setImmediate(resolve));
  return {
    getNamespace: async (u, n) => (await tick(), port.getNamespace(u, n)),
    get: async (u, n, k) => (await tick(), port.get(u, n, k)),
    patch: async (u, n, k) => (await tick(), port.patch(u, n, k)),
    deleteKey: async (u, n, k) => (await tick(), port.deleteKey(u, n, k)),
    patchIfAbsent: async (u, n, k) => (await tick(), port.patchIfAbsent(u, n, k)),
  };
};

describe('entitlement projection (R-7)', () => {
  it('unions permission ids across grant sources and stores each source under its own keys', async () => {
    const { bus, attributes } = rig();
    await bus.emit(grant('u1', 'p1', ['tm.starter'], { sourceSubscriptionId: 'sub_1' }));
    await bus.emit(grant('u1', 'p2', ['tm.pro']));
    const ns = await attributes.getNamespace('u1', COMMERCE_NAMESPACE);
    expect(ns.permissionIds).toEqual(['tm.pro', 'tm.starter']);
    expect(ns[grantKey('p1', 'permissions')]).toEqual(['tm.starter']);
    expect(ns[grantKey('p1', 'sku')]).toBe('SKU-p1');
    expect(ns[grantKey('p1', 'subscription')]).toBe('sub_1');
    expect(ns).not.toHaveProperty(grantKey('p2', 'subscription'));
    expect(await readPermissionIds(attributes, 'u1')).toEqual(['tm.pro', 'tm.starter']);
  });

  it('no longer writes registeredFirstName, even when the payload carries a firstName (Phase 13 Q-2 A)', async () => {
    const { bus, attributes } = rig();
    await bus.emit(grant('u1', 'p1', ['tm.starter'], { firstName: 'Feat001R3' }));
    expect(await attributes.getNamespace('u1', COMMERCE_NAMESPACE)).not.toHaveProperty('registeredFirstName');
  });

  it('a revoke removes the source and the union shrinks; a redelivered grant does not resurrect it', async () => {
    const { bus, attributes } = rig();
    await bus.emit(grant('u1', 'p1', ['tm.starter']));
    await bus.emit(grant('u1', 'p2', ['tm.pro']));
    await bus.emit(revoke('u1', 'p1'));
    expect(await readPermissionIds(attributes, 'u1')).toEqual(['tm.pro']);
    await bus.emit(grant('u1', 'p1', ['tm.starter']));
    const ns = await attributes.getNamespace('u1', COMMERCE_NAMESPACE);
    expect(ns.permissionIds).toEqual(['tm.pro']);
    expect(ns[revokedKey('p1')]).toBe(true);
    expect(Object.keys(ns).filter((k) => k.startsWith(`grant-${encodeSourceId('p1')}-`))).toEqual([]);
  });

  it('a redelivered grant is idempotent', async () => {
    const { bus, attributes } = rig();
    await bus.emit(grant('u1', 'p1', ['tm.starter']));
    const before = await attributes.getNamespace('u1', COMMERCE_NAMESPACE);
    await bus.emit(grant('u1', 'p1', ['tm.starter']));
    expect(await attributes.getNamespace('u1', COMMERCE_NAMESPACE)).toEqual(before);
  });

  it('a revoke before any grant leaves the source revoked and nothing granted', async () => {
    const { bus, attributes } = rig();
    await bus.emit(revoke('u1', 'p9'));
    await bus.emit(grant('u1', 'p9', ['tm.pro']));
    expect(await readPermissionIds(attributes, 'u1')).toEqual([]);
  });

  it('writes go through the port, which publishes the attribute events (the core publishes none of its own)', async () => {
    const bus = createInProcessThonnasEvents();
    const seen: string[] = [];
    bus.consumer.register(USER_EVENT_TYPES.attributeCreated, async () => void seen.push('created'));
    registerEntitlementProjection({ consumer: bus.consumer, attributes: createInMemoryUserAttributesPort(bus.events), active: true });
    await bus.emit(grant('u1', 'p1', ['tm.starter']));
    expect(seen).toContain('created');
  });

  describe('a user the old consumer wrote (stored permissionIds, no per-source keys)', () => {
    it('keeps the old permissions when the first new event arrives, and a revoke of a new source does not wipe them', async () => {
      const { bus, attributes } = rig();
      await attributes.patch('u1', COMMERCE_NAMESPACE, { permissionIds: ['old.a', 'old.b'] });
      await bus.emit(grant('u1', 'p-new', ['new.c']));
      expect(await readPermissionIds(attributes, 'u1')).toEqual(['new.c', 'old.a', 'old.b']);
      expect((await attributes.getNamespace('u1', COMMERCE_NAMESPACE)).permissionIds).toEqual(['new.c', 'old.a', 'old.b']);
      await bus.emit(revoke('u1', 'p-new'));
      expect(await readPermissionIds(attributes, 'u1')).toEqual(['old.a', 'old.b']);
    });

    it('a revoke as the first event keeps the old permissions too', async () => {
      const { bus, attributes } = rig();
      await attributes.patch('u1', COMMERCE_NAMESPACE, { permissionIds: ['old.a'] });
      await bus.emit(revoke('u1', 'unknown'));
      expect(await readPermissionIds(attributes, 'u1')).toEqual(['old.a']);
    });

    it('legacySeed reads only a namespace with stored ids and no sources', () => {
      expect(legacySeed({ permissionIds: ['a'] })).toEqual({ [grantKey('legacy', 'permissions')]: ['a'], [grantKey('legacy', 'sku')]: 'legacy' });
      expect(legacySeed({ permissionIds: [] })).toBeNull();
      expect(legacySeed({})).toBeNull();
      expect(legacySeed({ permissionIds: ['a'], [revokedKey('x')]: true })).toBeNull();
    });
  });

  it('two registrations of one process share the default lock (events of one user serialize across them)', async () => {
    const bus = createInProcessThonnasEvents();
    const attributes = slow(createInMemoryUserAttributesPort(bus.events));
    registerEntitlementProjection({ consumer: bus.consumer, attributes, active: true });
    const bus2 = createInProcessThonnasEvents();
    registerEntitlementProjection({ consumer: bus2.consumer, attributes, active: true });
    await Promise.all([bus.emit(grant('u1', 'p1', ['a'])), bus2.emit(grant('u1', 'p2', ['b']))]);
    expect(await readPermissionIds(attributes, 'u1')).toEqual(['a', 'b']);
    expect((await attributes.getNamespace('u1', COMMERCE_NAMESPACE)).permissionIds).toEqual(['a', 'b']);
  });

  describe('two grants of one user at the same time (the lost update of the whole-bag consumer)', () => {
    it('the whole-bag read-merge-write, as the old consumer did it, loses one source (the problem)', async () => {
      const bus = createInProcessThonnasEvents();
      const port = slow(createInMemoryUserAttributesPort(bus.events));
      const old = async (e: DomainEventEnvelope) => {
        const current = ((await port.getNamespace('u1', 'bag')).permissionIds as string[] | undefined) ?? [];
        const next = [...new Set([...current, ...(e.payload as { permissionIds: string[] }).permissionIds])];
        await port.patch('u1', 'bag', { permissionIds: next });
      };
      await Promise.all([old(grant('u1', 'p1', ['tm.starter'])), old(grant('u1', 'p2', ['tm.pro']))]);
      expect(((await port.getNamespace('u1', 'bag')).permissionIds as string[]).length).toBe(1);
    });

    it('per-source keys keep every source, with and without the lock', async () => {
      for (const lock of [undefined, new KeyedLock()]) {
        const bus = createInProcessThonnasEvents();
        const attributes = slow(createInMemoryUserAttributesPort(bus.events));
        registerEntitlementProjection({ consumer: bus.consumer, attributes, active: true, lock });
        await Promise.all([bus.emit(grant('u1', 'p1', ['tm.starter'])), bus.emit(grant('u1', 'p2', ['tm.pro'])), bus.emit(grant('u1', 'p3', ['tm.team']))]);
        const ns = await attributes.getNamespace('u1', COMMERCE_NAMESPACE);
        expect(permissionIdsOf(ns)).toEqual(['tm.pro', 'tm.starter', 'tm.team']);
        expect(ns.permissionIds).toEqual(['tm.pro', 'tm.starter', 'tm.team']);
      }
    });

    it('a grant racing a revoke of another source ends consistent', async () => {
      const bus = createInProcessThonnasEvents();
      const attributes = slow(createInMemoryUserAttributesPort(bus.events));
      registerEntitlementProjection({ consumer: bus.consumer, attributes, active: true });
      await bus.emit(grant('u1', 'p1', ['tm.starter']));
      await Promise.all([bus.emit(grant('u1', 'p2', ['tm.pro'])), bus.emit(revoke('u1', 'p1'))]);
      const ns = await attributes.getNamespace('u1', COMMERCE_NAMESPACE);
      expect(ns.permissionIds).toEqual(['tm.pro']);
      expect(permissionIdsOf(ns)).toEqual(['tm.pro']);
    });

    it('different users do not wait for each other', async () => {
      const lock = new KeyedLock();
      const order: string[] = [];
      let release!: () => void;
      const gate = new Promise<void>((r) => (release = r));
      const a = lock.run('u1', async () => (await gate, order.push('u1')));
      await lock.run('u2', async () => void order.push('u2'));
      expect(order).toEqual(['u2']);
      release();
      await a;
      expect(order).toEqual(['u2', 'u1']);
    });

    it('a failed task does not block the next one of the same key', async () => {
      const lock = new KeyedLock();
      await expect(lock.run('k', async () => Promise.reject(new Error('boom')))).rejects.toThrow('boom');
      await expect(lock.run('k', async () => 'next')).resolves.toBe('next');
    });
  });

  describe('the cut-over: one consumer writes the commerce namespace (T-11.11)', () => {
    const counting = () => {
      const counts = new Map<string, number>();
      const consumer: ThonnasEventConsumer = { register: (type) => void counts.set(type, (counts.get(type) ?? 0) + 1) };
      return { consumer, counts };
    };
    const attributes = createInMemoryUserAttributesPort(createInProcessThonnasEvents().events);
    const TYPES = [COMMERCE_EVENT_TYPES.entitlementGranted, COMMERCE_EVENT_TYPES.entitlementRevoked];

    it('inactive registers nothing', () => {
      const { consumer, counts } = counting();
      expect(registerEntitlementProjection({ consumer, attributes, active: false })).toBe(0);
      expect(counts.size).toBe(0);
    });

    it('active registers one handler per event type', () => {
      const { consumer, counts } = counting();
      expect(registerEntitlementProjection({ consumer, attributes, active: true })).toBe(2);
      expect(TYPES.map((t) => counts.get(t))).toEqual([1, 1]);
    });

    it('the project wires the core only when its own consumer is off: exactly one writer per event', () => {
      for (const legacyActive of [true, false]) {
        const { consumer, counts } = counting();
        if (legacyActive) for (const type of TYPES) consumer.register(type, async () => undefined);
        registerEntitlementProjection({ consumer, attributes, active: !legacyActive });
        expect(TYPES.map((t) => counts.get(t))).toEqual([1, 1]);
      }
    });
  });
});

describe('against the real provider name rule (found by the Phase 13 plan review)', () => {
  // a real source id is `<orderId>:<SKU>`; a name must match /^[A-Za-z0-9_-]+$/ (the tm-user provider refuses a dot, a colon and anything else)
  const REAL_IDS = ['order_01JABCDEF:TM-PRO', 'order_01JABCDEF:TM.PRO.2', 'o:with:colons', 'dots.and.more', 'ünï-cödé:SKU', 'a b', 'x'.repeat(200) + ':SKU', 'p1'];

  it.each(REAL_IDS)('grant, read and revoke of the source %s only write names the provider accepts', async (id) => {
    const bus = createInProcessThonnasEvents();
    const attributes = createStrictUserAttributesPort(bus.events);
    registerEntitlementProjection({ consumer: bus.consumer, attributes, active: true });
    await bus.emit(grant('u1', id, ['tm.pro'], { sourceSubscriptionId: 'sub_1', firstName: 'Ada' }));
    expect(await readPermissionIds(attributes, 'u1')).toEqual(['tm.pro']);
    await bus.emit(revoke('u1', id));
    expect(await readPermissionIds(attributes, 'u1')).toEqual([]);
    await bus.emit(grant('u1', id, ['tm.pro'])); // a redelivery after the revoke does not resurrect it
    expect(await readPermissionIds(attributes, 'u1')).toEqual([]);
    for (const key of attributes.written()) expect(key).toMatch(REAL_PROVIDER_NAME_PATTERN);
  });

  it('two source ids that differ only in a character the old scheme dropped stay two sources', async () => {
    const bus = createInProcessThonnasEvents();
    const attributes = createStrictUserAttributesPort(bus.events);
    registerEntitlementProjection({ consumer: bus.consumer, attributes, active: true });
    await bus.emit(grant('u1', 'a:b', ['one']));
    await bus.emit(grant('u1', 'a.b', ['two']));
    await bus.emit(grant('u1', 'a_b', ['three']));
    expect(await readPermissionIds(attributes, 'u1')).toEqual(['one', 'three', 'two']);
    await bus.emit(revoke('u1', 'a.b'));
    expect(await readPermissionIds(attributes, 'u1')).toEqual(['one', 'three']);
  });

  it('the source id encoding round-trips and never yields a character the real provider refuses', () => {
    for (const id of ['order_01J:TM-PRO', 'a.b', 'ünï:cödé', '', ' ', 'x'.repeat(500)]) {
      const enc = encodeSourceId(id);
      expect(enc).toMatch(/^[A-Za-z0-9_-]*$/);
      expect(decodeSourceId(enc)).toBe(id);
    }
    expect(encodeSourceId('a:b')).not.toBe(encodeSourceId('a.b'));
  });

  it('the strict double refuses what the real provider refuses (so the cases above can fail)', async () => {
    const attributes = createStrictUserAttributesPort(createInProcessThonnasEvents().events);
    await expect(attributes.patch('u1', 'commerce', { 'grant.a:b.permissions': ['x'] })).rejects.toMatchObject({ code: 'invalid_input' });
    await expect(attributes.deleteKey('u1', 'commerce', 'has space')).rejects.toMatchObject({ code: 'invalid_input' });
    await expect(attributes.patch('u1', 'com.merce', { ok: 'x' })).rejects.toMatchObject({ code: 'invalid_input' });
  });
});

describe('a deleted or unknown user (D15: nothing is written, nothing retries)', () => {
  // the real provider refuses a write to a soft-deleted or unknown user with `user_not_found` (and reads it as empty); the legacy consumer wrote nothing for it
  const gonePort = (events: ReturnType<typeof createInProcessThonnasEvents>['events']) => {
    const inner = createStrictUserAttributesPort(events);
    const refuse = async () => {
      throw Object.assign(new Error('user not found'), { name: 'UserAttributesError', code: 'user_not_found' });
    };
    return { ...inner, patch: async (u: string, n: string, k: Record<string, AttributeValue>) => (u === 'gone' ? refuse() : inner.patch(u, n, k)), deleteKey: async (u: string, n: string, k: string) => (u === 'gone' ? refuse() : inner.deleteKey(u, n, k)) } as UserAttributesPort & { written(): string[] };
  };

  it('a grant and a revoke for a deleted user resolve and write nothing; another user is served normally', async () => {
    const bus = createInProcessThonnasEvents();
    const attributes = gonePort(bus.events);
    registerEntitlementProjection({ consumer: bus.consumer, attributes, active: true });
    await expect(bus.emit(grant('gone', 'p1', ['tm.pro']))).resolves.toBeUndefined();
    await expect(bus.emit(revoke('gone', 'p1'))).resolves.toBeUndefined();
    await bus.emit(grant('u1', 'p1', ['tm.pro']));
    expect(await readPermissionIds(attributes, 'u1')).toEqual(['tm.pro']);
    expect(await attributes.getNamespace('gone', COMMERCE_NAMESPACE)).toEqual({});
  });

  it('any other port failure still rejects, so the event retries', async () => {
    const bus = createInProcessThonnasEvents();
    const inner = createStrictUserAttributesPort(bus.events);
    const attributes = { ...inner, patch: async () => Promise.reject(Object.assign(new Error('store down'), { code: 'unavailable' })) } as unknown as UserAttributesPort;
    registerEntitlementProjection({ consumer: bus.consumer, attributes, active: true });
    await expect(bus.emit(grant('u1', 'p1', ['tm.pro']))).rejects.toMatchObject({ code: 'unavailable' });
  });
});

describe('permissionIdsOf', () => {
  it('ignores revoked sources and malformed values, and sorts', () => {
    const ns: Record<string, AttributeValue> = { [grantKey('a', 'permissions')]: ['b', 'a'], [grantKey('b', 'permissions')]: ['c'], [revokedKey('b')]: true, [grantKey('c', 'permissions')]: 'nope' };
    expect(permissionIdsOf(ns)).toEqual(['a', 'b']);
  });
});

