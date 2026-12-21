import { createInMemoryUserAttributesPort } from '@thonnas/contracts';
import { runUserAttributesConformance } from '@thonnas/contracts/testing';
import type { ConformanceTestApi, UserAttributesConformanceSubject } from '@thonnas/contracts/testing';
import { UserAttributesService } from './user-attributes.service';
import {
  CONFORMANCE_USER_NAMES,
  newUserId,
  recordingEvents,
  UsersCollectionStub,
  usersRepositoryOver,
  withNamedUsers,
} from './user-attributes.test-support';

/**
 * Runs the shared `runUserAttributesConformance` suite against two labelled implementations.
 *
 * What this proves: the `tm-user` provider gives the same answers as the contract double for the 14 contract cases,
 * including the two event cases (both subjects expose `published()`, so those cases are not skipped).
 * What this does NOT prove: the provider's queries over a real MongoDB. The `[tm-user provider]` subject runs over an
 * in-process collection that interprets only the operators the service sends (`$exists`, `$and`, a pipeline `$set` with
 * `$ifNull`, `$mergeObjects`, `$literal`); it cannot show real atomicity or real null handling. Those are proven in
 * `user-attributes.mongo.spec.ts` (flag TM_USER_MONGO=1) against a throwaway MongoDB.
 * The suite names its users `u1`, `u2`, `nobody`; the provider needs stored ids, so `withNamedUsers` maps `u1` and `u2`
 * to seeded users and leaves `nobody` unknown.
 */

// Compile-time check: jest's describe/it/expect satisfy the shared suite's minimal runner API.
const api: ConformanceTestApi = { describe, it, expect };

// @intent The contract double, with events recorded so `published()` is available
function inMemorySubject(): UserAttributesConformanceSubject {
  const events = recordingEvents();
  return { port: createInMemoryUserAttributesPort(events), published: events.published };
}

// @intent The tm-user provider over an in-process users collection seeded with the suite's users
function providerSubject(): UserAttributesConformanceSubject {
  const events = recordingEvents();
  const collection = new UsersCollectionStub();
  const ids: Record<string, string> = {};
  for (const name of CONFORMANCE_USER_NAMES) {
    ids[name] = newUserId();
    collection.seed(ids[name]);
  }
  const service = new UserAttributesService(usersRepositoryOver(collection).repository as never, events as never);
  return { port: withNamedUsers(service, ids), published: events.published };
}

describe('[in-memory]', () => {
  runUserAttributesConformance(api, inMemorySubject);
});

describe('[tm-user provider]', () => {
  runUserAttributesConformance(api, providerSubject);
});

describe('conformance subjects', () => {
  it.each([
    ['[in-memory]', inMemorySubject],
    ['[tm-user provider]', providerSubject],
  ])('%s exposes published() so the two event cases cannot pass vacuously', async (_label, make) => {
    const subject = make();
    expect(typeof subject.published).toBe('function');
    await subject.port.patchIfAbsent('u1', 'ns', { k: 'v' });
    expect(subject.published?.().map((e) => e.eventType)).toEqual(['user.attribute.created']);
  });

  it('the provider subject keeps "nobody" unknown and seeds the suite users', async () => {
    const { port } = providerSubject();
    expect(await port.getNamespace('nobody', 'ns')).toEqual({});
    await port.patch('u2', 'ns', { k: 'v' });
    await expect(port.patch('nobody', 'ns', { k: 'v' })).rejects.toMatchObject({ code: 'user_not_found' });
  });
});

