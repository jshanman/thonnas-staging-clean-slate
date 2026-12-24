import { Logger } from '../logger';
import { PortRangeExhaustedError } from '../errors';
import { formatPortRange } from './port-range';
import { isPortFree } from './port-probe';
import { MergedPortEntry, PortRange } from './types';

export const MAX_PROBES_PER_KEY = 200;
export const ALLOCATION_BUDGET_MS = 10_000;
const PORT_STEP_PER_INSTANCE = 100;

export interface AllocationInput {
  /** Entries to allocate; entries with `remappable: false` are skipped. */
  entries: MergedPortEntry[];
  /** The instance asking: ordinal 0 / primary tries the plain defaults. */
  primary: boolean;
  ordinal: number;
  /** Ports this instance already reserved (sticky), keyed by env var. */
  current: Record<string, number>;
  /** Ports reserved by every other registered instance. */
  reservedByOthers: Set<number>;
  range: PortRange;
  /** The caller's environment; a valid port in it is an explicit choice that is kept and reserved. */
  env: NodeJS.ProcessEnv;
  /**
   * What the instance's own running stack holds. When it runs and its hook listed the ports it holds
   * (`heldPorts`), only those are trusted without probing; when the hook could not say (`null`) every first
   * candidate is trusted, as before the hook could report ports.
   */
  ownStack?: () => Promise<{ running: boolean; heldPorts: number[] | null }>;
  probe?: (port: number, bind: string) => Promise<boolean>;
  maxProbesPerKey?: number;
  budgetMs?: number;
  now?: () => number;
}

export interface AllocationResult {
  ports: Record<string, number>;
  bind: Record<string, string>;
  defaults: Record<string, number>;
}

function explicitPort(env: NodeJS.ProcessEnv, key: string): number | null {
  const raw = env[key]?.trim();
  if (!raw || !/^\d+$/.test(raw)) return null;
  const port = parseInt(raw, 10);
  return port >= 1 && port <= 65535 ? port : null;
}

/**
 * Choose a host port for every remappable key: an explicit value from the caller's env, then the port this
 * instance already reserved, then the primary's default or `default + 100 * ordinal`, then a scan of the
 * range. A candidate must not be reserved by another instance, used earlier in this run or bound by another
 * process. Probing is bounded (candidates per key and total time) because it runs while the machine lock is held.
 *
 * @usecase LocalInstanceIsolation
 */
// @intent Give each instance sticky, non-colliding host ports without parsing any runtime's files
export async function allocatePorts(input: AllocationInput): Promise<AllocationResult> {
  const probe = input.probe ?? ((port: number, bind: string) => isPortFree(port, bind));
  const now = input.now ?? Date.now;
  const maxProbes = input.maxProbesPerKey ?? MAX_PROBES_PER_KEY;
  const deadline = now() + (input.budgetMs ?? ALLOCATION_BUDGET_MS);
  const ports: Record<string, number> = {};
  const bind: Record<string, string> = {};
  const defaults: Record<string, number> = {};
  const usedHere = new Set<number>();
  const unplaced: string[] = [];
  let timedOut = false;
  let ownState: { running: boolean; heldPorts: number[] | null } | undefined;

  // Does the instance's own running stack hold this port, so no probe is needed (and probing would only say "busy")?
  const ownStackHolds = async (port: number): Promise<boolean> => {
    if (ownState === undefined) ownState = input.ownStack ? await input.ownStack() : { running: false, heldPorts: [] };
    if (!ownState.running) return false;
    return ownState.heldPorts === null || ownState.heldPorts.includes(port);
  };
  const available = (port: number): boolean => !input.reservedByOthers.has(port) && !usedHere.has(port);

  for (const entry of input.entries) {
    if (!entry.remappable) continue;
    defaults[entry.key] = entry.default;
    bind[entry.key] = entry.bind;

    const explicit = explicitPort(input.env, entry.key);
    if (explicit !== null) {
      if (input.reservedByOthers.has(explicit)) {
        Logger.warn(`${entry.key}=${explicit} is already reserved by another local instance; keeping your explicit value.`);
      }
      ports[entry.key] = explicit;
      usedHere.add(explicit);
      continue;
    }

    const sticky = input.current[entry.key];
    if (sticky !== undefined && available(sticky)) {
      ports[entry.key] = sticky;
      usedHere.add(sticky);
      continue;
    }

    const preferred = input.primary
      ? entry.default
      : entry.default >= 1024 && entry.default + PORT_STEP_PER_INSTANCE * input.ordinal <= 65535
        ? entry.default + PORT_STEP_PER_INSTANCE * input.ordinal
        : null;

    let chosen: number | null = null;
    let probes = 0;
    const tried = new Set<number>();

    const consider = async (port: number, trustOwnStack: boolean): Promise<boolean> => {
      if (tried.has(port) || !available(port)) return false;
      tried.add(port);
      if (trustOwnStack && (await ownStackHolds(port))) {
        Logger.verbose(`${entry.key}: port ${port} is held by this instance's own running stack; not probed`);
        return true;
      }
      if (probes >= maxProbes || now() > deadline) {
        if (now() > deadline) timedOut = true;
        return false;
      }
      probes += 1;
      const free = await probe(port, entry.bind);
      Logger.verbose(`${entry.key}: port ${port} on ${entry.bind} is ${free ? 'free' : 'in use'}`);
      return free;
    };

    if (preferred !== null && (await consider(preferred, true))) chosen = preferred;
    for (let port = input.range.start; chosen === null && port <= input.range.end; port += 1) {
      if (probes >= maxProbes || timedOut) break;
      if (await consider(port, false)) chosen = port;
    }

    if (chosen === null) {
      unplaced.push(entry.key);
      continue;
    }
    ports[entry.key] = chosen;
    usedHere.add(chosen);
  }

  if (unplaced.length > 0) {
    const range = formatPortRange(input.range);
    const detail = timedOut
      ? `The search stopped after ${input.budgetMs ?? ALLOCATION_BUDGET_MS} ms.`
      : `No free port was found in ${range} within ${maxProbes} probes per key.`;
    throw new PortRangeExhaustedError(unplaced, range, detail);
  }
  return { ports, bind, defaults };
}

