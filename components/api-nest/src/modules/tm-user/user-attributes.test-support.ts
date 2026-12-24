import { ObjectId } from '@mikro-orm/mongodb';
import type { AttributeValue, DomainEventEnvelope, ThonnasEvents, UserAttributesPort } from '@thonnas/contracts';
import type { UserAttributesCollection } from './user-attributes.service';

/**
 * Test helpers shared by the attributes specs (no jest import, so they stay plain code).
 * @intent Give the specs a recording events bridge and an in-process users collection
 */

export type Recorded = DomainEventEnvelope<{ userId: string; namespace: string; key: string }>;

// @intent Record every published envelope; `failWith` makes publish reject (for the "write is kept" case)
export function recordingEvents(): ThonnasEvents & {
  envelopes: Recorded[];
  published: () => Array<{ eventType: string; key: string }>;
  failWith?: Error;
  beforePublish?: (envelope: Recorded) => void;
} {
  const envelopes: Recorded[] = [];
  const events = {
    envelopes,
    failWith: undefined as Error | undefined,
    beforePublish: undefined as ((envelope: Recorded) => void) | undefined,
    async publish<T>(envelope: DomainEventEnvelope<T>): Promise<void> {
      if (events.failWith) throw events.failWith;
      events.beforePublish?.(envelope as unknown as Recorded);
      envelopes.push(envelope as unknown as Recorded);
    },
    published: () => envelopes.map((e) => ({ eventType: e.eventType, key: e.payload.key })),
  };
  return events;
}

/** Faults that make the collection behave like a wrong store; the spec uses them to prove its cases can fail. */
export interface StubFaults {
  /** Match first, apply after a pause: two callers can both match (a store without atomic updates). */
  nonAtomic?: boolean;
  /** An update that matches nothing creates the user (an upsert). */
  upsertOnMiss?: boolean;
  /** `$exists: false` is answered as "missing or null" (a value test instead of a presence test). */
  existsAsValueTest?: boolean;
  /** `findOne` hands out the stored document itself, not a copy (so only the service's own copy protects a caller). */
  shareReferences?: boolean;
  /** Every write (`updateOne`, `findOneAndUpdate`) rejects with this error (a store failure other than a bad document). */
  throwOnWrite?: Error;
  /** `field: null` matches every document (a query that forgot the `deletedAt: null` filter acts like this). */
  ignoreNullEquality?: boolean;
}

/** What MongoDB 7 throws when `$mergeObjects` meets a non-object (same code, codeName and message shape). */
class StubMongoServerError extends Error {
  readonly code = 40400;
  readonly codeName = 'Location40400';
  constructor(value: unknown) {
    const type = Array.isArray(value) ? 'array' : typeof value === 'object' ? 'object' : typeof value;
    super(`PlanExecutor error during aggregation :: caused by :: $mergeObjects requires object inputs, but input ${JSON.stringify(value)} is of type ${type}`);
    this.name = 'MongoServerError';
  }
}

/** What MongoDB throws when a dotted `$set` path runs through a null or another non-object (code 28). */
class StubPathNotViableError extends Error {
  readonly code = 28;
  readonly codeName = 'PathNotViable';
  constructor(field: string, value: unknown) {
    super(`Cannot create field in element {${field}: ${JSON.stringify(value)}}`);
    this.name = 'MongoServerError';
  }
}

type Doc = Record<string, unknown>;

const isPlainObject = (v: unknown): v is Doc =>
  typeof v === 'object' && v !== null && !Array.isArray(v) && !(v instanceof Date) && !(v instanceof ObjectId);

function getPath(doc: unknown, path: string): { exists: boolean; value?: unknown } {
  let cur: unknown = doc;
  for (const part of path.split('.')) {
    if (!isPlainObject(cur) || !Object.prototype.hasOwnProperty.call(cur, part)) return { exists: false };
    cur = cur[part];
  }
  return { exists: true, value: cur };
}

/**
 * An in-process users collection.
 *
 * It interprets ONLY what `UserAttributesService` sends: `findOne` by `_id`; `findOneAndUpdate` (returnDocument before) and `updateOne` with a filter of `_id`, `$and`
 * `{ path: { $exists } }` and `{ path: { $type: 'object' } }`, and the classic `$unset`/`$set` (dotted paths allowed).
 * The soft-delete specs share it and send a pipeline of `$set`/`$replaceWith` stages. Any other operator throws, so a change in
 * the service's queries fails loudly here instead of being silently accepted.
 *
 * It does NOT prove: that MongoDB accepts these queries, real atomicity, or how Mongo treats `null`/missing parents
 * (the real-Mongo spec covers those). A call is atomic here only because it runs without awaiting between match and apply.
 */
export class UsersCollectionStub implements UserAttributesCollection {
  readonly docs = new Map<string, Doc>();
  readonly calls: Array<{ op: 'findOne' | 'updateOne' | 'findOneAndUpdate'; filter: Record<string, unknown>; update?: unknown }> = [];
  faults: StubFaults = {};

  // @intent Add a user; `extra` is stored as is (for example `attributes: null`)
  seed(id: string, extra: Doc = {}): void {
    this.docs.set(id, { _id: new ObjectId(id), email: `${id}@example.test`, ...structuredClone(extra) });
  }

  async findOne(filter: Record<string, unknown>): Promise<{ attributes?: Record<string, unknown> | null } | null> {
    this.calls.push({ op: 'findOne', filter });
    await Promise.resolve();
    const doc = this.find(filter);
    if (doc && this.faults.shareReferences) return doc as { attributes?: Record<string, unknown> | null };
    return doc ? (structuredClone(doc) as { attributes?: Record<string, unknown> | null }) : null;
  }

  async findOneAndUpdate(
    filter: Record<string, unknown>,
    update: unknown[] | Record<string, unknown>,
    options: Record<string, unknown> = {},
  ): Promise<{ attributes?: Record<string, unknown> | null } | null> {
    if (options.returnDocument !== 'before') throw new Error('stub: only returnDocument before');
    this.calls.push({ op: 'findOneAndUpdate', filter, update });
    await Promise.resolve();
    if (this.faults.throwOnWrite) throw this.faults.throwOnWrite;
    let doc = this.find(filter);
    if (!doc && this.faults.upsertOnMiss) {
      const id = String(filter._id);
      this.seed(id);
      doc = this.docs.get(id);
    }
    if (!doc) return null;
    const before = { attributes: structuredClone(doc.attributes) } as { attributes?: Record<string, unknown> | null };
    if (this.faults.nonAtomic) {
      await Promise.resolve();
      await Promise.resolve();
    }
    this.apply(doc, update);
    return before;
  }

  async updateOne(
    filter: Record<string, unknown>,
    update: unknown[] | Record<string, unknown>,
  ): Promise<{ matchedCount: number }> {
    this.calls.push({ op: 'updateOne', filter, update });
    await Promise.resolve();
    if (this.faults.throwOnWrite) throw this.faults.throwOnWrite;
    let doc = this.find(filter);
    if (!doc && this.faults.upsertOnMiss) {
      const id = String(filter._id);
      this.seed(id);
      doc = this.docs.get(id);
    }
    if (!doc) return { matchedCount: 0 };
    if (this.faults.nonAtomic) {
      await Promise.resolve();
      await Promise.resolve();
    }
    this.apply(doc, update);
    return { matchedCount: 1 };
  }

  // @intent Spec helper: the stored document itself (not a copy) that a filter matches, or undefined
  peek(filter: Record<string, unknown>): Doc | undefined {
    return this.find(filter);
  }

  private find(filter: Record<string, unknown>): Doc | undefined {
    for (const doc of this.docs.values()) {
      if (this.matches(doc, filter)) return doc;
    }
    return undefined;
  }

  private matches(doc: Doc, filter: Record<string, unknown>): boolean {
    return Object.entries(filter).every(([key, cond]) => {
      if (key === '_id') return String(doc._id) === String(cond);
      if (key === '$and') return (cond as Array<Record<string, unknown>>).every((f) => this.matches(doc, f));
      if (key === '$or') return (cond as Array<Record<string, unknown>>).some((f) => this.matches(doc, f));
      if (key.startsWith('$')) throw new Error(`stub: unsupported filter operator ${key}`);
      // `field: null` matches a missing field and a stored null, as MongoDB does (D12, D14)
      if (cond === null) {
        if (this.faults.ignoreNullEquality) return true;
        const here = getPath(doc, key);
        return !here.exists || here.value == null;
      }
      if (typeof cond === 'string' || typeof cond === 'boolean' || typeof cond === 'number') {
        const here = getPath(doc, key);
        return here.exists && here.value === cond;
      }
      if (isPlainObject(cond) && Object.keys(cond).join() === '$type' && cond.$type === 'object') {
        const here = getPath(doc, key);
        return here.exists && isPlainObject(here.value);
      }
      if (!isPlainObject(cond) || Object.keys(cond).join() !== '$exists') {
        throw new Error(`stub: unsupported condition on ${key}`);
      }
      const found = getPath(doc, key);
      if (cond.$exists === false && this.faults.existsAsValueTest) return !found.exists || found.value == null;
      return found.exists === cond.$exists;
    });
  }

  private apply(doc: Doc, update: unknown[] | Record<string, unknown>): void {
    if (Array.isArray(update)) {
      for (const stage of update) {
        if (isPlainObject(stage) && Object.keys(stage).join() === '$replaceWith') {
          const replacement = this.evaluate(stage.$replaceWith, doc);
          if (!isPlainObject(replacement)) throw new Error('stub: $replaceWith needs a document');
          for (const key of Object.keys(doc)) delete doc[key];
          const cloned = structuredClone(replacement) as Doc;
          if (replacement._id instanceof ObjectId) cloned._id = replacement._id; // a clone loses the ObjectId class
          Object.assign(doc, cloned);
          continue;
        }
        if (!isPlainObject(stage) || Object.keys(stage).join() !== '$set') throw new Error('stub: only $set and $replaceWith stages');
        const next: Doc = {};
        for (const [field, expr] of Object.entries(stage.$set as Doc)) {
          if (field.includes('.') || field.startsWith('$')) throw new Error(`stub: unsupported $set field ${field}`);
          next[field] = this.evaluate(expr, doc);
        }
        Object.assign(doc, structuredClone(next));
      }
      return;
    }
    for (const [op, body] of Object.entries(update)) {
      if (op === '$set') {
        // check every path first so a refused update changes nothing, as one MongoDB update does
        const writes: Array<[Doc, string, unknown]> = [];
        const created: Array<[Doc, string]> = [];
        try {
          for (const [field, value] of Object.entries(body as Doc)) {
            const parts = field.split('.');
            const last = parts.pop() as string;
            let parent: Doc = doc;
            for (const part of parts) {
              if (!Object.prototype.hasOwnProperty.call(parent, part)) {
                parent[part] = {};
                created.push([parent, part]);
              }
              const next = parent[part];
              if (!isPlainObject(next)) throw new StubPathNotViableError(part, next);
              parent = next;
            }
            writes.push([parent, last, value]);
          }
        } catch (error) {
          for (const [parent, part] of created.reverse()) delete parent[part];
          throw error;
        }
        for (const [parent, last, value] of writes) parent[last] = structuredClone(value);
      } else if (op === '$unset') {
        for (const path of Object.keys(body as Doc)) {
          const parts = path.split('.');
          const last = parts.pop() as string;
          const parent = parts.length ? getPath(doc, parts.join('.')) : { exists: true, value: doc };
          if (parent.exists && isPlainObject(parent.value)) delete parent.value[last];
        }
      } else {
        throw new Error(`stub: unsupported update operator ${op}`);
      }
    }
  }

  private evaluate(expr: unknown, doc: Doc, env: Record<string, unknown> = {}): unknown {
    const ev = (e: unknown, scope: Record<string, unknown> = env): unknown => this.evaluate(e, doc, scope);
    if (typeof expr === 'string' && expr.startsWith('$$')) {
      if (expr === '$$REMOVE') return REMOVE;
      const [name, ...rest] = expr.slice(2).split('.');
      if (!(name in env)) throw new Error(`stub: unknown variable ${name}`);
      return rest.length ? getPath(env[name], rest.join('.')).value : env[name];
    }
    if (typeof expr === 'string' && expr.startsWith('$')) return getPath(doc, expr.slice(1)).value;
    if (Array.isArray(expr)) return expr.map((e) => ev(e));
    if (!isPlainObject(expr)) return expr;
    const keys = Object.keys(expr);
    if (keys.length === 1 && keys[0].startsWith('$')) {
      const [op] = keys;
      const arg = expr[op];
      switch (op) {
        case '$literal':
          return arg;
        case '$ifNull': {
          const [a, b] = (arg as unknown[]).map((e) => ev(e));
          return a === undefined || a === null ? b : a;
        }
        case '$mergeObjects': {
          const parts = (arg as unknown[]).map((e) => ev(e));
          const out: Doc = {};
          for (const part of parts) {
            if (part === undefined || part === null) continue;
            if (!isPlainObject(part)) throw new StubMongoServerError(part);
            Object.assign(out, part);
          }
          return out;
        }
        case '$cond': {
          const [c, yes, no] = arg as unknown[];
          return ev(c) === true ? ev(yes) : ev(no);
        }
        case '$eq': {
          const [a, b] = (arg as unknown[]).map((e) => ev(e));
          return a === b;
        }
        case '$not':
          return !(ev((arg as unknown[])[0]) === true);
        case '$in': {
          const [needle, hay] = (arg as unknown[]).map((e) => ev(e));
          if (!Array.isArray(hay)) throw new Error('stub: $in needs an array');
          return hay.includes(needle);
        }
        case '$add': {
          const nums = (arg as unknown[]).map((e) => ev(e));
          if (nums.some((n) => typeof n !== 'number')) throw new Error('stub: $add needs numbers');
          return (nums as number[]).reduce((s, n) => s + n, 0);
        }
        case '$concat': {
          const parts = (arg as unknown[]).map((e) => ev(e));
          return parts.some((p) => p === undefined || p === null) ? null : parts.map(String).join('');
        }
        case '$toString': {
          const v = ev(arg);
          return v instanceof ObjectId ? v.toHexString() : v === undefined || v === null ? null : String(v);
        }
        case '$type': {
          const v = ev(arg);
          if (v === undefined) return 'missing';
          if (v === null) return 'null';
          if (Array.isArray(v)) return 'array';
          if (v instanceof Date) return 'date';
          if (v instanceof ObjectId) return 'objectId';
          if (typeof v === 'object') return 'object';
          return typeof v === 'string' ? 'string' : typeof v === 'boolean' ? 'bool' : 'double';
        }
        case '$objectToArray': {
          const v = ev(arg);
          if (!isPlainObject(v)) throw new Error('stub: $objectToArray needs an object');
          return Object.entries(v).map(([k, val]) => ({ k, v: val }));
        }
        case '$arrayToObject': {
          const v = ev(arg);
          if (!Array.isArray(v)) throw new Error('stub: $arrayToObject needs an array');
          return Object.fromEntries(v.map((e) => [(e as { k: string }).k, (e as { v: unknown }).v]));
        }
        case '$filter': {
          const spec = arg as { input: unknown; as: string; cond: unknown };
          const input = ev(spec.input);
          if (!Array.isArray(input)) throw new Error('stub: $filter needs an array');
          return input.filter((item) => ev(spec.cond, { ...env, [spec.as]: item }) === true);
        }
        case '$map': {
          const spec = arg as { input: unknown; as: string; in: unknown };
          const input = ev(spec.input);
          if (!Array.isArray(input)) throw new Error('stub: $map needs an array');
          return input.map((item) => ev(spec.in, { ...env, [spec.as]: item }));
        }
        default:
          throw new Error(`stub: unsupported expression ${op}`);
      }
    }
    const out: Doc = {};
    for (const [k, v] of Object.entries(expr)) {
      if (k.startsWith('$')) throw new Error(`stub: unsupported expression ${k}`);
      const value = ev(v);
      if (value !== REMOVE && value !== undefined) out[k] = value;
    }
    return out;
  }
}

/** A `$$REMOVE` marker: the field is left out of the object being built. */
const REMOVE = Symbol('REMOVE');

/** The raw `password_reset_tokens` collection the delete cleans up (`deleteMany` by `userId`). */
export class TokensCollectionStub {
  readonly rows: Array<{ userId: string; token: string }> = [];
  readonly deletes: Array<Record<string, unknown>> = [];
  failOnDelete?: Error;
  async deleteMany(filter: Record<string, unknown>): Promise<{ deletedCount: number }> {
    this.deletes.push(filter);
    await Promise.resolve();
    if (this.failOnDelete) throw this.failOnDelete;
    const before = this.rows.length;
    for (let n = this.rows.length - 1; n >= 0; n--) if (this.rows[n].userId === filter.userId) this.rows.splice(n, 1);
    return { deletedCount: before - this.rows.length };
  }
}

/** The repository the service asks for, backed by a collection; records identity-map drops. */
export function usersRepositoryOver(collection: UserAttributesCollection, tokens: TokensCollectionStub = new TokensCollectionStub()) {
  const dropped: unknown[] = [];
  const managed = new Map<string, object>();
  const uow = {
    getById: (_name: string, id: string) => managed.get(id),
    unsetIdentity: (entity: object) => {
      dropped.push(entity);
    },
  };
  const em = {
    getMetadata: () => ({ get: (entity: string) => ({ collection: entity === 'PasswordResetToken' ? 'password_reset_tokens' : 'users' }) }),
    getConnection: () => ({ getCollection: (name: string) => (name === 'password_reset_tokens' ? tokens : collection) }),
    getUnitOfWork: () => uow,
  };
  return { repository: { getEntityManager: () => em }, dropped, managed, tokens };
}

// @intent A valid 24-hex user id for a test
export const newUserId = (): string => new ObjectId().toHexString();

/**
 * The conformance suite names its users `u1`, `u2` and `nobody`, but the provider only accepts stored ids (24 hex).
 * This wrapper maps those names to real ids (seeded or not); a blank id is passed through unchanged so the
 * "userId is required" rule is still exercised by the real provider.
 * @intent Let a name-based suite drive a provider that keys on ObjectIds
 */
export function withNamedUsers(port: UserAttributesPort, ids: Record<string, string>): UserAttributesPort {
  const map = (name: string): string => (name.trim() === '' ? name : (ids[name] ?? name));
  return {
    getNamespace: (u, ns) => port.getNamespace(map(u), ns),
    get: (u, ns, k) => port.get(map(u), ns, k),
    patch: (u, ns, keys: Record<string, AttributeValue>) => port.patch(map(u), ns, keys),
    deleteKey: (u, ns, k) => port.deleteKey(map(u), ns, k),
    patchIfAbsent: (u, ns, keys: Record<string, AttributeValue>) => port.patchIfAbsent(map(u), ns, keys),
  };
}

/** The user names the shared suite uses. `nobody` is left out on purpose: it must stay unknown. */
export const CONFORMANCE_USER_NAMES = ['u1', 'u2'] as const;

