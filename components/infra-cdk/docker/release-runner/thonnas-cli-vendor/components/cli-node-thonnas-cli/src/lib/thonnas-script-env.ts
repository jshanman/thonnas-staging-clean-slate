/**
 * Standard THONNAS_* environment variables for CLI-spawned script subprocesses
 * (run, start, stop, build, setup, infra providers, config infra derivations, etc.).
 */

import path from 'node:path';
import { UpdateNotifier } from './update-notifier';
import { resolveThonnasProjectName } from '../config/utils/project-config';
import { Logger } from './logger';
import { InstanceRegistryError } from './errors';

/**
 * How a caller wants the local instance handled (FEAT-016):
 * - `none` (default): no instance variables; behavior is exactly as before the feature.
 * - `allocate`: register this checkout if needed and add THONNAS_INSTANCE / THONNAS_INSTANCE_PRIMARY.
 * - `read`: add them only if the checkout is already registered; never writes, never fails the caller.
 */
export type ScriptInstanceMode = 'allocate' | 'read' | 'none';

export interface ThonnasScriptChildEnvOptions {
  /** Used for project/config.json THONNAS_PROJECT_NAME lookup (defaults to THONNAS_ENV or development) */
  configEnv?: string;
  /** Local instance handling; default `none` so existing callers are unchanged. */
  instance?: ScriptInstanceMode;
}

// Instance name, primary flag and any allocated host ports that moved off their defaults (FEAT-016)
type InstanceVars = { THONNAS_INSTANCE: string; THONNAS_INSTANCE_PRIMARY: 'true' | 'false' } & Record<string, string>;

// One registration per process and checkout: build/setup/test call this once per component, and each
// call would otherwise take the machine lock and rewrite the registry
const allocated = new Map<string, Promise<InstanceVars | null>>();
let warnedRegistryUnavailable = false;
// Ports this process reserved for a checkout (env var name to port) and the instance they belong to, so a start that
// fails can take them back
const newReservations = new Map<string, { instance: string; ports: Record<string, number> }>();

/** @intent Forget cached instance lookups; only tests (and a future in-process release) need this */
export function resetInstanceCache(): void {
  allocated.clear();
  newReservations.clear();
  warnedRegistryUnavailable = false;
}

/**
 * The ports this process reserved for a checkout that its record did not hold before, and the instance they belong
 * to; null when nothing new was reserved. Taking them clears the note.
 *
 * @usecase LocalInstanceIsolation
 */
// @intent Let a failing start find out which reservations it just made
export function takeNewReservations(projectRoot: string): { instance: string; ports: Record<string, number> } | null {
  const taken = newReservations.get(projectRoot) ?? null;
  newReservations.delete(projectRoot);
  return taken && Object.keys(taken.ports).length > 0 ? taken : null;
}

/**
 * After a failed start or run, drop the reservations this process just made, except ports the running stack already
 * holds. Best effort and silent on failure: it must never replace the error that made the command fail.
 *
 * @usecase LocalInstanceIsolation
 */
// @intent Do not leave a port reserved that a failed start never bound
export async function discardNewReservations(projectRoot: string): Promise<void> {
  try {
    const taken = takeNewReservations(projectRoot);
    if (!taken) return;
    const [{ discoverLocalInstanceComponents }, { dropNewReservationsAfterFailure }] = await Promise.all([
      import('./local-instances/manifest'),
      import('./local-instances/release'),
    ]);
    const components = await discoverLocalInstanceComponents(projectRoot).catch(() => []);
    await dropNewReservationsAfterFailure(projectRoot, { newPorts: taken.ports, instance: taken.instance, components });
  } catch (error) {
    Logger.debug(`Could not discard new reservations: ${(error as Error).message}`);
  }
}

/**
 * Resolve the local instance variables for a checkout.
 * An unusable registry (unwritable or corrupt home, newer schema) must never stop a command that worked
 * before this feature (CI, EC2, read-only home): it warns once and continues without an instance name.
 * Real user errors (an invalid THONNAS_INSTANCE) and a registry lock held by a live process still fail.
 *
 * @usecase LocalInstanceIsolation
 */
async function lookupInstance(
  projectRoot: string,
  mode: 'allocate' | 'read',
  projectName: string | undefined,
  configEnv: string,
): Promise<InstanceVars | null> {
  // @intent Loaded lazily so the default `none` path never touches the instance registry code
  const [{ resolveInstance }, { buildInstanceEnv }] = await Promise.all([
    import('./local-instances/resolve'),
    import('./local-instances/env'),
  ]);
  const run = async (): Promise<InstanceVars | null> => {
    const resolved = await resolveInstance(projectRoot, { mode, projectName, configEnv });
    if (mode === 'allocate' && resolved?.newPorts && Object.keys(resolved.newPorts).length > 0) {
      const earlier = newReservations.get(projectRoot);
      newReservations.set(projectRoot, {
        instance: resolved.instance,
        ports: { ...(earlier?.ports ?? {}), ...resolved.newPorts },
      });
    }
    return resolved ? buildInstanceEnv(resolved) : null;
  };
  try {
    if (mode === 'read') return await run();
    const key = [projectRoot, process.env.THONNAS_HOME ?? '', process.env.THONNAS_INSTANCE ?? ''].join('|');
    let pending = allocated.get(key);
    if (!pending) {
      pending = run();
      allocated.set(key, pending);
      pending.catch(() => allocated.delete(key));
    }
    return await pending;
  } catch (error) {
    if (mode === 'allocate' && error instanceof InstanceRegistryError) {
      if (!warnedRegistryUnavailable) {
        warnedRegistryUnavailable = true;
        const firstLine = (error as Error).message.split(/\r?\n/)[0];
        Logger.warn(
          `${firstLine} Continuing without a local instance name: parallel checkouts of this project may collide.`,
        );
      }
      return null;
    }
    if (mode === 'allocate') throw error;
    // `read` callers (stop, db-migrate) must keep working whatever the registry looks like
    Logger.debug(`Skipping local instance lookup: ${(error as Error).message}`);
    return null;
  }
}

/**
 * Resolve THONNAS_PROJECT_ROOT, THONNAS_CLI_VERSION, optional THONNAS_PROJECT_NAME and, on request, the local instance.
 *
 * @usecase LocalInstanceIsolation
 */
export async function buildThonnasScriptChildEnv(
  projectRoot: string,
  options?: ThonnasScriptChildEnvOptions,
): Promise<{
  THONNAS_PROJECT_ROOT: string;
  THONNAS_CLI_VERSION: string;
  THONNAS_PROJECT_NAME?: string;
  THONNAS_INSTANCE?: string;
  THONNAS_INSTANCE_PRIMARY?: 'true' | 'false';
  [allocatedPortKey: string]: string | undefined;
}> {
  const configEnv = options?.configEnv ?? process.env.THONNAS_ENV ?? 'development';
  // @intent Respect an explicitly-set THONNAS_PROJECT_NAME from the caller's own shell -- including
  // an explicit empty string, meaning "no project prefix" -- instead of always overriding it with
  // the package.json/config.json fallback chain. Before this fix, mergeThonnasScriptChildEnv's
  // `{ ...process.env, ...extra }` spread meant `extra`'s resolved value ALWAYS won even when the
  // caller deliberately exported THONNAS_PROJECT_NAME= (empty) to force stack names to match
  // already-deployed no-prefix infrastructure -- silently reintroducing the prefixed stack names
  // and risking exactly the kind of parallel-duplicate-infrastructure incident that guard exists to
  // prevent. `in` distinguishes "caller set it (even empty)" from "caller never touched it".
  const callerProvidedProjectName = 'THONNAS_PROJECT_NAME' in process.env;
  const [projectName, cliVersion] = await Promise.all([
    callerProvidedProjectName
      ? Promise.resolve(process.env.THONNAS_PROJECT_NAME)
      : resolveThonnasProjectName(projectRoot, configEnv),
    UpdateNotifier.getCurrentVersion(),
  ]);
  const base: {
    THONNAS_PROJECT_ROOT: string;
    THONNAS_CLI_VERSION: string;
    THONNAS_PROJECT_NAME?: string;
    THONNAS_INSTANCE?: string;
    THONNAS_INSTANCE_PRIMARY?: 'true' | 'false';
    [allocatedPortKey: string]: string | undefined;
  } = {
    THONNAS_PROJECT_ROOT: projectRoot,
    THONNAS_CLI_VERSION: cliVersion,
  };
  if (projectName) {
    base.THONNAS_PROJECT_NAME = projectName;
  }

  const mode = options?.instance ?? 'none';
  if (mode !== 'none') {
    const resolved = await lookupInstance(projectRoot, mode, projectName || undefined, configEnv);
    if (resolved) Object.assign(base, resolved);
  }
  return base;
}

/** @intent Merge process.env with standard Thonnas script vars for spawn/exec */
export async function mergeThonnasScriptChildEnv(
  projectRoot: string,
  options?: ThonnasScriptChildEnvOptions,
): Promise<NodeJS.ProcessEnv> {
  const extra = await buildThonnasScriptChildEnv(projectRoot, options);
  return { ...currentCliInvocationEnv(), ...process.env, ...extra };
}

/**
 * @intent FEAT-018 phase 4: scripts that call back into the CLI (infra-docker's secret injection helper) must reach the SAME CLI that
 * launched them, not whatever `thonnas` happens to be first on PATH (often a different or absent build). THONNAS_BIN is the executable and
 * THONNAS_BIN_ARGS a JSON array of leading arguments (the script path when running under node). A caller-provided THONNAS_BIN wins (this is
 * spread first, then process.env overrides it).
 */
export function currentCliInvocationEnv(
  execPath: string = process.execPath,
  argv1: string | undefined = process.argv[1],
): Record<string, string> {
  // split on both separators: a Windows execPath must be recognised even when this runs on a POSIX host (path.basename is host-specific)
  const exe = (execPath.split(/[\\/]/).pop() ?? '').toLowerCase().replace(/\.exe$/, '');
  const runsUnderNode = exe === 'node' || exe === 'nodejs' || exe === 'bun';
  if (!runsUnderNode || !argv1) return { THONNAS_BIN: execPath, THONNAS_BIN_ARGS: '[]' };
  return { THONNAS_BIN: execPath, THONNAS_BIN_ARGS: JSON.stringify([argv1]) };
}

