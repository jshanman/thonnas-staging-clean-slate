import { execFileSync } from 'child_process';
import { createServer } from 'net';
import { Collection, Document, MongoClient, ObjectId } from 'mongodb';
import { runUserLifecycleConformance } from '@thonnas/contracts/testing';
import type { ConformanceTestApi } from '@thonnas/contracts/testing';
import { USER_EVENTS } from './events/user.events';
import { UserAttributesService } from './user-attributes.service';
import type { UserAttributesCollection } from './user-attributes.service';
import { recordingEvents, usersRepositoryOver } from './user-attributes.test-support';
import { tombstoneEmail } from './user-soft-delete';
import { fullUser } from './user-soft-delete.test-support';
import { SyntheticKeyService } from './user-soft-delete.test-support';

/**
 * Real-MongoDB proof of the soft delete (T-5.11). Off by default: it runs only with TM_USER_MONGO=1, otherwise the whole
 * block is `describe.skip` and reports as pending, so a run without Mongo can never look like a pass.
 *
 * It starts a throwaway container `tm-user-mongo-test-<pid>` from the image `mongo:7.0` on a free loopback port and
 * removes it in `afterAll` (same recipe as `user-attributes.mongo.spec.ts`; the image must be present locally; the dev
 * stack is never used).
 *
 * What it proves that the in-process stub cannot: MongoDB evaluates the delete pipeline on real documents (attributes
 * missing, null, not an object; a missing namespace; a stored personal key; a legacy field; an unknown extra field);
 * concurrent deletes give one event and one `deletedAt`; concurrent writes of the personal key racing the delete never
 * leave the key behind; and the shared `runUserLifecycleConformance` suite passes over the real collection.
 * What it does not prove: behaviour on DocumentDB or a replica set.
 */
const ENABLED = process.env.TM_USER_MONGO === '1';
const CONTAINER = `tm-user-mongo-test-${process.pid}`;
const IMAGE = 'mongo:7.0';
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

(ENABLED ? describe : describe.skip)('soft delete of a user on a real MongoDB', () => {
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

  // @intent Fresh empty users and reset-token collections with the real service over them
  function build() {
    counter += 1;
    const db = client.db('tm_user_test');
    const users: Collection<Document> = db.collection(`users_${counter}`);
    const tokens: Collection<Document> = db.collection(`password_reset_tokens_${counter}`);
    const events = recordingEvents();
    const metrics = { recordCounter: jest.fn(), addEvent: jest.fn() };
    const base = usersRepositoryOver(users as unknown as UserAttributesCollection, tokens as never);
    const service = new SyntheticKeyService(base.repository as never, events as never, metrics as never);
    let tick = 0;
    const start = Date.parse('2026-11-25T10:00:00.000Z');
    (service as unknown as { now: () => Date }).now = () => new Date(start + tick++);
    const attributes = new UserAttributesService(base.repository as never, events as never);
    const seed = async (extra: Document = {}): Promise<string> => {
      const _id = new ObjectId();
      await users.insertOne({ ...fullUser(), _id, email: `${_id.toHexString()}@example.test`, ...extra });
      return _id.toHexString();
    };
    return { users, tokens, events, service, attributes, seed };
  }

  it('deletes a full document: tombstone, no personal value, allowlisted fields, version bumped', async () => {
    const { users, service, seed } = build();
    const id = await seed();
    await service.adminDeleteUser(id);
    const doc = (await users.findOne({ _id: new ObjectId(id) })) as Document;
    expect(doc.email).toBe(tombstoneEmail(id));
    expect(Object.keys(doc).sort()).toEqual(
      ['_id', 'attributes', 'createdAt', 'deletedAt', 'email', 'isEmailVerified', 'passwordHash', 'roles', 'salt', 'updatedAt', 'version'].sort(),
    );
    expect(doc.version).toBe(4);
    expect(doc.roles).toEqual({});
    expect(doc.isEmailVerified).toBe(false);
    expect(doc.deletedAt).toBeInstanceOf(Date);
    expect(doc.attributes.profile.nickname).toBeUndefined();
    expect(doc.attributes.profile.theme).toBe('dark');
    expect(doc.attributes.sample.grants).toEqual(['tm.pro']);
    expect(doc.attributes['marketplace-identity']).toEqual({ budget: { monthly: 100 } });
    expect(doc.attributes.attribution).toEqual({ code: 'LAUNCH' });
    expect(JSON.stringify(doc)).not.toContain('Pat');
  });

  it.each([
    ['attributes missing', (d: Document) => delete d.attributes, (doc: Document) => expect('attributes' in doc).toBe(false)],
    ['attributes null', (d: Document) => { d.attributes = null; }, (doc: Document) => expect(doc.attributes).toBeNull()],
    ['attributes not an object', (d: Document) => { d.attributes = 'x'; }, (doc: Document) => expect(doc.attributes).toBe('x')],
    ['no sample namespace', (d: Document) => { d.attributes = { attribution: { code: 'A' } }; }, (doc: Document) => expect(doc.attributes).toEqual({ attribution: { code: 'A' } })],
    ['a namespace that is not an object', (d: Document) => { d.attributes = { scalar: 5, profile: { nickname: 'Pat', keep: 1 } }; }, (doc: Document) => expect(doc.attributes).toEqual({ scalar: 5, profile: { keep: 1 } })],
    ['no version field', (d: Document) => delete d.version, (doc: Document) => expect(doc.version).toBe(1)],
    ['no createdAt', (d: Document) => delete d.createdAt, (doc: Document) => expect('createdAt' in doc).toBe(false)],
  ])('copes with %s', async (_label, shape, expectDoc) => {
    const { users, service, seed } = build();
    const id = await seed();
    const shaped = (await users.findOne({ _id: new ObjectId(id) })) as Document;
    shape(shaped);
    await users.replaceOne({ _id: shaped._id }, shaped);
    await service.adminDeleteUser(id);
    const doc = (await users.findOne({ _id: new ObjectId(id) })) as Document;
    expect(doc.email).toBe(tombstoneEmail(id));
    expect(doc.deletedAt).toBeInstanceOf(Date);
    expect(doc.futureField).toBeUndefined();
    expect(doc.namespacedAttributes).toBeUndefined();
    expectDoc(doc);
  });

  it('removes the reset tokens of the user and only that user, and a repeat delete re-runs the cleanup', async () => {
    const { tokens, service, seed } = build();
    const id = await seed();
    const other = await seed();
    await tokens.insertMany([{ userId: id, token: 'a' }, { userId: id, token: 'b' }, { userId: other, token: 'c' }]);
    await service.adminDeleteUser(id);
    expect(await tokens.countDocuments({ userId: id })).toBe(0);
    expect(await tokens.countDocuments({ userId: other })).toBe(1);
    await tokens.insertOne({ userId: id, token: 'late' });
    await service.adminDeleteUser(id);
    expect(await tokens.countDocuments({ userId: id })).toBe(0);
  });

  it('two concurrent deletes give one event and one deletedAt', async () => {
    const { users, events, service, seed } = build();
    for (let round = 0; round < 15; round += 1) {
      events.envelopes.length = 0;
      const id = await seed();
      await Promise.all([service.adminDeleteUser(id), service.adminDeleteUser(id), service.adminDeleteUser(id)]);
      const doc = (await users.findOne({ _id: new ObjectId(id) })) as Document;
      const deleted = events.envelopes.filter((e) => e.eventType === USER_EVENTS.DELETED);
      expect(deleted).toHaveLength(1);
      expect((deleted[0].payload as unknown as { deletedAt: string }).deletedAt).toBe(doc.deletedAt.toISOString());
      expect(doc.version).toBe(4);
    }
  });

  it('a repeat delete keeps the record and the first deletedAt; an unknown id is a 404', async () => {
    const { users, events, service, seed } = build();
    const id = await seed();
    await service.adminDeleteUser(id);
    const first = (await users.findOne({ _id: new ObjectId(id) })) as Document;
    await service.adminDeleteUser(id);
    expect(await users.findOne({ _id: new ObjectId(id) })).toEqual(first);
    expect(events.envelopes).toHaveLength(1);
    await expect(service.adminDeleteUser(new ObjectId().toHexString())).rejects.toMatchObject({ status: 404 });
  });

  it('writes of the personal key racing the delete never leave the key, and a resolved write is gone after the delete', async () => {
    const { users, attributes, service, seed } = build();
    for (let round = 0; round < 20; round += 1) {
      const id = await seed({ attributes: { profile: { theme: 'dark' } } });
      const writes = Array.from({ length: 8 }, (_v, n) =>
        attributes.patch(id, 'profile', { nickname: `Pat${n}` }).then(
          () => 'written',
          (e: { code?: string }) => e.code ?? 'other',
        ),
      );
      const [outcomes] = await Promise.all([Promise.all(writes), service.adminDeleteUser(id)]);
      for (const outcome of outcomes) expect(['written', 'user_not_found']).toContain(outcome);
      const doc = (await users.findOne({ _id: new ObjectId(id) })) as Document;
      expect(doc.attributes?.profile?.nickname).toBeUndefined();
      // after the delete the provider refuses
      await expect(attributes.patch(id, 'profile', { nickname: 'Late' })).rejects.toMatchObject({ code: 'user_not_found' });
      expect(await attributes.getNamespace(id, 'profile')).toEqual({});
    }
  });

  it('the lookups filter `deletedAt: null` against real documents (missing and null both count as live)', async () => {
    const { users, service, seed } = build();
    const live = await seed();
    const nullField = await seed({ deletedAt: null });
    const gone = await seed();
    await service.adminDeleteUser(gone);
    const ids = (await users.find({ deletedAt: null }).toArray()).map((d) => d._id.toHexString());
    expect(ids.sort()).toEqual([live, nullField].sort());
  });

  describe('[tm-user, mongo]', () => {
    runUserLifecycleConformance(api, () => {
      const { users, events, service } = build();
      return {
        async createUser(personal: { email: string; name: string }): Promise<string> {
          const _id = new ObjectId();
          await users.insertOne({ ...fullUser(), _id, email: personal.email, firstName: personal.name });
          return _id.toHexString();
        },
        async softDelete(userId: string): Promise<void> {
          await service.adminDeleteUser(userId);
        },
        async readRecord(userId: string) {
          const doc = await users.findOne({ _id: new ObjectId(userId) });
          if (!doc) return undefined;
          const { _id, deletedAt, ...fields } = doc;
          return { id: _id.toHexString(), deletedAt: deletedAt ? (deletedAt as Date).toISOString() : undefined, fields };
        },
        publishedEvents: () =>
          events.envelopes.map((e) => ({ eventType: e.eventType, aggregateId: e.aggregateId, payload: e.payload as unknown, occurredAt: e.occurredAt })),
      };
    });
  });
});

