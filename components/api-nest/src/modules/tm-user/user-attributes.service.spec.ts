import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@mikro-orm/nestjs';
import type { AttributeValue } from '@thonnas/contracts';
import { USER_EVENTS } from './events/user.events';
import { TM_USER_ATTRIBUTES_IMPL, TM_USER_EVENTS_IMPL } from './tm-user.tokens';
import { User } from './user.entity';
import { ATTRIBUTE_NAME_PATTERN, UserAttributesService } from './user-attributes.service';
import { UserAttributesConfigError, UserAttributesError } from './user-attributes.errors';
import {
  newUserId,
  recordingEvents,
  type StubFaults,
  UsersCollectionStub,
  usersRepositoryOver,
} from './user-attributes.test-support';

/**
 * Rule matrix for the `UserAttributesService` provider (AC-7.6, AC-12.3).
 *
 * rule  | what it says                                                     | cases (describe)            | mutants (negative cases; each must be caught by its OWN rule tag)
 * [P1]  | blank userId throws "userId is required" first, every method     | P1                          | none (covered by the in-memory double rows)
 * [P2]  | unknown or non-ObjectId id READS as {} / undefined               | P2                          | none
 * [P3]  | a write to an unknown user is refused, never upserts            | P3                          | write to an unknown user that upserts
 * [P4]  | values are scalars or string[]; others refused, nothing written | P4                          | validation after the write; value check missing
 * [P5]  | namespace and key match ^[A-Za-z0-9_-]+$ and not __proto__       | P5                          | key and namespace charset check missing
 * [P6]  | whole-input defaults: bad keys / non-string userId = invalid_input | P6                        | none
 * [P7]  | patchIfAbsent: one update, all-or-nothing, null is present      | P7                          | non-atomic check then write; null-as-absent value test
 * [P8]  | events: type (also under concurrency), payload keys only, one per key, after the write | P8   | publish before the write; publish on false; publish on a no-op delete; extra payload field; created/updated from a read before the write
 * [P9]  | reads return copies                                              | P9                          | read that returns the internal object
 * [P10] | construction errors are the module's own                         | P10                         | none (runtime cases)
 * [P11] | non-object `attributes` / `attributes.<ns>`: invalid_input, nothing written, no event; other store errors pass through unchanged | P11 | unguarded write; catch-all that translates every store error
 */

const NS = 'ns';
const NOT_AN_OBJECT_ID = 'u1';

class Env {
  readonly coll = new UsersCollectionStub();
  readonly events = recordingEvents();
  readonly id = newUserId();
  readonly repo = usersRepositoryOver(this.coll);
  readonly svc: UserAttributesService;

  constructor(
    faults: StubFaults = {},
    Service: new (users: never, events: never) => UserAttributesService = UserAttributesService as never,
  ) {
    this.coll.faults = faults;
    this.coll.seed(this.id);
    this.svc = new Service(this.repo.repository as never, this.events as never);
  }

  /** What is stored for the seeded user. */
  doc(): Record<string, unknown> {
    return this.coll.docs.get(this.id) as Record<string, unknown>;
  }

  updates(): number {
    return this.coll.calls.filter((c) => c.op === 'updateOne' || c.op === 'findOneAndUpdate').length;
  }
}

const rejection = async (p: Promise<unknown>): Promise<unknown> => p.then(() => undefined, (e: unknown) => e);
const codeOf = async (p: Promise<unknown>): Promise<string | undefined> =>
  ((await rejection(p)) as UserAttributesError | undefined)?.code;

const BAD_VALUES: Array<[string, unknown]> = [
  ['NaN', Number.NaN],
  ['Infinity', Number.POSITIVE_INFINITY],
  ['a nested object', { nested: 1 }],
  ['an array with a non-string item', ['a', 1]],
  ['a function', () => 1],
  ['undefined', undefined],
];
const BAD_NAMES = ['', 'a.b', '$x', '__proto__', 'a b'];

// ---- rule checks shared by the rule cases and by the mutants: each returns the violations it finds, tagged with its rule ----

const tagged = (rule: string, found: string[]): string[] => found.map((f) => `[${rule}] ${f}`);

async function violationsConcurrent(env: Env): Promise<string[]> {
  const results = await Promise.all([
    env.svc.patchIfAbsent(env.id, NS, { code: 'A' }),
    env.svc.patchIfAbsent(env.id, NS, { code: 'B' }),
  ]);
  return tagged('P7', results.filter(Boolean).length === 1 ? [] : [`${results.filter(Boolean).length} callers won the same key`]);
}

async function violationsStoredNull(env: Env): Promise<string[]> {
  env.doc().attributes = { [NS]: { code: null } };
  const won = await env.svc.patchIfAbsent(env.id, NS, { code: 'x' });
  return tagged('P7', won === false && (env.doc().attributes as any)[NS].code === null ? [] : ['a stored null was overwritten']);
}

async function violationsValueChecks(env: Env): Promise<string[]> {
  const found: string[] = [];
  for (const [label, bad] of BAD_VALUES) {
    for (const call of [
      () => env.svc.patch(env.id, NS, { ok: 'fine', bad } as never),
      () => env.svc.patchIfAbsent(env.id, NS, { ok: 'fine', bad } as never),
    ]) {
      const code = await codeOf(call());
      if (code !== 'invalid_input') found.push(`${label}: ${code ?? 'accepted'}`);
    }
  }
  if (env.updates() > 0) found.push(`${env.updates()} write(s) reached the collection`);
  return tagged('P4', found);
}

async function violationsNameChecks(env: Env): Promise<string[]> {
  const found: string[] = [];
  for (const bad of BAD_NAMES) {
    const keys = JSON.parse(`{${JSON.stringify(bad)}: "v"}`) as Record<string, AttributeValue>;
    const calls = [
      () => env.svc.patch(env.id, bad, { k: 'v' }),
      () => env.svc.patch(env.id, NS, keys),
      () => env.svc.patchIfAbsent(env.id, bad, { k: 'v' }),
      () => env.svc.patchIfAbsent(env.id, NS, keys),
      () => env.svc.deleteKey(env.id, bad, 'k'),
      () => env.svc.deleteKey(env.id, NS, bad),
    ];
    for (const call of calls) {
      const code = await codeOf(call());
      if (code !== 'invalid_input') found.push(`${JSON.stringify(bad)}: ${code ?? 'accepted'}`);
    }
  }
  if (env.updates() > 0) found.push(`${env.updates()} write(s) reached the collection`);
  return tagged('P5', found);
}

async function violationsUnknownUserWrites(env: Env): Promise<string[]> {
  const stranger = newUserId();
  const before = env.coll.docs.size;
  const found: string[] = [];
  const calls: Array<[string, () => Promise<unknown>]> = [
    ['patch', () => env.svc.patch(stranger, NS, { k: 'v' })],
    ['patchIfAbsent', () => env.svc.patchIfAbsent(stranger, NS, { k: 'v' })],
    ['deleteKey', () => env.svc.deleteKey(stranger, NS, 'k')],
  ];
  for (const [name, call] of calls) {
    const code = await codeOf(call());
    if (code !== 'user_not_found') found.push(`${name}: ${code ?? 'accepted'}`);
  }
  if (env.coll.docs.size !== before) found.push('a user was created');
  if (env.events.envelopes.length > 0) found.push('an event was published');
  return tagged('P3', found);
}

async function violationsEmitAfterWrite(env: Env): Promise<string[]> {
  const found: string[] = [];
  env.events.beforePublish = (e) => {
    const bag = ((env.doc().attributes ?? {}) as Record<string, Record<string, unknown>>)[e.payload.namespace] ?? {};
    if (!Object.prototype.hasOwnProperty.call(bag, e.payload.key)) found.push(`${e.eventType} ${e.payload.key} before the write`);
  };
  await env.svc.patchIfAbsent(env.id, NS, { a: '1' });
  await env.svc.patch(env.id, NS, { b: '2' });
  return tagged('P8', found);
}

async function violationsEmitOnFalse(env: Env): Promise<string[]> {
  await env.svc.patch(env.id, NS, { code: 'FIRST' });
  const before = env.events.envelopes.length;
  const won = await env.svc.patchIfAbsent(env.id, NS, { code: 'SECOND' });
  return tagged('P8', won === false && env.events.envelopes.length === before ? [] : ['an event followed a false result']);
}

async function violationsNoopDelete(env: Env): Promise<string[]> {
  await env.svc.deleteKey(env.id, NS, 'missing');
  return tagged('P8', env.events.envelopes.length === 0 ? [] : ['an event followed a delete of a missing key']);
}

async function violationsPayload(env: Env): Promise<string[]> {
  await env.svc.patch(env.id, NS, { a: '1', b: ['x'] });
  await env.svc.patch(env.id, NS, { a: '2' });
  await env.svc.deleteKey(env.id, NS, 'a');
  return tagged(
    'P8',
    env.events.envelopes.every((e) => Object.keys(e.payload).sort().join() === 'key,namespace,userId')
      ? []
      : ['a payload carries more than userId, namespace and key'],
  );
}

async function violationsConcurrentPatchEvents(env: Env): Promise<string[]> {
  await Promise.all([env.svc.patch(env.id, NS, { k: '1' }), env.svc.patch(env.id, NS, { k: '2' })]);
  const types = env.events.envelopes.map((e) => e.eventType).sort();
  return tagged(
    'P8',
    types.join() === 'user.attribute.created,user.attribute.updated'
      ? []
      : [`two concurrent patches of a new key published ${types.join(' + ')}`],
  );
}

const NON_OBJECT_STORES: Array<[string, unknown]> = [
  ['attributes.ns is a string', { [NS]: 'x' }],
  ['attributes.ns is an array', { [NS]: ['a'] }],
  ['attributes.ns is a number', { [NS]: 7 }],
  ['attributes is a string', 'x'],
  ['attributes is an array', ['a']],
];

async function violationsNonObjectStore(env: Env): Promise<string[]> {
  const found: string[] = [];
  const storeFailure = new Error('disk on fire');
  for (const [label, attributes] of NON_OBJECT_STORES) {
    env.doc().attributes = attributes;
    const stored = JSON.stringify(env.doc());
    const calls: Array<[string, () => Promise<unknown>]> = [
      ['patch', () => env.svc.patch(env.id, NS, { k: 'v' })],
      ['patchIfAbsent', () => env.svc.patchIfAbsent(env.id, NS, { k: 'v' })],
    ];
    for (const [name, call] of calls) {
      const err = (await rejection(call())) as UserAttributesError | undefined;
      if (err?.code !== 'invalid_input' || err.message !== `attributes.${NS} is not an object`) {
        found.push(`${name}, ${label}: ${err ? `${err.name} ${err.message}` : 'accepted'}`);
      }
      if (JSON.stringify(env.doc()) !== stored) found.push(`${name}, ${label}: the document changed`);
      env.coll.faults = { ...env.coll.faults, throwOnWrite: storeFailure };
      const other = await rejection(call());
      env.coll.faults = { ...env.coll.faults, throwOnWrite: undefined };
      if (other !== storeFailure) found.push(`${name}: another store error did not propagate unchanged`);
    }
  }
  if (env.events.envelopes.length > 0) found.push('an event was published');
  return tagged('P11', found);
}

async function violationsCopies(env: Env): Promise<string[]> {
  await env.svc.patch(env.id, NS, { list: ['x'] });
  const bag = (await env.svc.getNamespace(env.id, NS)) as Record<string, string[]>;
  bag.list.push('mutated');
  ((await env.svc.get(env.id, NS, 'list')) as string[]).push('mutated-too');
  const again = await env.svc.getNamespace(env.id, NS);
  return tagged('P9', JSON.stringify(again) === JSON.stringify({ list: ['x'] }) ? [] : ['a read value changed the stored one']);
}

// ---- mutants: each is a wrong provider (or a wrong store) that one rule check must catch ----

class ValidateAfterWrite extends UserAttributesService {
  private lenient = false;
  protected override validateWrite(userId: string, namespace: string, keys: unknown): Array<[string, AttributeValue]> {
    if (this.lenient) return Object.entries(keys as Record<string, AttributeValue>);
    return super.validateWrite(userId, namespace, keys);
  }
  override async patch(userId: string, namespace: string, keys: Record<string, AttributeValue>): Promise<void> {
    this.lenient = true;
    try {
      await super.patch(userId, namespace, keys);
    } finally {
      this.lenient = false;
    }
    super.validateWrite(userId, namespace, keys);
  }
}
class NoValueCheck extends UserAttributesService {
  protected override assertValue(): void {}
}
class NoKeyCharsetCheck extends UserAttributesService {
  protected override assertName(what: 'namespace' | 'key', name: unknown): void {
    this.assertString(what, name);
  }
}
class EmitBeforeWrite extends UserAttributesService {
  override async patch(userId: string, namespace: string, keys: Record<string, AttributeValue>): Promise<void> {
    await this.emit(
      userId,
      namespace,
      Object.keys(keys).map((key) => ({ type: USER_EVENTS.ATTRIBUTE_CREATED, key })),
    );
    await super.patch(userId, namespace, keys);
  }
  override async patchIfAbsent(userId: string, namespace: string, keys: Record<string, AttributeValue>): Promise<boolean> {
    await this.emit(
      userId,
      namespace,
      Object.keys(keys).map((key) => ({ type: USER_EVENTS.ATTRIBUTE_CREATED, key })),
    );
    return super.patchIfAbsent(userId, namespace, keys);
  }
}
class EmitOnFalse extends UserAttributesService {
  override async patchIfAbsent(userId: string, namespace: string, keys: Record<string, AttributeValue>): Promise<boolean> {
    const won = await super.patchIfAbsent(userId, namespace, keys);
    if (!won) {
      await this.emit(
        userId,
        namespace,
        Object.keys(keys).map((key) => ({ type: USER_EVENTS.ATTRIBUTE_CREATED, key })),
      );
    }
    return won;
  }
}
class EmitOnNoopDelete extends UserAttributesService {
  override async deleteKey(userId: string, namespace: string, key: string): Promise<void> {
    await super.deleteKey(userId, namespace, key);
    await this.emit(userId, namespace, [{ type: USER_EVENTS.ATTRIBUTE_DELETED, key }]);
  }
}
class ExtraPayloadField extends UserAttributesService {
  protected override async emit(userId: string, namespace: string, events: Array<{ type: never; key: string }>): Promise<void> {
    for (const { type, key } of events) {
      await this.events.publish({
        aggregateId: userId,
        eventType: type,
        payload: { userId, namespace, key, value: 'leaked' },
        occurredAt: new Date().toISOString(),
      });
    }
  }
}
class SharedCopy extends UserAttributesService {
  protected override copy<T>(value: T): T {
    return value;
  }
}

class EventTypeFromEarlierRead extends UserAttributesService {
  protected override async mergeReturningPrevious(
    id: never,
    userId: string,
    namespace: string,
    entries: Array<[string, AttributeValue]>,
  ): Promise<Record<string, AttributeValue>> {
    const earlier = await this.getNamespace(userId, namespace);
    await super.mergeReturningPrevious(id, userId, namespace, entries);
    return earlier;
  }
}
class NoShapeGuard extends UserAttributesService {
  protected override shapeGuard(): Array<Record<string, unknown>> {
    return [];
  }
}
class CatchAllStoreError extends UserAttributesService {
  override async patch(userId: string, namespace: string, keys: Record<string, AttributeValue>): Promise<void> {
    try {
      await super.patch(userId, namespace, keys);
    } catch {
      throw new UserAttributesError('invalid_input', `attributes.${namespace} is not an object`);
    }
  }
  override async patchIfAbsent(userId: string, namespace: string, keys: Record<string, AttributeValue>): Promise<boolean> {
    try {
      return await super.patchIfAbsent(userId, namespace, keys);
    } catch {
      throw new UserAttributesError('invalid_input', `attributes.${namespace} is not an object`);
    }
  }
}

interface Mutant {
  name: string;
  rule: string;
  faults?: StubFaults;
  service?: new (users: never, events: never) => UserAttributesService;
  check: (env: Env) => Promise<string[]>;
}

const MUTANTS: Mutant[] = [
  { name: 'check-then-write patchIfAbsent that is not atomic', rule: 'P7', faults: { nonAtomic: true }, check: violationsConcurrent },
  { name: 'validation that runs after the write', rule: 'P4', service: ValidateAfterWrite as never, check: violationsValueChecks },
  { name: 'value check that is missing', rule: 'P4', service: NoValueCheck as never, check: violationsValueChecks },
  { name: 'key and namespace charset check that is missing', rule: 'P5', service: NoKeyCharsetCheck as never, check: violationsNameChecks },
  { name: 'write to an unknown user that upserts', rule: 'P3', faults: { upsertOnMiss: true }, check: violationsUnknownUserWrites },
  { name: 'null-as-absent value test in place of a presence test', rule: 'P7', faults: { existsAsValueTest: true }, check: violationsStoredNull },
  { name: 'publish that happens before the write', rule: 'P8', service: EmitBeforeWrite as never, check: violationsEmitAfterWrite },
  { name: 'publish that happens when patchIfAbsent returns false', rule: 'P8', service: EmitOnFalse as never, check: violationsEmitOnFalse },
  { name: 'publish that happens for a delete of a missing key', rule: 'P8', service: EmitOnNoopDelete as never, check: violationsNoopDelete },
  { name: 'payload with an extra field', rule: 'P8', service: ExtraPayloadField as never, check: violationsPayload },
  { name: 'read that returns the internal object', rule: 'P9', faults: { shareReferences: true }, service: SharedCopy as never, check: violationsCopies },
  { name: 'created or updated taken from a read made before the write', rule: 'P8', service: EventTypeFromEarlierRead as never, check: violationsConcurrentPatchEvents },
  { name: 'write to a non-object namespace that is not guarded', rule: 'P11', service: NoShapeGuard as never, check: violationsNonObjectStore },
  { name: 'catch-all that turns every store error into invalid_input', rule: 'P11', service: CatchAllStoreError as never, check: violationsNonObjectStore },
];

describe('UserAttributesService', () => {
  describe('[P1] userId first and blank, per method', () => {
    const calls: Record<string, (s: UserAttributesService, u: string) => Promise<unknown>> = {
      getNamespace: (s, u) => s.getNamespace(u, NS),
      get: (s, u) => s.get(u, NS, 'k'),
      patch: (s, u) => s.patch(u, NS, { k: 'v' }),
      deleteKey: (s, u) => s.deleteKey(u, NS, 'k'),
      patchIfAbsent: (s, u) => s.patchIfAbsent(u, NS, { k: 'v' }),
    };
    it.each(Object.keys(calls))('[P1] %s rejects "" and blanks with "userId is required" and queries nothing', async (name) => {
      const env = new Env();
      for (const blank of ['', '   ']) {
        await expect(calls[name](env.svc, blank)).rejects.toThrow('userId is required');
      }
      expect(env.coll.calls).toHaveLength(0);
    });

    it('[P1] a blank userId wins over a bad namespace, bad keys and bad values', async () => {
      const env = new Env();
      await expect(env.svc.patch(' ', '', { 'a.b': NaN } as never)).rejects.toThrow('userId is required');
      await expect(env.svc.patchIfAbsent('', '$x', null as never)).rejects.toThrow('userId is required');
      await expect(env.svc.deleteKey('', 'a.b', '$')).rejects.toThrow('userId is required');
    });
  });

  describe('[P2] unknown or non-ObjectId ids read as empty', () => {
    it('[P2] a well-formed id with no user reads {} and undefined', async () => {
      const env = new Env();
      const stranger = newUserId();
      expect(await env.svc.getNamespace(stranger, NS)).toEqual({});
      expect(await env.svc.get(stranger, NS, 'k')).toBeUndefined();
    });

    it.each([NOT_AN_OBJECT_ID, 'nobody', 'z'.repeat(24), '5f'.repeat(11) + 'a'])(
      '[P2] the id %s is not a user id: reads empty and sends no query',
      async (id) => {
        const env = new Env();
        expect(await env.svc.getNamespace(id, NS)).toEqual({});
        expect(await env.svc.get(id, NS, 'k')).toBeUndefined();
        expect(env.coll.calls).toHaveLength(0);
      },
    );

    it('[P2] a known user with no attributes, null attributes, or another namespace reads empty', async () => {
      const env = new Env();
      expect(await env.svc.getNamespace(env.id, NS)).toEqual({});
      env.doc().attributes = null;
      expect(await env.svc.getNamespace(env.id, NS)).toEqual({});
      env.doc().attributes = { other: { k: 'v' } };
      expect(await env.svc.get(env.id, NS, 'k')).toBeUndefined();
      expect(await env.svc.get(env.id, 'other', 'k')).toBe('v');
    });
  });

  describe('[P3] a write to an unknown user is refused and never upserts', () => {
    it('[P3] patch, patchIfAbsent and deleteKey on a well-formed unknown id give user_not_found, create nothing, emit nothing', async () => {
      const env = new Env();
      expect(await violationsUnknownUserWrites(env)).toEqual([]);
    });

    it.each([NOT_AN_OBJECT_ID, 'z'.repeat(24)])('[P3] the non-user id %s is refused on every write', async (id) => {
      const env = new Env();
      expect(await codeOf(env.svc.patch(id, NS, { k: 'v' }))).toBe('user_not_found');
      expect(await codeOf(env.svc.patchIfAbsent(id, NS, { k: 'v' }))).toBe('user_not_found');
      expect(await codeOf(env.svc.deleteKey(id, NS, 'k'))).toBe('user_not_found');
      expect(env.updates()).toBe(0);
    });

    it('[P3] a user deleted just before the write lands is refused (patch)', async () => {
      const env = new Env();
      const original = env.coll.findOneAndUpdate.bind(env.coll);
      env.coll.findOneAndUpdate = async (f, u, o) => {
        env.coll.docs.delete(env.id);
        return original(f, u, o);
      };
      expect(await codeOf(env.svc.patch(env.id, NS, { k: 'v' }))).toBe('user_not_found');
      expect(env.events.envelopes).toHaveLength(0);
    });

    it('[P3] the error is typed: UserAttributesError with code user_not_found', async () => {
      const env = new Env();
      const err = await rejection(env.svc.patch(newUserId(), NS, { k: 'v' }));
      expect(err).toBeInstanceOf(UserAttributesError);
      expect((err as UserAttributesError).code).toBe('user_not_found');
    });
  });

  describe('[P4] values are scalars or string arrays', () => {
    it('[P4] NaN, Infinity, a nested object, a mixed array, a function and undefined are refused, nothing written', async () => {
      const env = new Env();
      expect(await violationsValueChecks(env)).toEqual([]);
      expect(env.doc().attributes).toBeUndefined();
    });

    it.each(BAD_VALUES)('[P4] patch refuses %s even when it comes after a good key', async (_label, bad) => {
      const env = new Env();
      await expect(env.svc.patch(env.id, NS, { first: 'ok', bad } as never)).rejects.toThrow('invalid attribute value');
      expect(env.updates()).toBe(0);
    });

    it('[P4] stores strings, finite numbers, booleans, null and string arrays, and a "$" string stays a literal', async () => {
      const env = new Env();
      const bag = { s: 'a', n: 2.5, b: false, z: null, list: ['x', '$y'], dollar: '$attributes.ns' };
      await env.svc.patch(env.id, NS, bag);
      expect(await env.svc.getNamespace(env.id, NS)).toEqual(bag);
    });
  });

  describe('[P5] namespace and key charset', () => {
    it('[P5] "", "a.b", "$x", "__proto__" and "a b" are refused for namespace and key on every write, nothing written', async () => {
      const env = new Env();
      expect(await violationsNameChecks(env)).toEqual([]);
    });

    it.each(['a', 'A_b-9', '0'])('[P5] %s is an allowed name', async (name) => {
      const env = new Env();
      await env.svc.patch(env.id, name, { [name]: 'v' });
      expect(await env.svc.get(env.id, name, name)).toBe('v');
    });

    it('[P5] the pattern is exported and is the one rule', () => {
      expect(ATTRIBUTE_NAME_PATTERN.source).toBe('^[A-Za-z0-9_-]+$');
    });

    it('[P5] a non-string namespace or key is invalid_input on reads too', async () => {
      const env = new Env();
      expect(await codeOf(env.svc.getNamespace(env.id, 5 as never))).toBe('invalid_input');
      expect(await codeOf(env.svc.get(env.id, NS, null as never))).toBe('invalid_input');
    });
  });

  describe('[P6] whole-input defaults', () => {
    it.each([null, 7, 'text', ['a']])('[P6] keys %p gives invalid_input on patch and patchIfAbsent', async (keys) => {
      const env = new Env();
      expect(await codeOf(env.svc.patch(env.id, NS, keys as never))).toBe('invalid_input');
      expect(await codeOf(env.svc.patchIfAbsent(env.id, NS, keys as never))).toBe('invalid_input');
      expect(env.updates()).toBe(0);
    });

    it.each([123, null, undefined, {}])('[P6] a non-string userId %p gives invalid_input on every method', async (userId) => {
      const env = new Env();
      const u = userId as never;
      expect(await codeOf(env.svc.getNamespace(u, NS))).toBe('invalid_input');
      expect(await codeOf(env.svc.get(u, NS, 'k'))).toBe('invalid_input');
      expect(await codeOf(env.svc.patch(u, NS, { k: 'v' }))).toBe('invalid_input');
      expect(await codeOf(env.svc.deleteKey(u, NS, 'k'))).toBe('invalid_input');
      expect(await codeOf(env.svc.patchIfAbsent(u, NS, { k: 'v' }))).toBe('invalid_input');
    });
  });

  describe('[P7] patchIfAbsent', () => {
    it('[P7] writes every key with ONE conditional update and no prior read', async () => {
      const env = new Env();
      expect(await env.svc.patchIfAbsent(env.id, NS, { a: '1', b: '2' })).toBe(true);
      expect(env.coll.calls.map((c) => c.op)).toEqual(['updateOne']);
      const call = env.coll.calls[0];
      expect(Object.keys(call.update as object)).toEqual(['$set']);
      expect(JSON.stringify(call.filter)).toContain('"$exists":false');
      expect(await env.svc.getNamespace(env.id, NS)).toEqual({ a: '1', b: '2' });
    });

    it('[P7] is all-or-nothing: one present key returns false and writes nothing', async () => {
      const env = new Env();
      await env.svc.patch(env.id, NS, { code: 'FIRST' });
      expect(await env.svc.patchIfAbsent(env.id, NS, { code: 'SECOND', extra: 'x' })).toBe(false);
      expect(await env.svc.getNamespace(env.id, NS)).toEqual({ code: 'FIRST' });
    });

    it('[P7] a stored null counts as present', async () => {
      const env = new Env();
      expect(await violationsStoredNull(env)).toEqual([]);
    });

    it('[P7] empty keys returns true and touches nothing, even for an unknown user', async () => {
      const env = new Env();
      expect(await env.svc.patchIfAbsent(env.id, NS, {})).toBe(true);
      expect(await env.svc.patchIfAbsent(newUserId(), NS, {})).toBe(true);
      expect(env.coll.calls).toHaveLength(0);
      expect(env.events.envelopes).toHaveLength(0);
    });

    it('[P7] two concurrent callers on one key: exactly one wins and one value is stored', async () => {
      const env = new Env();
      expect(await violationsConcurrent(env)).toEqual([]);
      expect(['A', 'B']).toContain((env.doc().attributes as any)[NS].code);
    });

    it('[P7] two concurrent callers on different keys both win', async () => {
      const env = new Env();
      const results = await Promise.all([env.svc.patchIfAbsent(env.id, NS, { a: '1' }), env.svc.patchIfAbsent(env.id, NS, { b: '2' })]);
      expect(results).toEqual([true, true]);
      expect(await env.svc.getNamespace(env.id, NS)).toEqual({ a: '1', b: '2' });
    });

    it.each([
      ['attributes missing', undefined],
      ['attributes null', null],
      ['namespace absent', { other: { k: 'v' } }],
    ])('[P7] works when %s and keeps other namespaces', async (_label, attributes) => {
      const env = new Env();
      if (attributes !== undefined) env.doc().attributes = attributes;
      expect(await env.svc.patchIfAbsent(env.id, NS, { code: '$x' })).toBe(true);
      expect(await env.svc.get(env.id, NS, 'code')).toBe('$x');
      expect((env.doc().attributes as any).other).toEqual(attributes ? (attributes as any).other : undefined);
    });

    it('[P7] when nothing matched, a second read tells a present key (false) from an unknown user (refused)', async () => {
      const env = new Env();
      await env.svc.patch(env.id, NS, { code: 'x' });
      env.coll.calls.length = 0;
      expect(await env.svc.patchIfAbsent(env.id, NS, { code: 'y' })).toBe(false);
      expect(env.coll.calls.map((c) => c.op)).toEqual(['updateOne', 'findOne']);
      expect(await codeOf(env.svc.patchIfAbsent(newUserId(), NS, { code: 'y' }))).toBe('user_not_found');
    });

    it('[P7] after a raw write the managed entity is dropped from the identity map and updatedAt is set', async () => {
      const env = new Env();
      const managed = { id: env.id };
      env.repo.managed.set(env.id, managed);
      await env.svc.patchIfAbsent(env.id, NS, { a: '1' });
      expect(env.repo.dropped).toEqual([managed]);
      expect(Object.prototype.toString.call(env.doc().updatedAt)).toBe('[object Date]');
    });
  });

  describe('patch and deleteKey', () => {
    it('overwrites a key, keeps the other keys, namespaces and user fields', async () => {
      const env = new Env();
      env.doc().attributes = { keep: { k: 'v' } };
      await env.svc.patch(env.id, NS, { a: '1', b: '2' });
      await env.svc.patch(env.id, NS, { a: 'x' });
      expect(await env.svc.getNamespace(env.id, NS)).toEqual({ a: 'x', b: '2' });
      expect((env.doc().attributes as any).keep).toEqual({ k: 'v' });
      expect(env.doc().email).toContain('@example.test');
    });

    it('patch with empty keys writes and emits nothing', async () => {
      const env = new Env();
      await env.svc.patch(env.id, NS, {});
      expect(env.coll.calls).toHaveLength(0);
    });

    it('deleteKey removes one key, repeated delete is a no-op, other keys stay', async () => {
      const env = new Env();
      await env.svc.patch(env.id, NS, { k: 'v', other: 'o' });
      await env.svc.deleteKey(env.id, NS, 'k');
      await env.svc.deleteKey(env.id, NS, 'k');
      expect(await env.svc.get(env.id, NS, 'k')).toBeUndefined();
      expect(await env.svc.get(env.id, NS, 'other')).toBe('o');
    });

    it('deleteKey on a known user with null attributes is a no-op, not an error', async () => {
      const env = new Env();
      env.doc().attributes = null;
      await expect(env.svc.deleteKey(env.id, NS, 'k')).resolves.toBeUndefined();
    });
  });

  describe('[P8] events', () => {
    it('[P8] created for a new key, updated for an overwrite (also with the same value), deleted when it existed', async () => {
      const env = new Env();
      await env.svc.patch(env.id, NS, { k: '1' });
      await env.svc.patch(env.id, NS, { k: '1' });
      await env.svc.deleteKey(env.id, NS, 'k');
      expect(env.events.envelopes.map((e) => e.eventType)).toEqual([
        'user.attribute.created',
        'user.attribute.updated',
        'user.attribute.deleted',
      ]);
    });

    it('[P8] one event per key, in key order, created per key for patchIfAbsent, mixed types for patch', async () => {
      const env = new Env();
      await env.svc.patchIfAbsent(env.id, NS, { a: '1', b: '2' });
      await env.svc.patch(env.id, NS, { b: '3', c: '4' });
      expect(env.events.envelopes.map((e) => `${e.eventType}:${e.payload.key}`)).toEqual([
        'user.attribute.created:a',
        'user.attribute.created:b',
        'user.attribute.updated:b',
        'user.attribute.created:c',
      ]);
    });

    it('[P8] payload is exactly { userId, namespace, key }, aggregate id is the user id, no value rides', async () => {
      const env = new Env();
      expect(await violationsPayload(env)).toEqual([]);
      for (const e of env.events.envelopes) {
        expect(e.aggregateId).toBe(env.id);
        expect(e.payload).toEqual({ userId: env.id, namespace: NS, key: e.payload.key });
        expect(Number.isNaN(Date.parse(e.occurredAt))).toBe(false);
      }
    });

    it('[P8] none for a no-op delete, a false patchIfAbsent, an unknown user, empty keys or a refused value', async () => {
      const env = new Env();
      expect(await violationsNoopDelete(env)).toEqual([]);
      expect(await violationsEmitOnFalse(new Env())).toEqual([]);
      await rejection(env.svc.patch(newUserId(), NS, { k: 'v' }));
      await env.svc.patch(env.id, NS, {});
      await env.svc.patchIfAbsent(env.id, NS, {});
      await rejection(env.svc.patch(env.id, NS, { k: NaN } as never));
      expect(env.events.envelopes).toHaveLength(0);
    });

    it('[P8] two concurrent patches of one NEW key publish exactly one created and one updated', async () => {
      const env = new Env();
      expect(await violationsConcurrentPatchEvents(env)).toEqual([]);
    });

    it('[P8] patch is ONE findOneAndUpdate (no read before it) and its event type comes from the returned previous state', async () => {
      const env = new Env();
      await env.svc.patch(env.id, NS, { k: '1' });
      expect(env.coll.calls.map((c) => c.op)).toEqual(['findOneAndUpdate']);
    });

    it('[P8] every event is published after the write', async () => {
      const env = new Env();
      expect(await violationsEmitAfterWrite(env)).toEqual([]);
      expect(env.events.envelopes.length).toBe(2);
    });

    it('[P8] if publish fails the error propagates and the write is not rolled back', async () => {
      const env = new Env();
      env.events.failWith = new Error('bus down');
      await expect(env.svc.patch(env.id, NS, { k: 'v' })).rejects.toThrow('bus down');
      await expect(env.svc.patchIfAbsent(env.id, NS, { j: 'w' })).rejects.toThrow('bus down');
      env.events.failWith = undefined;
      expect(await env.svc.getNamespace(env.id, NS)).toEqual({ k: 'v', j: 'w' });
    });

    it('[P8] the event type ids are the committed catalog ids', () => {
      expect([USER_EVENTS.ATTRIBUTE_CREATED, USER_EVENTS.ATTRIBUTE_UPDATED, USER_EVENTS.ATTRIBUTE_DELETED]).toEqual([
        'user.attribute.created',
        'user.attribute.updated',
        'user.attribute.deleted',
      ]);
    });
  });

  describe('[P9] reads return copies', () => {
    it('[P9] changing a returned bag or array does not change the stored one, even if the store hands out its own object', async () => {
      const env = new Env({ shareReferences: true });
      expect(await violationsCopies(env)).toEqual([]);
    });
  });

  describe('[P11] a non-object attributes bag', () => {
    it('[P11] patch and patchIfAbsent refuse it as invalid_input "attributes.ns is not an object", write and emit nothing; other store errors pass through', async () => {
      const env = new Env();
      expect(await violationsNonObjectStore(env)).toEqual([]);
    });

    it('[P11] reads of such a document still give {} / undefined', async () => {
      const env = new Env();
      for (const [, attributes] of NON_OBJECT_STORES) {
        env.doc().attributes = attributes;
        expect(await env.svc.getNamespace(env.id, NS)).toEqual({});
        expect(await env.svc.get(env.id, NS, 'k')).toBeUndefined();
      }
    });

    it('[P11] a non-object bag in ANOTHER namespace does not block a write to this one', async () => {
      const env = new Env();
      env.doc().attributes = { other: 'x' };
      await env.svc.patch(env.id, NS, { k: 'v' });
      expect(await env.svc.get(env.id, NS, 'k')).toBe('v');
    });
  });

  describe('[P10] construction', () => {
    const repo = usersRepositoryOver(new UsersCollectionStub()).repository;

    it('[P10] direct construction with undefined throws UserAttributesConfigError with code missing_dependency', () => {
      const events = recordingEvents();
      for (const args of [[undefined, events], [repo, undefined], [undefined, undefined]]) {
        let caught: unknown;
        try {
          new UserAttributesService(...(args as [never, never]));
        } catch (e) {
          caught = e;
        }
        expect(caught).toBeInstanceOf(UserAttributesConfigError);
        expect((caught as UserAttributesConfigError).code).toBe('missing_dependency');
      }
    });

    it('[P10] a Nest module without the dependencies fails with the same error, not UnknownDependenciesException', async () => {
      const err = await rejection(Test.createTestingModule({ providers: [UserAttributesService] }).compile());
      expect(err).toBeInstanceOf(UserAttributesConfigError);
      expect((err as UserAttributesConfigError).code).toBe('missing_dependency');
    });

    it('[P10] a Nest module with both dependencies resolves the service under TM_USER_ATTRIBUTES_IMPL', async () => {
      const moduleRef = await Test.createTestingModule({
        providers: [
          { provide: getRepositoryToken(User), useValue: repo },
          { provide: TM_USER_EVENTS_IMPL, useValue: recordingEvents() },
          { provide: TM_USER_ATTRIBUTES_IMPL, useClass: UserAttributesService },
        ],
      }).compile();
      expect(moduleRef.get(TM_USER_ATTRIBUTES_IMPL)).toBeInstanceOf(UserAttributesService);
    });
  });

  describe('negative cases', () => {
    it('lists exactly the mutants the matrix names', () => {
      expect(MUTANTS.map((m) => m.name)).toEqual([
        'check-then-write patchIfAbsent that is not atomic',
        'validation that runs after the write',
        'value check that is missing',
        'key and namespace charset check that is missing',
        'write to an unknown user that upserts',
        'null-as-absent value test in place of a presence test',
        'publish that happens before the write',
        'publish that happens when patchIfAbsent returns false',
        'publish that happens for a delete of a missing key',
        'payload with an extra field',
        'read that returns the internal object',
        'created or updated taken from a read made before the write',
        'write to a non-object namespace that is not guarded',
        'catch-all that turns every store error into invalid_input',
      ]);
      expect(MUTANTS).toHaveLength(14);
    });

    it.each(MUTANTS.map((m) => [m.name, m] as const))('fails a %s', async (_name, mutant) => {
      const env = new Env(mutant.faults, mutant.service);
      const violations = await mutant.check(env);
      // caught by its own rule: it is found, and every violation carries that rule's tag (never only an unrelated rule)
      expect(violations.length).toBeGreaterThan(0);
      expect(violations.every((v) => v.startsWith(`[${mutant.rule}] `))).toBe(true);
    });

    it('the unmutated provider passes every check the mutants are judged by', async () => {
      for (const mutant of MUTANTS) {
        const env = new Env(mutant.faults?.shareReferences ? { shareReferences: true } : {});
        expect(await mutant.check(env)).toEqual([]);
      }
    });
  });
});

