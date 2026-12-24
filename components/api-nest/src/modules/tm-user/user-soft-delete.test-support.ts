import { ObjectId } from '@mikro-orm/mongodb';
import { AuthService } from './auth/auth.service';
import { EmailVerificationService } from './auth/email-verification.service';
import { User } from './user.entity';
import { UserAttributesService } from './user-attributes.service';
import {
  recordingEvents,
  TokensCollectionStub,
  type StubFaults,
  UsersCollectionStub,
  usersRepositoryOver,
} from './user-attributes.test-support';
import { UsersService } from './users.service';

/**
 * Test world for the soft delete specs (no jest import).
 *
 * One stub users collection, one stub tokens collection and one recording event bridge, wired to the real
 * `UsersService`, `AuthService`, `EmailVerificationService`, `UserAttributesService`.
 * The ORM is replaced by a small repository over the stub documents; it answers `deletedAt: null` the way MongoDB
 * does (missing or null), so a lookup that forgets the filter really returns the tombstone.
 *
 * It does NOT prove MongoDB semantics of the pipeline operators (the real-Mongo spec does).
 * @intent Give the specs one place that builds a user service and its neighbours over in-process stores
 */

export const INSTANT = new Date('2026-11-25T10:00:00.000Z');

/** A user with a value in every stored field, an unknown extra field and a legacy field. */
export function fullUser(): Record<string, unknown> {
  return {
    email: 'pat@example.com',
    firstName: 'Pat',
    passwordHash: '$2b$12$abcdefghijklmnopqrstuuABCDEFGHIJKLMNOPQRSTUVWXYZ01234',
    salt: '$2b$12$abcdefghijklmnopqrstuu',
    isEmailVerified: true,
    emailVerificationTokenHash: 'a'.repeat(64),
    emailVerificationExpiresAt: new Date('2026-11-26T00:00:00.000Z'),
    emailVerifiedAt: new Date('2026-11-20T00:00:00.000Z'),
    emailVerificationSentCount: 2,
    emailVerificationWindowStart: new Date('2026-11-25T09:00:00.000Z'),
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-11-20T00:00:00.000Z'),
    version: 3,
    roles: { user: { user: {} }, marketplace: { publisher: {} } },
    attributes: {
      sample: {
        grants: ['tm.pro'],
        sources: { p1: { grants: ['tm.pro'], sku: 'TM-PRO', sourceSubscriptionId: 'sub_1' } },
        withdrawn: { p0: true },
      },
      profile: { nickname: 'Pat', theme: 'dark' },
      'marketplace-identity': { budget: { monthly: 100 } },
      attribution: { code: 'LAUNCH' },
    },
    namespacedAttributes: { legacy: { firstName: 'Pat' } },
    futureField: 'a value from a later version',
  };
}

/** A synthetic personal key: tm-user knows no project key, so the spec drives rule D5 with this one. */
export const SYNTHETIC_PERSONAL_KEYS = [{ namespace: 'profile', key: 'nickname' }] as const;

/** `UsersService` configured with the synthetic key; every world and mutant of the spec builds on it. */
export class SyntheticKeyService extends UsersService {
  protected personalAttributeKeys() {
    return SYNTHETIC_PERSONAL_KEYS;
  }
}

export type ServiceClass = new (repo: never, events: never, metrics: never) => UsersService;

export class World {
  readonly stub = new UsersCollectionStub();
  readonly tokens = new TokensCollectionStub();
  readonly events = recordingEvents();
  readonly metrics = { recordCounter: jest.fn(), addEvent: jest.fn() };
  readonly base = usersRepositoryOver(this.stub, this.tokens);
  readonly id = new ObjectId().toHexString();
  readonly svc: UsersService;
  /** Reset-token rows by token text: `{ token, userId, isUsed, expiresAt }`. */
  readonly resetRows: Array<Record<string, unknown>> = [];
  readonly authEmail = {
    sendPasswordResetEmail: jest.fn(async () => undefined),
    sendPasswordChangeConfirmation: jest.fn(async () => undefined),
    sendVerificationEmail: jest.fn(async () => undefined),
  };

  constructor(Service: ServiceClass = SyntheticKeyService as never, faults: StubFaults = {}) {
    this.stub.faults = faults;
    this.stub.seed(this.id, fullUser());
    this.svc = new Service(this.repository() as never, this.events as never, this.metrics as never);
    (this.svc as unknown as { now: () => Date }).now = () => INSTANT;
  }

  /** What is stored for the seeded user (the live document, not a copy). */
  doc(): Record<string, unknown> {
    return this.stub.docs.get(this.id) as Record<string, unknown>;
  }

  /** Seed one more user and return its id. */
  seedOther(extra: Record<string, unknown> = {}): string {
    const id = new ObjectId().toHexString();
    this.stub.seed(id, { ...fullUser(), email: `other-${id}@example.com`, ...extra });
    return id;
  }

  /** The repository `UsersService` and friends ask for: lookups answer over the stub documents. */
  repository() {
    const world: World = this; // eslint-disable-line @typescript-eslint/no-this-alias
    const entity = (doc: Record<string, unknown> | undefined): User | null =>
      doc ? ({ ...structuredClone(doc), _id: doc._id } as unknown as User) : null;
    const em = {
      ...this.base.repository.getEntityManager(),
      transactional: async (cb: (tem: { persist: (e: Record<string, unknown>) => void }) => Promise<void>) =>
        cb({
          persist: (e) => {
            const live = world.stub.docs.get(String(e._id));
            // structuredClone turns the ObjectId into a plain object; keep the stored one so later lookups still match
            if (live) Object.assign(live, structuredClone(e), { _id: live._id });
          },
        }),
      fork: () => ({
        findOne: async (_cls: unknown, criteria: Record<string, unknown>) => entity(world.stub.peek(criteria)),
        getMetadata: () => ({ get: () => ({ collection: 'users' }) }),
        getConnection: () => ({}),
        transactional: em.transactional,
        persist: () => undefined,
      }),
    };
    return {
      getEntityManager: () => em,
      findOne: async (criteria: Record<string, unknown>) => entity(this.stub.peek(criteria)),
      find: async (criteria: Record<string, unknown>) =>
        [...this.stub.docs.values()].filter((d) => this.stub.peek({ ...criteria, _id: d._id }) !== undefined).map((d) => entity(d)),
      findAll: async () => [...this.stub.docs.values()].map((d) => entity(d)),
      create: (data: Record<string, unknown>) => ({ ...data, _id: new ObjectId() }),
      nativeUpdate: async (criteria: Record<string, unknown>, data: Record<string, unknown>) => {
        const hit = this.stub.peek(criteria);
        if (!hit) return 0;
        Object.assign(hit, data);
        return 1;
      },
    };
  }

  /** The auth service over this world; `signed` records the payload of every minted token. */
  auth(): AuthService & { signed: Array<Record<string, unknown>> } {
    const signed: Array<Record<string, unknown>> = [];
    const jwt = {
      sign: (payload: Record<string, unknown>) => {
        signed.push(payload);
        return 'token';
      },
      verify: () => ({ sub: this.id }),
    };
    const config = { get: (_key: string, fallback?: unknown) => (_key.endsWith('expiresIn') ? '24h' : (fallback ?? 'value')) };
    const resetRepo = {
      findOne: async (criteria: { token: string }) => this.resetRows.find((r) => r.token === criteria.token) ?? null,
      persistAndFlush: async () => undefined,
      create: (d: Record<string, unknown>) => d,
      find: async () => [],
    };
    const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() };
    const auth = new AuthService(
      this.svc,
      jwt as never,
      config as never,
      this.authEmail as never,
      this.verification(),
      resetRepo as never,
      logger as never,
      { keysFor: () => ({ account: 'acct:0123456789abcdef' }), assertAllowed: async () => undefined, recordFailure: async () => undefined, clearAccount: async () => undefined } as never,
    ) as AuthService & { signed: Array<Record<string, unknown>> };
    auth.signed = signed;
    return auth;
  }

  /** Email verification over the stub: `reserveSend` runs against a collection that applies only `_id` and `deletedAt`. */
  verification(): EmailVerificationService {
    const world: World = this; // eslint-disable-line @typescript-eslint/no-this-alias
    const repository = this.repository();
    const em = {
      getMetadata: () => ({ get: () => ({ collection: 'users' }) }),
      getConnection: () => ({
        getCollection: () => ({
          updateOne: async (filter: Record<string, unknown>) => {
            const hit = world.stub.peek({ _id: filter._id, deletedAt: filter.deletedAt });
            if (!hit || filter.deletedAt !== null) return { matchedCount: 0 };
            return { matchedCount: 1 };
          },
        }),
      }),
    };
    return new EmailVerificationService({ ...repository, getEntityManager: () => em } as never, {
      get: (_k: string, fallback?: unknown) => fallback ?? 24,
    } as never);
  }

  /** The attributes provider over this world's stub (Phase 4 service). */
  attributes(): UserAttributesService {
    return new UserAttributesService(this.base.repository as never, this.events as never);
  }
}

/**
 * The conformance harness over a world: `createUser` inserts the document through the collection (it does not call
 * `UsersService.createUser`, which publishes `user.registered` with the email), `softDelete` runs the module's own
 * delete, `readRecord` reads the raw document and `publishedEvents` returns what was published since creation.
 * @intent Drive `runUserLifecycleConformance` against the real `UsersService` over the in-process store
 */
export function stubLifecycleHarness(world: World = new World()) {
  const created = new Map<string, number>();
  return {
    async createUser(personal: { email: string; name: string }): Promise<string> {
      const id = new ObjectId().toHexString();
      world.stub.seed(id, { ...fullUser(), email: personal.email, firstName: personal.name });
      created.set(id, world.events.envelopes.length);
      return id;
    },
    async softDelete(userId: string): Promise<void> {
      await world.svc.adminDeleteUser(userId);
    },
    async readRecord(userId: string) {
      const doc = world.stub.docs.get(userId);
      if (!doc) return undefined;
      const { _id, deletedAt, ...fields } = doc as Record<string, unknown> & { deletedAt?: Date };
      return { id: String(_id), deletedAt: deletedAt ? deletedAt.toISOString() : undefined, fields };
    },
    publishedEvents: () =>
      world.events.envelopes.map((e) => ({
        eventType: e.eventType,
        aggregateId: e.aggregateId,
        payload: e.payload as unknown,
        occurredAt: e.occurredAt,
      })),
  };
}

