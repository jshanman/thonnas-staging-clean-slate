import path from 'node:path';
import { App } from 'aws-cdk-lib';
import { BeaconStack } from '../stacks/beacon-stack';
import { beaconStackName } from './names';

// @intent FEAT-010 (review B1): the beacon's own minimal CDK app. Non-secret config only (the secret lives in SSM).

export interface BeaconAppConfig {
  project: string;
  env: string;
  probeStacks: string[];
  account: string;
  region: string;
  handlerDir?: string;
}

export const defaultHandlerDir = (): string => path.resolve(__dirname, '..', 'beacon-handler');

export function createBeaconApp(config: BeaconAppConfig, outdir?: string): { app: App; stack: BeaconStack; stackName: string } {
  const app = new App({ outdir, analyticsReporting: false });
  const stackName = beaconStackName(config.project, config.env);
  const stack = new BeaconStack(app, stackName, {
    stackName,
    project: config.project,
    envName: config.env,
    probeStacks: config.probeStacks,
    handlerDir: config.handlerDir ?? defaultHandlerDir(),
    env: { account: config.account, region: config.region },
  });
  return { app, stack, stackName };
}

