import * as os from 'os';
import { Logger } from '../logger';
import { LocalInstanceComponent } from './types';

let warned = false;

/**
 * @usecase LocalInstanceIsolation
 */
// @intent Forget that the footprint warning was shown; tests only
export function resetFootprintWarning(): void {
  warned = false;
}

/**
 * Warn (never fail) when the memory the opted-in components declare through `thonnas.local_instance.footprint_mb`
 * is more than the machine has free. Another instance still adds to what is already running, so this is a hint,
 * not a limit. Shown once per process.
 *
 * @usecase LocalInstanceIsolation
 */
// @intent Tell the user early that one more local stack may not fit on this machine
export function checkFootprint(
  components: Pick<LocalInstanceComponent, 'componentKey' | 'footprintMb'>[],
  freeBytes: number = os.freemem(),
): void {
  if (warned) return;
  const declared = components.filter((c) => typeof c.footprintMb === 'number' && c.footprintMb > 0);
  if (declared.length === 0) return;
  const neededMb = declared.reduce((sum, c) => sum + (c.footprintMb as number), 0);
  const freeMb = Math.floor(freeBytes / (1024 * 1024));
  if (neededMb <= freeMb) return;
  warned = true;
  const parts = declared.map((c) => `${c.componentKey} ${c.footprintMb} MB`).join(', ');
  Logger.warn(
    `This local instance declares about ${neededMb} MB of memory (${parts}) but only ${freeMb} MB is free. ` +
      `Stop another instance or free memory if the stack fails to start.`,
  );
}

