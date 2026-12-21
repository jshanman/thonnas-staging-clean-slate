import * as fs from 'fs-extra';
import * as path from 'path';
import { Logger } from '../logger';
import { runStatusHook, runStatusHookPorts } from './hooks';
import { normalizeRoot } from './identity';
import { InstanceRegistryStore } from './registry';
import { InstanceRecord, LocalInstanceComponent } from './types';

export interface ReleaseOptions {
  /** Thonnas home override (tests); defaults to getThonnasHome(). */
  home?: string;
}

const LOCK_WAIT_MS = 30_000;

/**
 * Remove reservations a failed start just made. Only the listed keys are touched, and only while the stored port is
 * still the one this run reserved, so a reservation written by another process in the meantime is kept.
 *
 * @usecase LocalInstanceIsolation
 */
// @intent Do not leave a port reserved that the start never proved it could bind
export async function dropReservations(
  projectRoot: string,
  options: ReleaseOptions & { ports: Record<string, number> },
): Promise<string[]> {
  const entries = Object.entries(options.ports);
  if (entries.length === 0) return [];
  const root = normalizeRoot(projectRoot);
  const store = new InstanceRegistryStore(options.home);
  return store.withLock(async () => {
    const registry = await store.load();
    const record = registry.instances[root];
    if (!record) return [];
    const dropped: string[] = [];
    for (const [key, port] of entries) {
      if (record.ports[key] !== port) continue;
      delete record.ports[key];
      delete record.bind[key];
      if (record.defaults) delete record.defaults[key];
      dropped.push(key);
    }
    if (dropped.length > 0) await store.save(registry);
    return dropped;
  }, { waitMs: LOCK_WAIT_MS });
}

/**
 * Remove this checkout's whole record (name and ports). Returns the removed record, or null when the checkout was
 * never registered, which is not an error.
 *
 * @usecase LocalInstanceIsolation
 */
// @intent Free everything the registry holds for one checkout
export async function releaseInstance(projectRoot: string, options: ReleaseOptions = {}): Promise<InstanceRecord | null> {
  const root = normalizeRoot(projectRoot);
  const store = new InstanceRegistryStore(options.home);
  return store.withLock(async () => {
    const registry = await store.load();
    const record = registry.instances[root];
    if (!record) return null;
    delete registry.instances[root];
    await store.save(registry);
    return record;
  }, { waitMs: LOCK_WAIT_MS });
}

/**
 * Reclaim reservations of checkouts whose folder no longer exists, unless a stack of theirs still runs. A folder only counts
 * as deleted when its parent folder still exists: a checkout on a drive or network share that is not mounted right now is
 * not deleted, so its reservation is kept. Whether a stack
 * runs is asked of every opted-in component's status hook BEFORE the registry lock is taken (`mine` means it runs and the
 * record is kept); with no hook to ask, nothing can prove the stack is gone, so the record is kept. Inside the lock the
 * folder check is repeated and only still-matching records are removed. Returns the reclaimed instance names.
 *
 * @usecase LocalInstanceIsolation
 */
// @intent Stop dead worktrees from filling the port space, without ever touching a stack that still runs
export async function reclaimDeadReservations(options: ReleaseOptions & {
  components: Pick<LocalInstanceComponent, 'statusHook'>[];
  /** The calling checkout is never a candidate. */
  currentRoot?: string;
  exists?: (path: string) => Promise<boolean>;
}): Promise<string[]> {
  const hooks = options.components.map((c) => c.statusHook).filter((h): h is string => !!h);
  if (hooks.length === 0) return [];
  const exists = options.exists ?? ((p: string) => fs.pathExists(p));
  const current = options.currentRoot ? normalizeRoot(options.currentRoot) : null;
  const store = new InstanceRegistryStore(options.home);

  const candidates: { root: string; instance: string }[] = [];
  for (const [root, record] of Object.entries((await store.load()).instances)) {
    if (root === current || (await exists(root))) continue;
    // Missing together with its parent: the drive or share may just be offline, so the folder is not known to be gone
    if (!(await exists(path.dirname(root)))) continue;
    candidates.push({ root, instance: record.instance });
  }
  if (candidates.length === 0) return [];

  const reclaimable: { root: string; instance: string }[] = [];
  for (const candidate of candidates) {
    let running = false;
    for (const hook of hooks) {
      if ((await runStatusHook(hook, { instance: candidate.instance, root: candidate.root })) === 'mine') {
        running = true;
        break;
      }
    }
    if (!running) reclaimable.push(candidate);
  }
  if (reclaimable.length === 0) return [];

  return store.withLock(async () => {
    const registry = await store.load();
    const reclaimed: string[] = [];
    for (const { root, instance } of reclaimable) {
      const record = registry.instances[root];
      // Re-check under the lock: the record may have been replaced, or the folder may have come back
      if (!record || record.instance !== instance || (await exists(root))) continue;
      delete registry.instances[root];
      reclaimed.push(instance);
    }
    if (reclaimed.length > 0) await store.save(registry);
    return reclaimed;
  }, { waitMs: LOCK_WAIT_MS });
}

/**
 * After a failed start, drop the new reservations the stack does not hold. An earlier component may already have
 * started on a new port, so the status hooks are asked which ports the running stack holds and those are kept; when no
 * hook can say, all new ports are dropped. Never throws: cleanup must not hide the error that made the start fail.
 *
 * @usecase LocalInstanceIsolation
 */
// @intent Forget ports a failed start reserved, without freeing ports a started component is using
export async function dropNewReservationsAfterFailure(
  projectRoot: string,
  options: ReleaseOptions & {
    newPorts: Record<string, number>;
    instance: string;
    components: Pick<LocalInstanceComponent, 'statusHook'>[];
  },
): Promise<string[]> {
  try {
    if (Object.keys(options.newPorts).length === 0) return [];
    const root = normalizeRoot(projectRoot);
    let held: Set<number> | null = null;
    for (const comp of options.components) {
      if (!comp.statusHook) continue;
      const ports = await runStatusHookPorts(comp.statusHook, { instance: options.instance, root });
      if (ports) held = new Set([...(held ?? []), ...ports]);
    }
    const toDrop: Record<string, number> = {};
    for (const [key, port] of Object.entries(options.newPorts)) {
      if (!held || !held.has(port)) toDrop[key] = port;
    }
    const dropped = await dropReservations(projectRoot, { ports: toDrop, home: options.home });
    if (dropped.length > 0) Logger.debug(`Dropped reservations the failed start made: ${dropped.join(', ')}`);
    return dropped;
  } catch (error) {
    Logger.debug(`Could not drop reservations after a failed start: ${(error as Error).message}`);
    return [];
  }
}

