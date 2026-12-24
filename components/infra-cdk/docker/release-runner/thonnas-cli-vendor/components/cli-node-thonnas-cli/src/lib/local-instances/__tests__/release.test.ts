import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { runStatusHook, runStatusHookPorts } from '../hooks';
import { normalizeRoot } from '../identity';
import {
  dropNewReservationsAfterFailure,
  dropReservations,
  reclaimDeadReservations,
  releaseInstance,
} from '../release';
import { emptyRegistry, InstanceRegistryStore } from '../registry';
import { InstanceRecord } from '../types';

jest.mock('../hooks');
jest.mock('../../logger');

const mockedHook = runStatusHook as unknown as jest.Mock;
const mockedHookPorts = runStatusHookPorts as unknown as jest.Mock;

function record(instance: string, ports: Record<string, number> = {}): InstanceRecord {
  return {
    instance,
    project: 'p',
    primary: false,
    ordinal: 1,
    createdAt: '2026-01-01T00:00:00.000Z',
    lastUsedAt: '2026-01-01T00:00:00.000Z',
    ports,
    bind: Object.fromEntries(Object.keys(ports).map((k) => [k, '0.0.0.0'])),
    defaults: Object.fromEntries(Object.keys(ports).map((k) => [k, 1000])),
  };
}

describe('release', () => {
  let home: string;
  let store: InstanceRegistryStore;
  const rootA = '/work/release-a';
  const rootB = '/work/release-b';
  const keyA = normalizeRoot(rootA);
  const keyB = normalizeRoot(rootB);

  async function seed(records: Record<string, InstanceRecord>): Promise<void> {
    const registry = emptyRegistry();
    registry.instances = records;
    await store.save(registry);
  }

  beforeEach(async () => {
    home = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-release-'));
    store = new InstanceRegistryStore(home);
    mockedHook.mockReset().mockResolvedValue('free');
    mockedHookPorts.mockReset().mockResolvedValue(null);
  });

  afterEach(async () => {
    await fs.remove(home);
  });

  describe('dropReservations', () => {
    it('removes only the listed keys whose stored port still matches', async () => {
      await seed({ [keyA]: record('a', { WEB: 8080, API: 3000, DBG: 9229 }) });
      const dropped = await dropReservations(rootA, { home, ports: { WEB: 8080, API: 9999 } });
      expect(dropped).toEqual(['WEB']);
      const after = (await store.load()).instances[keyA];
      expect(after.ports).toEqual({ API: 3000, DBG: 9229 });
      expect(after.bind).toEqual({ API: '0.0.0.0', DBG: '0.0.0.0' });
      expect(after.defaults).toEqual({ API: 1000, DBG: 1000 });
    });

    it('does nothing for an unknown checkout or an empty list and never creates a record', async () => {
      await seed({});
      expect(await dropReservations(rootA, { home, ports: { WEB: 1 } })).toEqual([]);
      expect(await dropReservations(rootA, { home, ports: {} })).toEqual([]);
      expect(Object.keys((await store.load()).instances)).toHaveLength(0);
    });

    it('leaves other checkouts alone', async () => {
      await seed({ [keyA]: record('a', { WEB: 8080 }), [keyB]: record('b', { WEB: 8080 }) });
      await dropReservations(rootA, { home, ports: { WEB: 8080 } });
      expect((await store.load()).instances[keyB].ports).toEqual({ WEB: 8080 });
    });
  });

  describe('releaseInstance', () => {
    it('removes the whole record and returns it', async () => {
      await seed({ [keyA]: record('a', { WEB: 8080 }), [keyB]: record('b') });
      const released = await releaseInstance(rootA, { home });
      expect(released?.instance).toBe('a');
      const after = (await store.load()).instances;
      expect(after[keyA]).toBeUndefined();
      expect(after[keyB]).toBeDefined();
    });

    it('returns null for a checkout that was never registered and changes nothing', async () => {
      await seed({ [keyB]: record('b') });
      expect(await releaseInstance(rootA, { home })).toBeNull();
      expect(Object.keys((await store.load()).instances)).toEqual([keyB]);
    });
  });

  describe('reclaimDeadReservations', () => {
    const components = [{ statusHook: '/c/hook.sh' }];
    // Only the listed folders are missing; every other path (their parents included) exists
    const missing = (...roots: string[]) => async (p: string): Promise<boolean> => !roots.includes(p);
    const gone = missing(keyA, keyB);

    it('reclaims a record whose folder is gone and whose stack does not run, and names it', async () => {
      await seed({ [keyA]: record('dead', { WEB: 20000 }), [keyB]: record('alive') });
      const reclaimed = await reclaimDeadReservations({
        home,
        components,
        exists: missing(keyA),
      });
      expect(reclaimed).toEqual(['dead']);
      expect(Object.keys((await store.load()).instances)).toEqual([keyB]);
    });

    it('keeps a record whose folder AND parent are missing (an unmounted drive or offline share is not a deletion)', async () => {
      await seed({ [keyA]: record('offline') });
      expect(await reclaimDeadReservations({ home, components, exists: async () => false })).toEqual([]);
      expect((await store.load()).instances[keyA]).toBeDefined();
      expect(mockedHook).not.toHaveBeenCalled();
    });

    it('keeps a record whose folder still exists', async () => {
      await seed({ [keyA]: record('here') });
      expect(await reclaimDeadReservations({ home, components, exists: async () => true })).toEqual([]);
      expect((await store.load()).instances[keyA]).toBeDefined();
    });

    it('never reclaims a record whose stack still runs (AC-6.2)', async () => {
      await seed({ [keyA]: record('running') });
      mockedHook.mockResolvedValue('mine');
      expect(await reclaimDeadReservations({ home, components, exists: gone })).toEqual([]);
      expect((await store.load()).instances[keyA]).toBeDefined();
    });

    it('reclaims when another root holds the name (the dead checkout runs nothing)', async () => {
      await seed({ [keyA]: record('taken') });
      mockedHook.mockResolvedValue('occupied');
      expect(await reclaimDeadReservations({ home, components, exists: gone })).toEqual(['taken']);
    });

    it('keeps everything when there is no status hook to prove a stack is gone', async () => {
      await seed({ [keyA]: record('unknown') });
      expect(await reclaimDeadReservations({ home, components: [{}], exists: gone })).toEqual([]);
      expect(mockedHook).not.toHaveBeenCalled();
    });

    it('never touches the calling checkout', async () => {
      await seed({ [keyA]: record('me') });
      expect(await reclaimDeadReservations({ home, components, currentRoot: rootA, exists: gone })).toEqual([]);
    });

    it('asks the hooks before taking the registry lock', async () => {
      await seed({ [keyA]: record('dead') });
      const lockPath = path.join(home, 'instances.lock');
      let lockHeldDuringHook = true;
      mockedHook.mockImplementation(async () => {
        lockHeldDuringHook = await fs.pathExists(lockPath);
        return 'free';
      });
      await reclaimDeadReservations({ home, components, exists: gone });
      expect(lockHeldDuringHook).toBe(false);
    });

    it('re-checks the folder inside the lock and keeps a record whose folder came back', async () => {
      await seed({ [keyA]: record('flaky') });
      let calls = 0;
      // the folder is missing on the first look and back on the second (under the lock); its parent always exists
      const exists = async (p: string): Promise<boolean> => (p === keyA ? ++calls > 1 : true);
      expect(await reclaimDeadReservations({ home, components, exists })).toEqual([]);
      expect((await store.load()).instances[keyA]).toBeDefined();
    });

    it('keeps a record that was replaced between the check and the lock', async () => {
      await seed({ [keyA]: record('old') });
      mockedHook.mockImplementation(async () => {
        const registry = await store.load();
        registry.instances[keyA] = record('new');
        await store.save(registry);
        return 'free';
      });
      expect(await reclaimDeadReservations({ home, components, exists: gone })).toEqual([]);
      expect((await store.load()).instances[keyA].instance).toBe('new');
    });

    it('handles 10 parallel reclaims without removing a record twice or losing other records', async () => {
      await seed({ [keyA]: record('dead'), [keyB]: record('alive') });
      const results = await Promise.all(
        Array.from({ length: 10 }, () =>
          reclaimDeadReservations({ home, components, exists: missing(keyA) }),
        ),
      );
      expect(results.flat()).toEqual(['dead']);
      expect(Object.keys((await store.load()).instances)).toEqual([keyB]);
    });
  });

  describe('dropNewReservationsAfterFailure', () => {
    const components = [{ statusHook: '/c/hook.sh' }];

    it('drops all new ports when no hook can say what the stack holds', async () => {
      await seed({ [keyA]: record('a', { WEB: 8080, API: 3000 }) });
      const dropped = await dropNewReservationsAfterFailure(rootA, {
        home,
        instance: 'a',
        components,
        newPorts: { WEB: 8080 },
      });
      expect(dropped).toEqual(['WEB']);
      expect((await store.load()).instances[keyA].ports).toEqual({ API: 3000 });
    });

    it('keeps a new port the running stack already holds', async () => {
      await seed({ [keyA]: record('a', { WEB: 8080, API: 3000 }) });
      mockedHookPorts.mockResolvedValue([8080]);
      const dropped = await dropNewReservationsAfterFailure(rootA, {
        home,
        instance: 'a',
        components,
        newPorts: { WEB: 8080, API: 3000 },
      });
      expect(dropped).toEqual(['API']);
      expect((await store.load()).instances[keyA].ports).toEqual({ WEB: 8080 });
    });

    it('does nothing when no new port was reserved', async () => {
      await seed({ [keyA]: record('a', { WEB: 8080 }) });
      expect(await dropNewReservationsAfterFailure(rootA, { home, instance: 'a', components, newPorts: {} })).toEqual([]);
      expect(mockedHookPorts).not.toHaveBeenCalled();
    });

    it('never throws, even when the registry is unreadable', async () => {
      await fs.writeFile(store.filePath, '{ not json', 'utf8');
      await expect(
        dropNewReservationsAfterFailure(rootA, { home, instance: 'a', components, newPorts: { WEB: 8080 } }),
      ).resolves.toEqual([]);
    });
  });
});

