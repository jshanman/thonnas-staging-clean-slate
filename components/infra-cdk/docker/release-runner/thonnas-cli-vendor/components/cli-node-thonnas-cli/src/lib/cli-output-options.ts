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
 * @intent Set log level early so --debug enables AI debug trails during the command.
 * Always sets an explicit level (defaulting to INFO), never a no-op: a composed command (e.g.
 * TestImpactedCommand constructing a quiet, per-journey TestCommand internally) runs multiple
 * CommandBase constructors in one process, and a no-op branch here would leave Logger's level
 * stuck at whatever the previous, inner command set it to instead of restoring the calling
 * command's own level — found via a real CLI run where the outer command's final summary
 * silently went missing after the first impacted journey.
 */
export function applyGlobalLogLevel(opts: CliLogLevelOptions): void {
  if (opts.debug) {
    Logger.setLevel(LogLevel.DEBUG);
  } else if (opts.verbose) {
    Logger.setLevel(LogLevel.VERBOSE);
  } else if (opts.quiet) {
    Logger.setLevel(LogLevel.WARN);
  } else {
    Logger.setLevel(LogLevel.INFO);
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

