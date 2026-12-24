/**
 * Helpers shared by `module build`, `component build` and `lib build` so the three commands
 * reject flags, describe the baseline and clean up identically (AC-6.3).
 */

import { Logger } from '../logger';
import type { BaselineHandle } from './types';

/** The three flags that choose the previous release. */
export interface BaselineFlagOptions {
  prevVersion?: string;
  prevRef?: string;
  noUpdateSet?: boolean;
}

/**
 * @intent Name the first pair of contradictory baseline flags, or null when the flags are consistent
 * Only one way of choosing the previous release may be given (AC-5.2). Presence is tested with
 * `!== undefined` so an empty `--prev-ref ""` still counts as given (L-8).
 */
export function findBaselineFlagConflict(opts: BaselineFlagOptions): string | null {
  const hasRef = opts.prevRef !== undefined;
  if (opts.prevVersion && opts.noUpdateSet) {
    return '--prev-version and --no-update-set are mutually exclusive: --prev-version builds an update set against the path you give, --no-update-set builds none.';
  }
  if (hasRef && opts.prevVersion) {
    return '--prev-ref and --prev-version are mutually exclusive: --prev-ref reads the previous release from git, --prev-version uses the checkout at the path you give.';
  }
  if (hasRef && opts.noUpdateSet) {
    return '--prev-ref and --no-update-set are mutually exclusive: --prev-ref builds an update set against the ref you give, --no-update-set builds none.';
  }
  return null;
}

/** @intent Drop the npm scope so `@thonnas/tm-user` becomes `tm-user` for tag and directory names */
export function unscopedPackageName(packageName: string): string {
  const slash = packageName.lastIndexOf('/');
  return slash >= 0 ? packageName.slice(slash + 1) : packageName;
}

/** @intent Describe the baseline for --json output; fields that do not apply are left out (AC-2.7) */
export function describeBaseline(
  handle: BaselineHandle | undefined,
  fromVersion: string | undefined,
): Record<string, unknown> {
  if (!handle || handle.source === 'none') return { source: 'none' };
  return {
    source: handle.source,
    ...((handle.version ?? fromVersion) ? { version: handle.version ?? fromVersion } : {}),
    ...(handle.tag ? { tag: handle.tag } : {}),
    ...(handle.commit ? { commit: handle.commit } : {}),
    ...(handle.path ? { path: handle.path } : {}),
    // Success removes an owned snapshot; a user-supplied path is never ours to remove.
    retained: false,
  };
}

/**
 * @intent Remove the baseline after success, keep it after failure; a cleanup problem must not fail the build
 * On failure the retained path goes to stderr so `--json` stdout stays parseable (AC-7.1).
 */
export async function releaseBaseline(handle: BaselineHandle | undefined, success: boolean): Promise<void> {
  if (!handle) return;
  try {
    await handle.release(success);
  } catch (e) {
    Logger.warn(`Could not clean up the previous-release baseline: ${(e as Error).message}`);
  }
  if (!success && handle.owned && handle.ownerDir) {
    process.stderr.write(
      `Previous-release baseline kept at ${handle.ownerDir}; the next successful build removes it.\n`,
    );
  }
}

