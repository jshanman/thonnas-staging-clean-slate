import * as os from 'os';
import * as path from 'path';
import { ThonnasError } from '../errors';

/**
 * Directory holding machine-wide Thonnas state for the instance registry.
 * `THONNAS_HOME` overrides it (tests, CI). Login token and params.json keep their own locations.
 *
 * @usecase LocalInstanceIsolation
 */
// @intent Resolve the machine-wide state dir; absolute override only so relative cwd never matters
export function getThonnasHome(
  env: NodeJS.ProcessEnv = process.env,
  homedir: () => string = os.homedir,
): string {
  const override = env.THONNAS_HOME?.trim();
  if (override) {
    if (!path.isAbsolute(override)) {
      throw new ThonnasError(`THONNAS_HOME must be an absolute path (got "${override}")`, 1);
    }
    return path.resolve(override);
  }
  return path.join(homedir(), '.thonnas');
}

// @intent True when the thonnas home override env var is set (tests, CI), without exposing its value
export function hasThonnasHomeOverride(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(env.THONNAS_HOME?.trim());
}

// @usecase GlobalLibInstall@1.0.0
// @intent The directory that contains the thonnas home dir; the override must be named .thonnas so global libs stay at <root>/.thonnas/libs
export function getThonnasHomeParent(
  env: NodeJS.ProcessEnv = process.env,
  homedir: () => string = os.homedir,
): string {
  const home = getThonnasHome(env, homedir);
  if (path.basename(home) !== '.thonnas') {
    throw new Error(
      `The thonnas home override must point to a directory named ".thonnas" (got ${home}). ` +
        'Use THONNAS_GLOBAL_HOME to relocate the directory that contains .thonnas.',
    );
  }
  return path.dirname(home);
}

