/**
 * Progress indicator wrapper — respects --json and --quiet (no spinner in machine output).
 * @intent Show spinner for long-running commands only when not --json/--quiet (AC-AI-1.6)
 */

import type { GlobalOptions } from './types';

export interface ProgressSpinner {
  start(text?: string): void;
  succeed(text?: string): void;
  fail(text?: string): void;
  stop(): void;
}

const noop = (): void => {};

const noopSpinner: ProgressSpinner = {
  start: noop,
  succeed: noop,
  fail: noop,
  stop: noop,
};

/**
 * Create a progress spinner that no-ops when opts.json or opts.quiet (machine/CI output).
 */
export function createProgress(opts: Pick<GlobalOptions, 'json' | 'quiet'>, _defaultText?: string): ProgressSpinner {
  if (opts.json || opts.quiet) {
    return noopSpinner;
  }
  // Dynamic require; ora 6+ is ESM and may expose default export when required
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const oraModule = require('ora');
  const ora = (typeof oraModule === 'function' ? oraModule : oraModule?.default) as (text?: string) => { start: (t?: string) => OraSpinner; succeed: (t?: string) => void; fail: (t?: string) => void; stop: () => void };
  type OraSpinner = { succeed: (t?: string) => void; fail: (t?: string) => void; stop: () => void };
  let spinner: OraSpinner | null = null;
  return {
    start(text?: string) {
      spinner = ora(text ?? _defaultText).start();
    },
    succeed(text?: string) {
      if (spinner) spinner.succeed(text);
      spinner = null;
    },
    fail(text?: string) {
      if (spinner) spinner.fail(text);
      spinner = null;
    },
    stop() {
      if (spinner) spinner.stop();
      spinner = null;
    },
  };
}

