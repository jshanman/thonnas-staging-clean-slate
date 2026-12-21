import * as path from 'path';
import { PortRangeExhaustedError, ThonnasError } from '../errors';
import { Logger } from '../logger';
import { loadProjectConfig, getProjectConfigValue, resolveThonnasProjectName } from '../../config/utils/project-config';
import { runStatusHook, runStatusHookPorts } from './hooks';
import {
  buildInstanceName,
  normalizeRoot,
  slugProject,
  validateInstanceName,
} from './identity';
import { allocatePorts } from './allocator';
import { checkFootprint } from './footprint';
import { discoverLocalInstanceComponents, mergeManifests, readPortManifest } from './manifest';
import { parsePortRange } from './port-range';
import { reclaimDeadReservations } from './release';
import { InstanceRegistryStore } from './registry';
import {
  InstanceRecord,
  InstanceRegistry,
  LocalInstanceComponent,
  MergedPortEntry,
  ResolvedInstance,
  ResolveMode,
} from './types';

export interface ResolveOptions {
  mode: ResolveMode;
  /** Thonnas home override (tests); defaults to getThonnasHome(). */
  home?: string;
  env?: NodeJS.ProcessEnv;
  /** Project name; resolved from project config / thonnas-package.json when omitted. */
  projectName?: string;
  /** Config env used for project-config lookups. */
  configEnv?: string;
  now?: () => Date;
}

const HASH_LENGTHS = [6, 8, 10, 12];
const LOCK_WAIT_MS = 30_000;
const LAST_USED_REFRESH_MS = 60_000;

// @intent Explicit override from the caller's env first, then project config; null means "derive"
async function readOverride(
  projectRoot: string,
  env: NodeJS.ProcessEnv,
  configEnv: string,
): Promise<string | null> {
  const fromEnv = env.THONNAS_INSTANCE?.trim();
  if (fromEnv) return validateInstanceName(fromEnv);
  const config = await loadProjectConfig(projectRoot);
  const fromConfig =
    getProjectConfigValue(config, 'default', 'THONNAS_INSTANCE') ??
    getProjectConfigValue(config, configEnv, 'THONNAS_INSTANCE');
  return fromConfig?.trim() ? validateInstanceName(fromConfig) : null;
}

function toResolved(root: string, record: InstanceRecord, newPorts: Record<string, number> = {}): ResolvedInstance {
  return {
    instance: record.instance,
    primary: record.primary,
    root,
    registered: true,
    ports: { ...record.ports },
    portDefaults: { ...(record.defaults ?? {}) },
    newPorts,
  };
}

const warnedLiteralPorts = new Set<string>();
let warnedAllocationFailure = false;

/**
 * @usecase LocalInstanceIsolation
 */
// @intent Forget which allocation warnings were shown; tests only
export function resetAllocationWarnings(): void {
  warnedLiteralPorts.clear();
  warnedAllocationFailure = false;
  reclaimedThisProcess = false;
}

/** What the opted-in components' status hooks say about one instance name for this checkout. */
interface HookView {
  /** Another root holds this name (a stack started from somewhere else). */
  occupied: boolean;
  /** A stack with this name runs from this root. */
  mine: boolean;
  /** Host ports that running stack holds, or null when no hook could say. */
  heldPorts: number[] | null;
}

/**
 * Ask every opted-in component's status hook about one instance name. Runs Docker queries, so callers do it BEFORE
 * the machine lock whenever they can (a hook per name, only when a decision needs it).
 *
 * @usecase LocalInstanceIsolation
 */
// @intent One answer per instance name: is it held elsewhere, does it run here, and on which ports
async function viewHooks(components: LocalInstanceComponent[], instance: string, root: string): Promise<HookView> {
  let occupied = false;
  let mine = false;
  for (const comp of components) {
    if (!comp.statusHook) continue;
    const status = await runStatusHook(comp.statusHook, { instance, root });
    if (status === 'occupied') occupied = true;
    if (status === 'mine') mine = true;
  }
  let heldPorts: number[] | null = null;
  if (mine) {
    for (const comp of components) {
      if (!comp.statusHook) continue;
      const ports = (await runStatusHookPorts(comp.statusHook, { instance, root })) ?? null;
      if (ports) heldPorts = [...new Set([...(heldPorts ?? []), ...ports])];
    }
  }
  return { occupied, mine, heldPorts };
}

// @intent A literal host port cannot be moved, so a second checkout may clash on it; say so once and carry on
function warnLiteralPorts(record: InstanceRecord, entries: MergedPortEntry[]): void {
  if (record.primary) return;
  for (const entry of entries) {
    if (entry.remappable) continue;
    const id = `${record.instance}:${entry.component}:${entry.default}`;
    if (warnedLiteralPorts.has(id)) continue;
    warnedLiteralPorts.add(id);
    Logger.warn(
      `${entry.label ?? entry.component} publishes host port ${entry.default} without an env variable, so instance "${record.instance}" ` +
        `cannot move it. Starting may fail with a port clash; make the port configurable (e.g. "\${VAR:-${entry.default}}").`,
    );
  }
}

/** What the opted-in components declare, read once before the machine lock is taken. */
interface PortInputs {
  components: LocalInstanceComponent[];
  /** False when no component declares a port manifest; allocation is then skipped and reservations are left alone. */
  declaring: boolean;
  merged: MergedPortEntry[];
  /** True when a declared manifest was missing or invalid, so its previous keys must be kept. */
  someUnreadable: boolean;
}

/**
 * Discover the opted-in components and read their port manifests. Done outside the lock because component
 * discovery scans the whole project and every waiting checkout would otherwise queue behind it. Problems warn
 * once and return null (no allocation this run).
 *
 * @usecase LocalInstanceIsolation
 */
// @intent Read what must be allocated without holding the registry lock
async function loadPortInputs(projectRoot: string): Promise<PortInputs | null> {
  try {
    const components = await discoverLocalInstanceComponents(projectRoot);
    checkFootprint(components);
    const declaring = components.filter((c) => c.portManifest);
    if (declaring.length === 0) return { components, declaring: false, merged: [], someUnreadable: false };
    const lists = await Promise.all(declaring.map((c) => readPortManifest(c)));
    return {
      components,
      declaring: true,
      merged: mergeManifests(lists.filter((l): l is MergedPortEntry[] => l !== null)),
      someUnreadable: lists.some((l) => l === null),
    };
  } catch (error) {
    if (error instanceof ThonnasError) throw error;
    warnAllocationFailure(error as Error);
    return null;
  }
}

function warnAllocationFailure(error: Error): void {
  if (warnedAllocationFailure) return;
  warnedAllocationFailure = true;
  Logger.warn(
    `Could not allocate host ports (${error.message}). Keeping the previous reservation; ` +
      `ports fall back to each component's defaults.`,
  );
}

/**
 * Fill the record's host ports from the manifests (sticky, collision-free, probed).
 * Probe and filesystem problems warn once and keep the previous reservation; only an exhausted
 * range, an invalid range and lock errors fail. Returns true when the record changed.
 *
 * @usecase LocalInstanceIsolation
 */
// @intent Reserve host ports for one registered checkout, under the machine lock the caller already holds
async function allocateForRecord(
  inputs: PortInputs | null,
  root: string,
  registry: InstanceRegistry,
  record: InstanceRecord,
  env: NodeJS.ProcessEnv,
  viewFor: (instance: string) => Promise<HookView>,
): Promise<{ changed: boolean; newPorts: Record<string, number> }> {
  const unchanged = { changed: false, newPorts: {} as Record<string, number> };
  if (!inputs || !inputs.declaring) return unchanged;
  try {
    const { merged, someUnreadable } = inputs;
    warnLiteralPorts(record, merged);

    const reservedByOthers = new Set<number>();
    for (const [otherRoot, other] of Object.entries(registry.instances)) {
      if (otherRoot === root) continue;
      for (const port of Object.values(other.ports)) reservedByOthers.add(port);
    }
    const result = await allocatePorts({
      entries: merged,
      primary: record.primary,
      ordinal: record.ordinal,
      current: record.ports,
      reservedByOthers,
      range: parsePortRange(env),
      env,
      ownStack: async () => {
        const view = await viewFor(record.instance);
        return { running: view.mine, heldPorts: view.heldPorts };
      },
    });

    const ports = { ...result.ports };
    const bind = { ...result.bind };
    const defaults = { ...result.defaults };
    if (someUnreadable) {
      // A component whose manifest could not be read keeps what it had; its keys are not forgotten
      for (const key of Object.keys(record.ports)) {
        if (key in ports) continue;
        ports[key] = record.ports[key];
        if (record.bind[key]) bind[key] = record.bind[key];
        if (record.defaults?.[key] !== undefined) defaults[key] = record.defaults[key];
      }
    }
    const changed =
      JSON.stringify([ports, bind, defaults]) !== JSON.stringify([record.ports, record.bind, record.defaults ?? {}]);
    const newPorts: Record<string, number> = {};
    for (const [key, port] of Object.entries(ports)) {
      if (record.ports[key] === undefined) newPorts[key] = port;
    }
    if (changed) {
      record.ports = ports;
      record.bind = bind;
      record.defaults = defaults;
    }
    return { changed, newPorts };
  } catch (error) {
    if (error instanceof ThonnasError) throw error;
    warnAllocationFailure(error as Error);
    return unchanged;
  }
}

function nextOrdinal(registry: InstanceRegistry, project: string): number {
  let max = 0;
  for (const rec of Object.values(registry.instances)) {
    if (rec.project === project && rec.ordinal > max) max = rec.ordinal;
  }
  return max + 1;
}

// @intent The plain name is taken when another root already owns it in the registry
function nameTakenByOther(registry: InstanceRegistry, root: string, name: string): boolean {
  return Object.entries(registry.instances).some(([r, rec]) => r !== root && rec.instance === name);
}

let reclaimedThisProcess = false;

/**
 * Reclaim reservations of deleted checkouts; never fails the command (a registry or hook problem is only logged).
 *
 * @usecase LocalInstanceIsolation
 */
// @intent Free ports held by checkouts that no longer exist and run nothing, and say what was freed
async function tryReclaim(components: LocalInstanceComponent[], home: string | undefined, root: string): Promise<boolean> {
  try {
    const names = await reclaimDeadReservations({ home, components, currentRoot: root });
    if (names.length > 0) {
      Logger.info(`Reclaimed ${names.length} stale local instance reservation(s) of deleted checkouts: ${names.join(', ')}`);
    }
    return names.length > 0;
  } catch (error) {
    Logger.debug(`Could not reclaim stale reservations: ${(error as Error).message}`);
    return false;
  }
}

/**
 * Resolve (and in `allocate` mode register) the instance for a project checkout.
 * Returns null in `read` mode when the checkout was never registered and no override is set.
 *
 * @usecase LocalInstanceIsolation
 */
// @intent Single entry point for instance identity; the first registered checkout keeps the plain project name
export async function resolveInstance(
  projectRoot: string,
  options: ResolveOptions,
): Promise<ResolvedInstance | null> {
  const env = options.env ?? process.env;
  const configEnv = options.configEnv ?? env.THONNAS_ENV ?? 'development';
  const root = normalizeRoot(projectRoot);
  const store = new InstanceRegistryStore(options.home);
  const now = options.now ?? (() => new Date());
  const override = await readOverride(projectRoot, env, configEnv);
  const project =
    options.projectName ?? (await resolveThonnasProjectName(projectRoot, configEnv)) ?? path.basename(root);
  const plain = slugProject(project);

  if (options.mode === 'read') {
    const existing = (await store.load()).instances[root];
    if (override) {
      return { instance: override, primary: override === plain, root, registered: !!existing };
    }
    return existing ? toResolved(root, existing) : null;
  }

  const portInputs = await loadPortInputs(projectRoot);
  const components = portInputs?.components ?? [];

  // Stale reservations first (hooks run here, before any lock), once per process
  if (!reclaimedThisProcess) {
    reclaimedThisProcess = true;
    await tryReclaim(components, options.home, root);
  }

  // Hook answers are fetched BEFORE the machine lock, and only for the names a decision needs
  const views = new Map<string, HookView>();
  const names = new Set<string>();
  try {
    const known = (await store.load()).instances[root];
    if (!known) {
      names.add(override ?? plain);
      if (!override) names.add(buildInstanceName(project, root, false, HASH_LENGTHS[0]));
    } else if (portInputs?.declaring && portInputs.merged.some((e) => e.remappable && known.ports[e.key] === undefined)) {
      names.add(known.instance);
    }
  } catch {
    // An unreadable registry is reported properly by the locked read below
  }
  for (const name of names) views.set(name, await viewHooks(components, name, root));
  // A name nobody prefetched (a longer hash after a collision) is asked inside the lock, as before
  const viewFor = async (instance: string): Promise<HookView> => {
    let view = views.get(instance);
    if (!view) {
      view = await viewHooks(components, instance, root);
      views.set(instance, view);
    }
    return view;
  };

  const locked = (): Promise<ResolvedInstance> =>
    store.withLock(async () => {
      const registry = await store.load();
      const existing = registry.instances[root];
      const stamp = now().toISOString();

      if (existing && (!override || existing.instance === override)) {
        // Touch lastUsedAt at most once a minute: every start/build asks, and rewriting an unchanged registry
        // each time only adds lock contention and churns the .bak copy
        let dirty = false;
        if (Date.parse(stamp) - Date.parse(existing.lastUsedAt) > LAST_USED_REFRESH_MS) {
          existing.lastUsedAt = stamp;
          dirty = true;
        }
        // A component may have added or changed a port since the last run, or the record predates port allocation
        const allocation = await allocateForRecord(portInputs, root, registry, existing, env, viewFor);
        if (allocation.changed) dirty = true;
        if (dirty) await store.save(registry);
        return toResolved(root, existing, allocation.newPorts);
      }

      let instance: string;
      let primary: boolean;
      if (override) {
        instance = override;
        primary = override === plain;
        if (nameTakenByOther(registry, root, instance)) {
          throw new ThonnasError(
            `THONNAS_INSTANCE "${instance}" is already registered for another project root. Pick a different name, or stop that checkout with "thonnas stop --release".`,
            1,
          );
        }
      } else {
        const plainFree = !nameTakenByOther(registry, root, plain) && !(await viewFor(plain)).occupied;
        if (plainFree) {
          instance = plain;
          primary = true;
        } else {
          primary = false;
          const candidate = HASH_LENGTHS.map((len) => buildInstanceName(project, root, false, len)).find(
            (name) => !nameTakenByOther(registry, root, name),
          );
          if (!candidate) {
            throw new ThonnasError(`Could not derive a unique instance name for ${root}; set THONNAS_INSTANCE explicitly.`, 1);
          }
          instance = candidate;
        }
      }

      const record: InstanceRecord = {
        instance,
        project,
        primary,
        ordinal: primary ? 0 : nextOrdinal(registry, project),
        createdAt: existing?.createdAt ?? stamp,
        lastUsedAt: stamp,
        ports: existing?.ports ?? {},
        bind: existing?.bind ?? {},
        defaults: existing?.defaults,
      };
      registry.instances[root] = record;
      const allocation = await allocateForRecord(portInputs, root, registry, record, env, viewFor);
      await store.save(registry);
      Logger.debug(`Registered instance "${instance}" (primary=${primary}) for ${root}`);
      return toResolved(root, record, allocation.newPorts);
    }, { waitMs: LOCK_WAIT_MS });

  try {
    return await locked();
  } catch (error) {
    // The range may be full of reservations of deleted checkouts: reclaim them once and try again
    if (error instanceof PortRangeExhaustedError && (await tryReclaim(components, options.home, root))) {
      return locked();
    }
    throw error;
  }
}

