/**
 * Remove baselines left behind by earlier runs (failed builds keep theirs on purpose).
 *
 * A directory under the temp root is removed only when it carries our marker AND its owner is gone:
 * the recorded pid is not running, or the marker is older than MAX_AGE_MS. Pids are recycled, so a
 * dead run can look alive; the age rule is the backstop. A build running longer than MAX_AGE_MS
 * could therefore be swept by another build. Anything without our marker is never touched.
 */

import * as fs from 'fs-extra';
import * as path from 'path';
import { Logger } from '../logger';
import { isProcessAlive } from '../process-alive';
import { BASELINE_MARKER_FILE, removeIfEmpty, removeOwned } from './snapshot';
import type { BaselineMarker } from './types';

export const SWEEP_MAX_AGE_MS = 24 * 60 * 60 * 1000;

export interface SweepOptions {
  quiet?: boolean;
  /** Injectable clock for tests. */
  now?: number;
}

/** @intent Read a marker, returning null when it is missing or not ours */
async function readMarker(dir: string): Promise<BaselineMarker | null> {
  try {
    const raw = (await fs.readJson(path.join(dir, BASELINE_MARKER_FILE))) as Partial<BaselineMarker>;
    if (raw.schema !== 1 || typeof raw.pid !== 'number' || typeof raw.createdAt !== 'string') return null;
    return raw as BaselineMarker;
  } catch {
    return null;
  }
}

/**
 * @intent Remove marked baseline directories whose owner is gone; never touch anything else
 * @returns names of the directories removed
 */
export async function sweepStaleBaselines(tmpRoot: string, opts: SweepOptions = {}): Promise<string[]> {
  const now = opts.now ?? Date.now();
  let entries: fs.Dirent[];
  try {
    entries = await fs.readdir(tmpRoot, { withFileTypes: true });
  } catch {
    return [];
  }

  const removed: string[] = [];
  for (const entry of entries) {
    // Only real directories: files and symlinks (never followed) are not ours.
    if (!entry.isDirectory()) continue;
    const dir = path.join(tmpRoot, entry.name);

    const marker = await readMarker(dir);
    if (!marker) {
      Logger.debug(`Baseline sweep: leaving ${entry.name} (no valid marker)`);
      continue;
    }
    if (marker.pid === process.pid) continue; // this run's own directory

    const created = Date.parse(marker.createdAt);
    const tooOld = Number.isFinite(created) && now - created > SWEEP_MAX_AGE_MS;
    if (isProcessAlive(marker.pid) && !tooOld) continue;

    try {
      await removeOwned(dir, tmpRoot);
      removed.push(entry.name);
      if (!opts.quiet) Logger.info(`Removed stale previous-release baseline ${entry.name}`);
    } catch (e) {
      Logger.debug(`Baseline sweep: could not remove ${entry.name}: ${(e as Error).message}`);
    }
  }
  await removeIfEmpty(tmpRoot);
  return removed;
}

