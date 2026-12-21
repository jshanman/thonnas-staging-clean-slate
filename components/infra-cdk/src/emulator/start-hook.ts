// @intent Decide what `thonnas start` does for infra-cdk when a project runs on the AWS Emulator: apply the stacks that create its resources
import path from 'node:path';
import {
  ENDPOINT_ENV_FILE_VAR,
  applySelectionToTarget,
  isEmulatorTargetRequested,
  type ProcessEnv,
  type ProjectConfig,
} from './emulator-config';

export const APPLY_STRATEGIES_VARIABLE = 'INFRA_CDK_EMULATOR_APPLY_STRATEGIES';
/** The strategies whose stacks create what queue-sns and its consumers need (topic, queues, DLQs, subscriptions). */
export const DEFAULT_APPLY_STRATEGIES = 'comms.events.pub-sub.sns';
/** Where the emulator's start script publishes its real port, CA and credentials. */
export const EMULATOR_ENDPOINT_ENV_RELATIVE = path.join('components', 'infra-aws-emulator', 'generated', 'runtime', 'endpoint.env');

export interface StartHookInput {
  env: string;
  processEnv: ProcessEnv;
  projectConfig?: ProjectConfig;
  projectRoot: string;
  fileExists: (file: string) => boolean;
}

export interface StartHookPlan {
  run: boolean;
  /** Why nothing runs, or what runs. */
  reason: string;
  /** Arguments for the provider's own `apply` command. */
  args: string[];
  /** Environment to add for the child process. */
  env: Record<string, string>;
  strategies: string;
}

// @intent Never apply unless the emulator is requested (selection or explicit target) for env development: otherwise apply would target real AWS
export function planStartHook(input: StartHookInput): StartHookPlan {
  const skip = (reason: string): StartHookPlan => ({ run: false, reason, args: [], env: {}, strategies: '' });
  if (input.env.trim().toLowerCase() !== 'development') {
    return skip(`env "${input.env}" is not development`);
  }
  // Decide on a copy: applySelectionToTarget writes INFRA_CDK_TARGET into the environment it is given.
  const probe: ProcessEnv = { ...input.processEnv };
  applySelectionToTarget(input.env, probe, input.projectConfig);
  if (!isEmulatorTargetRequested(input.env, probe)) {
    return skip('the AWS Emulator is not the selected emulator (INFRA_CDK_AWS_EMULATOR)');
  }
  const strategies = (input.processEnv[APPLY_STRATEGIES_VARIABLE] ?? '').trim() || DEFAULT_APPLY_STRATEGIES;
  const env: Record<string, string> = {};
  const endpointEnv = path.join(input.projectRoot, EMULATOR_ENDPOINT_ENV_RELATIVE);
  if (!(input.processEnv[ENDPOINT_ENV_FILE_VAR] ?? '').trim() && input.fileExists(endpointEnv)) {
    env[ENDPOINT_ENV_FILE_VAR] = endpointEnv;
  }
  return {
    run: true,
    reason: `applying strategies ${strategies} on the AWS Emulator`,
    args: ['apply', '--env', input.env, '--project-root', input.projectRoot, '--strategies', strategies],
    env,
    strategies,
  };
}

