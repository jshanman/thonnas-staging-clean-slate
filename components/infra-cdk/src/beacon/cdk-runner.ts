import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { buildCdkCommandArgs } from '../bin/cdk-command-args';
import type { BeaconAppConfig } from './app';
import { BEACON_SECRET_ENV } from './names';

// @intent Real `cdk deploy` of the beacon's own app only. The secret env var is stripped from the child environment.

export function buildBeaconCdkArgs(stackName: string, outDir: string, projectRoot: string): string[] {
  const appMain = path.resolve(__dirname, 'app-main.js').replace(/\\/g, '/');
  const appArg = process.platform === 'win32' ? `"node ${appMain}"` : `node ${appMain}`;
  return buildCdkCommandArgs({
    command: 'deploy',
    appArg,
    projectRootForContext: path.resolve(projectRoot).replace(/\\/g, '/'),
    outDir,
    extraArgs: ['--require-approval', 'never', '--exclusively'],
    deployStackNames: [stackName],
  });
}

export function beaconChildEnv(base: NodeJS.ProcessEnv, config: BeaconAppConfig, outDir: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...base, THONNAS_BEACON_APP_CONFIG: JSON.stringify(config), CDK_OUTDIR: outDir };
  delete env[BEACON_SECRET_ENV];
  return env;
}

export async function runBeaconCdkDeploy(args: {
  config: BeaconAppConfig;
  stackName: string;
  outDir: string;
  projectRoot: string;
}): Promise<void> {
  await fs.mkdir(args.outDir, { recursive: true });
  const cdkArgs = buildBeaconCdkArgs(args.stackName, args.outDir, args.projectRoot);
  const npxCmd = process.platform === 'win32' ? 'npx.cmd' : 'npx';
  await new Promise<void>((resolve, reject) => {
    const child = spawn(npxCmd, ['aws-cdk', ...cdkArgs], {
      cwd: path.join(args.projectRoot, 'components', 'infra-cdk'),
      stdio: 'inherit',
      shell: process.platform === 'win32',
      env: beaconChildEnv(process.env, args.config, args.outDir),
    });
    child.on('error', reject);
    child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`aws-cdk deploy (beacon) exited with code ${code}`))));
  });
}

