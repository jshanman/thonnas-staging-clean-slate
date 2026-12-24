import { execFileSync } from 'child_process';
import { createServer } from 'net';
import { Collection, Document, MongoClient, ObjectId } from 'mongodb';
import { runUserAttributesConformance } from '@thonnas/contracts/testing';
import type { ConformanceTestApi, UserAttributesConformanceSubject } from '@thonnas/contracts/testing';
import { UserAttributesService } from './user-attributes.service';
import type { UserAttributesCollection } from './user-attributes.service';
import { CONFORMANCE_USER_NAMES, recordingEvents, usersRepositoryOver, withNamedUsers } from './user-attributes.test-support';

/**
 * Real-MongoDB proof of the provider (T-4.12). Off by default: it runs only with TM_USER_MONGO=1, otherwise the whole
 * block is `describe.skip` and reports as pending, so a run without Mongo can never look like a pass.
 *
 * It starts a throwaway container `tm-user-mongo-test-<pid>` from the image `mongo:7.0` on a free loopback port and
 * removes it in `afterAll`. The image must already be present locally (docker would otherwise pull it on first run).
 * The process id keeps parallel runs apart; the shared prefix lets a leftover check find any stray container
 * (`docker ps -a --filter name=tm-user-mongo-test`). It never uses the dev stack. Needs docker on the PATH.
 *
 * What it proves that the in-process stub cannot: concurrent `patchIfAbsent` calls cannot both win; the guarded
 * update copes with `attributes` missing or null, an absent namespace and a stored null; two concurrent `patch` calls
 * of one new key publish exactly one `created` and one `updated`; a non-object `attributes` or `attributes.<ns>` is
 * refused as `invalid_input` (the filter guard matches nothing, so nothing is written); and the shared suite passes over the
 * real collection. What it does not prove: behaviour on DocumentDB or a replica set.
 */
const ENABLED = process.env.TM_USER_MONGO === '1';
const CONTAINER = `tm-user-mongo-test-${process.pid}`;
const IMAGE = 'mongo:7.0';
const NS = 'ns';
const api: ConformanceTestApi = { describe, it, expect };

const docker = (...args: string[]): string => execFileSync('docker', args, { encoding: 'utf8' }).trim();

// @intent Ask the OS for a free loopback port
function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as { port: number };
      server.close(() => resolve(port));
    });
  });
}

(ENABLED ? describe : describe.skip)('UserAttributesService on a real MongoDB', () => {
  let client: MongoClient;
  let counter = 0;

  beforeAll(async () => {
    try {
      docker('rm', '-f', CONTAINER);
    } catch {
      // no earlier container
    }
    const port = await freePort();
    docker('run', '-d', '--name', CONTAINER, '-p', `127.0.0.1:${port}:27017`, IMAGE);
    const uri = `mongodb://127.0.0.1:${port}/?directConnection=true`;
    const deadline = Date.now() + 90_000;
    for (;;) {
      try {
        client = await new MongoClient(uri, { serverSelectionTimeoutMS: 1500 }).connect();
        await client.db('admin').command({ ping: 1 });
        break;
      } catch (error) {
        if (Date.now() > deadline) throw error;
        await new Promise((r) => setTimeout(r, 500));
      }
    }
  }, 120_000);

  afterAll(async () => {
    await client?.close().catch(() => undefined);
    try {
      docker('rm', '-f', CONTAINER);
    } catch {
      // already gone
    }
  }, 60_000);

  // @intent A fresh empty users collection and a provider over it, so cases cannot affect each other
  function build() {
    counter += 1;
    const collection: Collection<Document> = client.db('tm_user_test').collection(`users_${counter}`);
    const events = recordingEvents();
    const service = new UserAttributesService(
      usersRepositoryOver(collection as unknown as UserAttributesCollection).repository as never,
      events as never,
    );
    const seed = async (extra: Document = {}): Promise<string> => {
      const _id = new ObjectId();
      await collection.insertOne({ _id, email: `${_id.toHexString()}@example.test`, ...extra });
      return _id.toHexString();
    };
    return { collection, events, service, seed };
  }

  it('two concurrent patchIfAbsent calls on one key give exactly one true and one stored value (repeated)', async () => {
    const { service, seed, collection } = build();
    for (let round = 0; round < 25; round += 1) {
      const id = await seed();
      const results = await Promise.all([
        service.patchIfAbsent(id, NS, { code: 'A' }),
        service.patchIfAbsent(id, NS, { code: 'B' }),
        service.patchIfAbsent(id, NS, { code: 'C' }),
      ]);
      expect(results.filter(Boolean)).toHaveLength(1);
      const stored = await collection.findOne({ _id: new ObjectId(id) });
      expect(['A', 'B', 'C'][results.indexOf(true)]).toBe(stored?.attributes[NS].code);
    }
  });

  it('concurrent patchIfAbsent calls on different keys both win and both values are kept', async () => {
    const { service, seed } = build();
    const id = await seed();
    const results = await Promise.all([service.patchIfAbsent(id, NS, { a: '1' }), service.patchIfAbsent(id, NS, { b: '2' })]);
    expect(results).toEqual([true, true]);
    expect(await service.getNamespace(id, NS)).toEqual({ a: '1', b: '2' });
  });

  it('works when attributes is missing', async () => {
    const { service, seed } = build();
    const id = await seed();
    expect(await service.patchIfAbsent(id, NS, { code: 'x' })).toBe(true);
    expect(await service.get(id, NS, 'code')).toBe('x');
  });

  it('works when attributes is null', async () => {
    const { service, seed } = build();
    const id = await seed({ attributes: null });
    expect(await service.patchIfAbsent(id, NS, { code: 'x' })).toBe(true);
    expect(await service.getNamespace(id, NS)).toEqual({ code: 'x' });
    const other = await seed({ attributes: null });
    await service.patch(other, NS, { k: 'v' });
    expect(await service.get(other, NS, 'k')).toBe('v');
  });

  it('works when the namespace is absent and keeps the other namespaces', async () => {
    const { service, seed } = build();
    const id = await seed({ attributes: { sample: { plan: 'pro' } } });
    expect(await service.patchIfAbsent(id, NS, { code: 'x' })).toBe(true);
    expect(await service.getNamespace(id, 'sample')).toEqual({ plan: 'pro' });
  });

  it('counts a stored null as present and leaves it untouched', async () => {
    const { service, seed, events } = build();
    const id = await seed({ attributes: { [NS]: { code: null } } });
    expect(await service.patchIfAbsent(id, NS, { code: 'x', other: 'y' })).toBe(false);
    expect(await service.getNamespace(id, NS)).toEqual({ code: null });
    expect(events.envelopes).toHaveLength(0);
  });

  it('stores a dollar string as a literal, refuses an unknown user and never creates one', async () => {
    const { service, seed, collection } = build();
    const id = await seed();
    await service.patch(id, NS, { ref: '$attributes' });
    expect(await service.get(id, NS, 'ref')).toBe('$attributes');
    const stranger = new ObjectId().toHexString();
    await expect(service.patchIfAbsent(stranger, NS, { k: 'v' })).rejects.toMatchObject({ code: 'user_not_found' });
    await expect(service.patch(stranger, NS, { k: 'v' })).rejects.toMatchObject({ code: 'user_not_found' });
    expect(await collection.countDocuments()).toBe(1);
  });

  it('deleteKey removes only that key, also when attributes is null', async () => {
    const { service, seed, events } = build();
    const id = await seed({ attributes: { [NS]: { a: '1', b: '2' } } });
    await service.deleteKey(id, NS, 'a');
    expect(await service.getNamespace(id, NS)).toEqual({ b: '2' });
    const nulled = await seed({ attributes: null });
    await expect(service.deleteKey(nulled, NS, 'a')).resolves.toBeUndefined();
    expect(events.envelopes.map((e) => e.eventType)).toEqual(['user.attribute.deleted']);
  });

  it('two concurrent patch calls of one NEW key emit exactly one created and one updated (repeated)', async () => {
    const { service, seed, events } = build();
    for (let round = 0; round < 25; round += 1) {
      const id = await seed();
      events.envelopes.length = 0;
      await Promise.all([service.patch(id, NS, { k: '1' }), service.patch(id, NS, { k: '2' })]);
      expect(events.envelopes.map((e) => e.eventType).sort()).toEqual(['user.attribute.created', 'user.attribute.updated']);
    }
  });

  it.each([
    ['attributes.ns is a string', { [NS]: 'x' }],
    ['attributes.ns is an array', { [NS]: ['a'] }],
    ['attributes.ns is a number', { [NS]: 7 }],
    ['attributes is a string', 'x'],
    ['attributes is an array', ['a']],
  ])('refuses a non-object value (%s) as invalid_input, writes nothing and emits nothing', async (_label, attributes) => {
    const { service, seed, events, collection } = build();
    const id = await seed({ attributes });
    for (const call of [() => service.patch(id, NS, { k: 'v' }), () => service.patchIfAbsent(id, NS, { k: 'v' })]) {
      await expect(call()).rejects.toMatchObject({ code: 'invalid_input', message: `attributes.${NS} is not an object` });
    }
    const stored = await collection.findOne({ _id: new ObjectId(id) });
    expect(stored?.attributes).toEqual(attributes);
    expect(stored?.updatedAt).toBeUndefined();
    expect(events.envelopes).toHaveLength(0);
    expect(await service.getNamespace(id, NS)).toEqual({});
  });

  describe('[tm-user provider, mongo]', () => {
    // The suite's users are seeded in the real collection; `nobody` stays unknown.
    runUserAttributesConformance(api, async (): Promise<UserAttributesConformanceSubject> => {
      const { events, service, seed } = build();
      const ids: Record<string, string> = {};
      for (const name of CONFORMANCE_USER_NAMES) ids[name] = await seed();
      return { port: withNamedUsers(service, ids), published: events.published };
    });
  });
});

