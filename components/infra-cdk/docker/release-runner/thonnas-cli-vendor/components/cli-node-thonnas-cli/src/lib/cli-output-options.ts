/**
 * Central application of global CLI output options (--json, --quiet) to Logger and OutputFormatter.
 * Ensures JSON output purity: when --json is set, no non-JSON text is emitted (L-64).
 * @intent Apply global --json/--quiet so Logger and OutputFormatter suppress non-JSON text
 */

import { Logger, LogLevel } from './logger';
import { OutputFormatter } from './output-formatter';

export interface CliOutputOptions {
  json?: boolean;
  quiet?: boolean;
}

export interface CliLogLevelOptions {
  debug?: boolean;
  verbose?: boolean;
  quiet?: boolean;
}

let didEmitJson = false;

/**
 * Apply global output options to Logger and OutputFormatter.
 * Call at the start of each command (e.g. from CommandBase constructor) and in framework catch.
 */
export function applyGlobalOutputOptions(opts: CliOutputOptions): void {
  Logger.setCliOptions(opts);
  OutputFormatter.setCliOptions(opts);
}

/**
 * Apply --debug / --verbose / --quiet to Logger before command actions run.
 * Must run in preAction or CommandBase — not after program.parse() completes.
 * @intent Set log level early so --debug enables AI debug trails during the command
 */
export function applyGlobalLogLevel(opts: CliLogLevelOptions): void {
  if (opts.debug) {
    Logger.setLevel(LogLevel.DEBUG);
  } else if (opts.verbose) {
    Logger.setLevel(LogLevel.VERBOSE);
  } else if (opts.quiet) {
    Logger.setLevel(LogLevel.WARN);
  }
}

/**
 * Mark that the current command has already emitted JSON (success or error).
 * Framework catch uses this to avoid emitting a second JSON error block.
 */
export function setDidEmitJson(): void {
  didEmitJson = true;
}

export function getDidEmitJson(): boolean {
  return didEmitJson;
}

/**
 * Reset before each command run so only the current command's JSON emission is tracked.
 */
export function resetDidEmitJson(): void {
  didEmitJson = false;
}

