/**
 * Standard THONNAS_* environment variables for CLI-spawned script subprocesses
 * (run, start, stop, build, setup, infra providers, config infra derivations, etc.).
 */

import { UpdateNotifier } from './update-notifier';
import { resolveThonnasProjectName } from '../config/utils/project-config';

export interface ThonnasScriptChildEnvOptions {
  /** Used for project/config.json THONNAS_PROJECT_NAME lookup (defaults to THONNAS_ENV or development) */
  configEnv?: string;
}

/** @intent Resolve THONNAS_PROJECT_ROOT, THONNAS_CLI_VERSION, and optional THONNAS_PROJECT_NAME */
export async function buildThonnasScriptChildEnv(
  projectRoot: string,
  options?: ThonnasScriptChildEnvOptions,
): Promise<{
  THONNAS_PROJECT_ROOT: string;
  THONNAS_CLI_VERSION: string;
  THONNAS_PROJECT_NAME?: string;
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
  } = {
    THONNAS_PROJECT_ROOT: projectRoot,
    THONNAS_CLI_VERSION: cliVersion,
  };
  if (projectName) {
    base.THONNAS_PROJECT_NAME = projectName;
  }
  return base;
}

/** @intent Merge process.env with standard Thonnas script vars for spawn/exec */
export async function mergeThonnasScriptChildEnv(
  projectRoot: string,
  options?: ThonnasScriptChildEnvOptions,
): Promise<NodeJS.ProcessEnv> {
  const extra = await buildThonnasScriptChildEnv(projectRoot, options);
  return { ...process.env, ...extra };
}

