import { Inject, Injectable, Optional } from '@nestjs/common';
import { InjectRepository } from '@mikro-orm/nestjs';
import { EntityRepository, ObjectId } from '@mikro-orm/mongodb';
import { RequestContext } from '@mikro-orm/core';
import type { AttributeValue, DomainEventEnvelope, ThonnasEvents, UserAttributesPort } from '@thonnas/contracts';
import { USER_EVENTS } from './events/user.events';
import { TM_USER_EVENTS_IMPL } from './tm-user.tokens';
import { User } from './user.entity';
import { UserAttributesConfigError, UserAttributesError } from './user-attributes.errors';

/**
 * The one rule for a namespace and a key. Both become part of a dotted MongoDB path, so nothing else is allowed.
 * @intent Define the name charset once; other code in this module imports it instead of repeating the pattern
 */
export const ATTRIBUTE_NAME_PATTERN = /^[A-Za-z0-9_-]+$/;

/** Names the pattern allows but that are refused because they would address a JavaScript object's prototype. */
const RESERVED_NAMES: ReadonlySet<string> = new Set(['__proto__']);

type Bag = Record<string, AttributeValue>;
type UserDoc = { attributes?: Record<string, unknown> | null } | null;

/** The part of a MongoDB collection this service uses (kept narrow so tests can fake it). */
export interface UserAttributesCollection {
  findOne(filter: Record<string, unknown>, options?: Record<string, unknown>): Promise<UserDoc>;
  updateOne(
    filter: Record<string, unknown>,
    update: unknown[] | Record<string, unknown>,
  ): Promise<{ matchedCount: number }>;
  /** Atomic read-modify-write; with `returnDocument: 'before'` and `includeResultMetadata: false` it yields the document as it was, or null when nothing matched. */
  findOneAndUpdate(
    filter: Record<string, unknown>,
    update: unknown[] | Record<string, unknown>,
    options: Record<string, unknown>,
  ): Promise<UserDoc>;
}

type AttributeEventType = typeof USER_EVENTS.ATTRIBUTE_CREATED | typeof USER_EVENTS.ATTRIBUTE_UPDATED | typeof USER_EVENTS.ATTRIBUTE_DELETED;
type AttributeEvent = { type: AttributeEventType; key: string };

/** A guarded write is retried after a null bag was replaced or another writer changed the shape; this bounds it. */
const MAX_WRITE_ATTEMPTS = 3;

const isPlainBag = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const own = (obj: unknown, key: string): boolean =>
  typeof obj === 'object' && obj !== null && Object.prototype.hasOwnProperty.call(obj, key);

/**
 * `UserAttributesPort` over the `attributes` bag of the user document.
 *
 * Writes are raw MongoDB updates, not entity flushes, so two writers never overwrite each other's keys. Because the
 * ORM is bypassed, the entity `version` is not bumped (the document keeps its version; `updatedAt` is set). After a raw
 * write the managed entity is dropped from the identity map so the next ORM read loads the stored record.
 * Events are published after the write; if `publish` fails the error propagates and the write is NOT rolled back.
 *
 * @usecase UserAttributes@1.0.0 -- namespaced user attributes provider (AC-7.6, AC-12.3)
 */
@Injectable()
export class UserAttributesService implements UserAttributesPort {
  private readonly users: EntityRepository<User>;
  protected readonly events: ThonnasEvents;

  constructor(
    @Optional() @InjectRepository(User) users?: EntityRepository<User>,
    @Optional() @Inject(TM_USER_EVENTS_IMPL) events?: ThonnasEvents,
  ) {
    if (!users) throw new UserAttributesConfigError('user repository');
    if (!events) throw new UserAttributesConfigError('events (TM_USER_EVENTS_IMPL)');
    this.users = users;
    this.events = events;
  }

  // @intent Read one namespace as a copy; an unknown or malformed user reads as empty
  async getNamespace(userId: string, namespace: string): Promise<Bag> {
    this.assertUserId(userId);
    this.assertString('namespace', namespace);
    return this.readBag(userId, namespace);
  }

  // @intent Read one key as a copy; an unknown user, namespace or key reads as undefined
  async get(userId: string, namespace: string, key: string): Promise<AttributeValue | undefined> {
    this.assertUserId(userId);
    this.assertString('namespace', namespace);
    this.assertString('key', key);
    const bag = await this.readBag(userId, namespace);
    return own(bag, key) ? bag[key] : undefined;
  }

  /**
   * The event type of each key comes from the write itself: ONE `findOneAndUpdate` returns the document as it was before
   * the merge, so two concurrent patches of one new key cannot both publish `created`.
   * A non-object value at `attributes` or `attributes.<namespace>` is refused with `invalid_input` and nothing is written.
   */
  // @intent Overwrite the given keys in one atomic update; created or updated event per key, after the write
  async patch(userId: string, namespace: string, keys: Record<string, AttributeValue>): Promise<void> {
    const entries = this.validateWrite(userId, namespace, keys);
    if (entries.length === 0) return;
    const id = this.toObjectId(userId);
    if (!id) throw this.notFound(userId);
    const existing = await this.mergeReturningPrevious(id, userId, namespace, entries);
    await this.emit(
      userId,
      namespace,
      entries.map(([key]) => ({
        type: own(existing, key) ? USER_EVENTS.ATTRIBUTE_UPDATED : USER_EVENTS.ATTRIBUTE_CREATED,
        key,
      })),
    );
  }

  // @intent Remove one key atomically; deleting a missing key does nothing and publishes nothing
  async deleteKey(userId: string, namespace: string, key: string): Promise<void> {
    this.assertUserId(userId);
    this.assertName('namespace', namespace);
    this.assertName('key', key);
    const id = this.toObjectId(userId);
    if (!id) throw this.notFound(userId);
    const path = `attributes.${namespace}.${key}`;
    const result = await this.collection().updateOne(
      { _id: id, deletedAt: null, [path]: { $exists: true } },
      { $unset: { [path]: '' }, $set: { updatedAt: new Date() } },
    );
    if (result.matchedCount === 0) {
      if (!(await this.rawFindOne(id))) throw this.notFound(userId);
      return;
    }
    this.dropFromIdentityMap(id);
    await this.emit(userId, namespace, [{ type: USER_EVENTS.ATTRIBUTE_DELETED, key }]);
  }

  /**
   * Write all keys only when every key is absent, as ONE conditional update (all or nothing).
   * A stored `null` counts as present (`$exists: false` is false for it). When nothing matched, a second read tells an
   * unknown user (refused) from a key that is already present (`false`, no event).
   */
  // @intent Compare-and-set of first-touch facts that must not be overwritten once set
  async patchIfAbsent(userId: string, namespace: string, keys: Record<string, AttributeValue>): Promise<boolean> {
    const entries = this.validateWrite(userId, namespace, keys);
    if (entries.length === 0) return true;
    const id = this.toObjectId(userId);
    if (!id) throw this.notFound(userId);
    const absent = entries.map(([key]) => ({ [`attributes.${namespace}.${key}`]: { $exists: false } }));
    for (let attempt = 0; attempt < MAX_WRITE_ATTEMPTS; attempt += 1) {
      const result = await this.collection().updateOne(
        { _id: id, deletedAt: null, $and: [...this.shapeGuard(namespace), ...absent] },
        this.mergeUpdate(namespace, entries),
      );
      if (result.matchedCount > 0) {
        this.dropFromIdentityMap(id);
        await this.emit(
          userId,
          namespace,
          entries.map(([key]) => ({ type: USER_EVENTS.ATTRIBUTE_CREATED, key })),
        );
        return true;
      }
      const stored = await this.rawFindOne(id);
      if (!stored) throw this.notFound(userId);
      await this.settleShape(id, stored, namespace);
      const bag = this.bagOf(stored, namespace);
      if (entries.some(([key]) => own(bag, key))) return false;
    }
    throw new Error(`user attributes write did not settle for namespace ${namespace}`);
  }

  // ---- steps (protected so the spec can build mutants of single steps) ----

  // @intent Check every input of a write before anything is written; return the entries to write
  protected validateWrite(userId: string, namespace: string, keys: unknown): Array<[string, AttributeValue]> {
    this.assertUserId(userId);
    if (typeof keys !== 'object' || keys === null || Array.isArray(keys)) {
      throw new UserAttributesError('invalid_input', 'keys must be an object');
    }
    const entries = Object.entries(keys as Record<string, unknown>);
    for (const [key, value] of entries) {
      this.assertValue(key, value);
    }
    this.assertName('namespace', namespace);
    for (const [key] of entries) {
      this.assertName('key', key);
    }
    return entries as Array<[string, AttributeValue]>;
  }

  /**
   * One atomic merge that hands back the namespace as it was before. Unknown user: refused, nothing created.
   * @intent Derive created vs updated from the write itself, not from a read made before it
   */
  protected async mergeReturningPrevious(
    id: ObjectId,
    userId: string,
    namespace: string,
    entries: Array<[string, AttributeValue]>,
  ): Promise<Bag> {
    for (let attempt = 0; attempt < MAX_WRITE_ATTEMPTS; attempt += 1) {
      const before = await this.collection().findOneAndUpdate(
        { _id: id, deletedAt: null, $and: this.shapeGuard(namespace) },
        this.mergeUpdate(namespace, entries),
        { returnDocument: 'before', projection: { attributes: 1 }, includeResultMetadata: false },
      );
      if (before) {
        this.dropFromIdentityMap(id);
        return this.bagOf(before, namespace);
      }
      const stored = await this.rawFindOne(id);
      if (!stored) throw this.notFound(userId);
      await this.settleShape(id, stored, namespace);
    }
    throw new Error(`user attributes write did not settle for namespace ${namespace}`);
  }

  /**
   * The filter part that lets a merge match only a document it can be applied to: `attributes` and
   * `attributes.<namespace>` are each either missing or an object. A stored `null` or any other non-object matches
   * nothing, so a bad document is never written to and no store error has to be interpreted.
   * @intent Keep the merge to plain operators (DocumentDB has no pipeline updates) and guard its shape in the filter
   */
  protected shapeGuard(namespace: string): Array<Record<string, unknown>> {
    const missingOrObject = (path: string) => ({ $or: [{ [path]: { $exists: false } }, { [path]: { $type: 'object' } }] });
    return [missingOrObject('attributes'), missingOrObject(`attributes.${namespace}`)];
  }

  /**
   * Called when a guarded merge matched nothing on a user that exists. A stored `null` at `attributes` or at the
   * namespace is replaced by an empty object (so the caller's retry matches); any other non-object is refused.
   * @intent Treat a null bag as empty and name a stored non-object bag as bad data, nothing written to it
   */
  protected async settleShape(id: ObjectId, stored: UserDoc, namespace: string): Promise<void> {
    const attributes: unknown = stored?.attributes;
    if (attributes === undefined) return;
    if (attributes === null) {
      await this.collection().updateOne({ _id: id, deletedAt: null, attributes: null }, { $set: { attributes: {} } });
      return;
    }
    if (!isPlainBag(attributes)) throw this.notAnObject(namespace);
    if (!own(attributes, namespace)) return;
    const bag = attributes[namespace];
    if (bag === null) {
      const path = `attributes.${namespace}`;
      await this.collection().updateOne(
        { _id: id, deletedAt: null, attributes: { $type: 'object' }, [path]: null },
        { $set: { [path]: {} } },
      );
      return;
    }
    if (!isPlainBag(bag)) throw this.notAnObject(namespace);
  }

  // @intent Reject a blank userId (contract message first), and a userId that is not a string
  protected assertUserId(userId: unknown): void {
    if (typeof userId !== 'string') throw new UserAttributesError('invalid_input', 'userId must be a string');
    if (userId.trim() === '') throw new UserAttributesError('invalid_input', 'userId is required');
  }

  // @intent Accept only a scalar (finite number, string, boolean, null) or a string array
  protected assertValue(key: string, value: unknown): void {
    const ok =
      value === null ||
      typeof value === 'string' ||
      typeof value === 'boolean' ||
      (typeof value === 'number' && Number.isFinite(value)) ||
      (Array.isArray(value) && value.every((item) => typeof item === 'string'));
    if (!ok) throw new UserAttributesError('invalid_input', `invalid attribute value for key "${key}"`);
  }

  // @intent Accept only names that are safe inside a dotted path
  protected assertName(what: 'namespace' | 'key', name: unknown): void {
    this.assertString(what, name);
    if (!ATTRIBUTE_NAME_PATTERN.test(name as string) || RESERVED_NAMES.has(name as string)) {
      throw new UserAttributesError('invalid_input', `invalid attribute ${what}`);
    }
  }

  // @intent Read-side check: the argument must be a string; its charset is not checked (a read matches nothing)
  protected assertString(what: string, value: unknown): void {
    if (typeof value !== 'string') throw new UserAttributesError('invalid_input', `${what} must be a string`);
  }

  // @intent Hand out a copy so a caller cannot change what is stored
  protected copy<T>(value: T): T {
    return structuredClone(value);
  }

  // @intent Publish after the write, one event per key, payload ids and key names only (AC-12.3)
  protected async emit(userId: string, namespace: string, events: AttributeEvent[]): Promise<void> {
    for (const { type, key } of events) {
      const envelope: DomainEventEnvelope<{ userId: string; namespace: string; key: string }> = {
        aggregateId: userId,
        eventType: type,
        payload: { userId, namespace, key },
        occurredAt: new Date().toISOString(),
      };
      await this.events.publish(envelope);
    }
  }

  // ---- private helpers ----

  private async readBag(userId: string, namespace: string): Promise<Bag> {
    const id = this.toObjectId(userId);
    if (!id) return {};
    return this.copy(this.bagOf(await this.rawFindOne(id), namespace));
  }

  private bagOf(doc: UserDoc, namespace: string): Bag {
    const attributes = doc?.attributes;
    if (!own(attributes, namespace)) return {};
    const bag = (attributes as Record<string, unknown>)[namespace];
    return typeof bag === 'object' && bag !== null && !Array.isArray(bag) ? (bag as Bag) : {};
  }

  // @intent Map a user id to the stored _id; anything that is not a 24-hex id matches nothing
  private toObjectId(userId: string): ObjectId | undefined {
    return /^[0-9a-fA-F]{24}$/.test(userId) ? new ObjectId(userId) : undefined;
  }

  private notFound(userId: string): UserAttributesError {
    return new UserAttributesError('user_not_found', `user not found: ${userId}`);
  }

  // @intent A soft-deleted user (deletedAt set) reads as unknown (identity.user.lifecycle, D14)
  private rawFindOne(id: ObjectId): Promise<UserDoc> {
    return this.collection().findOne({ _id: id, deletedAt: null }, { projection: { attributes: 1 } });
  }

  /**
   * "Merge these keys" as a classic `$set` on dotted paths: it creates `attributes` and the namespace when they are
   * missing, and a classic `$set` stores a string such as "$x" as is. Names are checked against
   * `ATTRIBUTE_NAME_PATTERN` before this runs, so a path cannot be widened by a dot or a `$`.
   */
  private mergeUpdate(namespace: string, entries: Array<[string, AttributeValue]>): Record<string, unknown> {
    const set: Record<string, unknown> = { updatedAt: new Date() };
    for (const [key, value] of entries) set[`attributes.${namespace}.${key}`] = this.copy(value);
    return { $set: set };
  }

  private notAnObject(namespace: string): UserAttributesError {
    return new UserAttributesError('invalid_input', `attributes.${namespace} is not an object`);
  }

  // @intent The raw collection of the users entity (the ORM cannot express the guarded atomic update)
  private collection(): UserAttributesCollection {
    const em = this.users.getEntityManager();
    const name = em.getMetadata().get(User.name).collection;
    return (em.getConnection() as unknown as { getCollection: (n: string) => UserAttributesCollection }).getCollection(
      name,
    );
  }

  // @intent The stored record changed behind the unit of work: drop the stale managed copy so the next read loads it.
  // Identity-map operations are disallowed on MikroORM's global EntityManager outside a request context (it throws
  // "allowGlobalContext"/fork() error); a caller with no request context (an SQS/MQTT consumer, a job) has no
  // request-scoped identity map to invalidate in the first place, so there is nothing to drop.
  private dropFromIdentityMap(id: ObjectId): void {
    if (!RequestContext.currentRequestContext()) return;
    const uow = this.users.getEntityManager().getUnitOfWork?.();
    const managed = uow?.getById<User>(User.name, id.toHexString());
    if (managed) uow?.unsetIdentity(managed);
  }
}

