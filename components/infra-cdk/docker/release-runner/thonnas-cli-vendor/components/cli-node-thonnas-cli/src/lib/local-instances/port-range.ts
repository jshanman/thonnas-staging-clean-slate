import { ThonnasError } from '../errors';
import { PortRange } from './types';

export const DEFAULT_PORT_RANGE: PortRange = { start: 20000, end: 29999 };
const MIN_PORT = 1024;
const MAX_PORT = 65535;

/**
 * @usecase LocalInstanceIsolation
 */
// @intent Print a range the way users type it, for messages and the registry docs
export function formatPortRange(range: PortRange): string {
  return `${range.start}-${range.end}`;
}

/**
 * Read THONNAS_PORT_RANGE (`start-end`, inclusive). Unset means the default; a malformed value is a
 * user error, so it fails with the accepted format instead of silently falling back.
 *
 * @usecase LocalInstanceIsolation
 */
// @intent Where the allocator may look for free ports beyond the manifest defaults
export function parsePortRange(env: NodeJS.ProcessEnv = process.env): PortRange {
  const raw = env.THONNAS_PORT_RANGE?.trim();
  if (!raw) return { ...DEFAULT_PORT_RANGE };
  const match = /^(\d+)\s*-\s*(\d+)$/.exec(raw);
  const fail = (): never => {
    throw new ThonnasError(
      `THONNAS_PORT_RANGE "${raw}" is not valid. Use <start>-<end> with ${MIN_PORT} <= start < end <= ${MAX_PORT}, for example 20000-29999.`,
      1,
    );
  };
  if (!match) return fail();
  const start = parseInt(match[1], 10);
  const end = parseInt(match[2], 10);
  if (start < MIN_PORT || end > MAX_PORT || start >= end) return fail();
  return { start, end };
}

