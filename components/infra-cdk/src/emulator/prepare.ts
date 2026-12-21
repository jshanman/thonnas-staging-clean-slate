// @intent Shared emulator preflight for the provider CLI and the deploy-matrix runner
import { spawnSync } from 'node:child_process';
import {
  RELAUNCH_MARKER_VAR,
  applyEmulatorEnv,
  buildEmulatorEnv,
  applySelectionToTarget,
  isEmulatorTargetRequested,
  loadEmulatorEnvFile,
  loadProjectConfig,
  needsRelaunch,
  readEmulatorSettings,
  type EmulatorSettings,
} from './emulator-config';
import { assertEmulatorIdentity, type CallerIdentity } from './identity-guard';

export interface PreparedEmulatorTarget {
  settings: EmulatorSettings;
  identity: CallerIdentity;
}

export interface PrepareDeps {
  log?: (message: string) => void;
  /** Replaced in tests; relaunches the current command and returns its exit status. */
  relaunch?: (env: NodeJS.ProcessEnv) => number;
  guard?: typeof assertEmulatorIdentity;
  /** Project root, to read the emulator selection from project/config.json. */
  projectRoot?: string;
}

// @intent Re-run the current command with the emulator environment so Node trusts the emulator CA
const relaunchCurrentCommand = (env: NodeJS.ProcessEnv): number => {
  // execArgv keeps flags such as --require or --max-old-space-size that the parent was started with
  const result = spawnSync(process.execPath, [...process.execArgv, ...process.argv.slice(1)], { stdio: 'inherit', env });
  if (result.error) throw result.error;
  return result.status ?? 1;
};

/**
 * Redirect every AWS call to the local emulator when it was requested (opt-in, env development).
 * Node reads NODE_EXTRA_CA_CERTS only at process start, so a process started without it
 * relaunches itself once under the emulator environment and exits with the child's status.
 * Returns undefined when emulator mode was not requested.
 */
export async function prepareEmulatorTarget(
  env: string,
  regionOption: string | undefined,
  deps: PrepareDeps = {},
): Promise<PreparedEmulatorTarget | undefined> {
  const log = deps.log ?? ((message: string) => console.log(message));
  // @intent The project's emulator selection feeds the opt-in switch before anything else decides
  applySelectionToTarget(env, process.env, loadProjectConfig(deps.projectRoot));
  if (!isEmulatorTargetRequested(env, process.env)) return undefined;

  const settings = readEmulatorSettings(process.env, { region: regionOption });
  const plan = buildEmulatorEnv(settings);

  if (needsRelaunch(process.env, plan)) {
    const childEnv = loadEmulatorEnvFile(process.env);
    applyEmulatorEnv(childEnv, plan);
    childEnv[RELAUNCH_MARKER_VAR] = '1';
    const status = (deps.relaunch ?? relaunchCurrentCommand)(childEnv as NodeJS.ProcessEnv);
    process.exit(status);
  }

  const removed = applyEmulatorEnv(process.env, plan);
  log(`[emulator] Targeting the AWS Emulator at ${settings.endpoint} (region ${settings.region}); real AWS is not contacted.`);
  if (removed.length > 0) {
    log(`[emulator] Ignoring AWS credential settings in the environment: ${removed.join(', ')}`);
  }
  const identity = await (deps.guard ?? assertEmulatorIdentity)(settings);
  log(`[emulator] Verified identity ${identity.Account} ${identity.Arn}`);
  return { settings, identity };
}

