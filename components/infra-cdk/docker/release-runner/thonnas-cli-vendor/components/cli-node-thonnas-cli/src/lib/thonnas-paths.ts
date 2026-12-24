/**
 * Shared default Thonnas project paths.
 */
import * as os from 'os';
import * as path from 'path';
import { getThonnasHomeParent, hasThonnasHomeOverride } from './local-instances/home';

export const DEFAULT_COMPONENTS_DIR = 'components';
export const DEFAULT_LIBS_DIR = path.join('.thonnas', 'libs');
export const THONNAS_DIR_NAME = '.thonnas';

/** Env var that relocates the global root (the directory that contains `.thonnas`). */
export const GLOBAL_HOME_ENV = 'THONNAS_GLOBAL_HOME';

// @intent Resolve default component install root from a project root
export function getComponentsDir(projectRoot: string): string {
  return path.join(projectRoot, DEFAULT_COMPONENTS_DIR);
}

// @intent Resolve default lib install root from a project root
export function getLibsDir(projectRoot: string): string {
  return path.join(projectRoot, DEFAULT_LIBS_DIR);
}

// @usecase GlobalLibInstall@1.0.0
// @intent Resolve the global root: THONNAS_GLOBAL_HOME, else parent of the thonnas home dir (override or ~/.thonnas), else os.homedir()
export function getGlobalRoot(env: NodeJS.ProcessEnv = process.env): string {
  const globalHome = env[GLOBAL_HOME_ENV]?.trim();
  if (globalHome) return path.resolve(globalHome);

  return getThonnasHomeParent(env, os.homedir);
}

// @intent Compare directories ignoring trailing separators and Windows case differences
function normalizeForCompare(dir: string): string {
  const resolved = path.resolve(dir).replace(/[\\/]+$/, '');
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

// @intent Tell whether a directory is the global root so project detection can skip it
export function isGlobalRoot(dir: string, env: NodeJS.ProcessEnv = process.env): boolean {
  let globalRoot: string;
  try {
    globalRoot = getGlobalRoot(env);
  } catch {
    // An invalid thonnas home override must not break project detection; fall back to the OS home
    globalRoot = os.homedir();
  }
  return normalizeForCompare(dir) === normalizeForCompare(globalRoot);
}

// @intent Resolve the global thonnas home dir (<globalRoot>/.thonnas)
export function getGlobalThonnasDir(env: NodeJS.ProcessEnv = process.env): string {
  return path.join(getGlobalRoot(env), THONNAS_DIR_NAME);
}

// @intent Resolve the global lib install dir (<globalRoot>/.thonnas/libs)
export function getGlobalLibsDir(env: NodeJS.ProcessEnv = process.env): string {
  return getLibsDir(getGlobalRoot(env));
}

// @intent Refuse global operations in tests unless the global root is redirected to a temp dir
export function assertGlobalRootIsolatedInTests(env: NodeJS.ProcessEnv = process.env): void {
  if (env.NODE_ENV === 'test' && !env[GLOBAL_HOME_ENV]?.trim() && !hasThonnasHomeOverride(env)) {
    throw new Error(
      `Refusing to touch the real home directory under NODE_ENV=test. Set ${GLOBAL_HOME_ENV} to a temp directory.`,
    );
  }
}

