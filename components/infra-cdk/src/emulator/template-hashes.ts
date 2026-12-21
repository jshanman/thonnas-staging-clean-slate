// @intent Content hashes of the synthesized CloudFormation templates: the baseline that shows an emulator-only change leaves deployed templates identical (AC-6.2)
import { createHash } from 'node:crypto';
import { App } from 'aws-cdk-lib';
import { NetworkingStack } from '../stacks/networking-stack';
import { RdsStack } from '../stacks/rds-stack';
import { buildEnvProfile } from '../cdk/env-profiles';
import type { ResolvedCloudComponent } from '../types';
import { listFamilies, type FamilyContext } from './families';

export interface TemplateHashes {
  /** aws-cdk-lib version the hashes were taken with; a different version changes templates, so the baseline must be regenerated. */
  cdkLibVersion: string;
  /** `family:<family>/<stackId>` for every family's development templates, `deployed:<env>/<stackId>` for deployed-environment stacks. */
  hashes: Record<string, string>;
}

/** Fixed, fake values: the hashes must not depend on a running emulator or on the machine. */
const BASELINE_CONTEXT: FamilyContext = {
  region: 'us-east-1',
  rootDomain: 'example.com',
  hostedZoneId: 'Z0000000000000000000',
  certificateArn: 'arn:aws:acm:us-east-1:000000000000:certificate/00000000-0000-0000-0000-000000000000',
  certificateStatus: 'ISSUED',
  suffix: 'baseline',
};

const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex');

function hashApp(prefix: string, app: App, into: Record<string, string>): void {
  const assembly = app.synth();
  for (const stack of assembly.stacks) {
    into[`${prefix}/${stack.stackName}`] = sha256(JSON.stringify(stack.template));
  }
}

/** The RDS stack the way a deployed environment builds it (env staging: beta has no private subnets and RdsStack refuses it, a real-looking account), where emulator mode can never be on. */
function buildDeployedRdsApp(envName: string): App {
  const app = new App();
  const component: ResolvedCloudComponent = {
    id: `${envName}-emu-rds`,
    component: 'emu-rds',
    env: envName,
    strategy: 'relational',
    construct: 'RdsPostgresInstance',
    scope: 'service',
    requires: [],
    metadata: { extras: { engine: 'postgres' }, engine: 'postgres' },
  };
  const env = { account: '111111111111', region: 'us-east-1' };
  const profile = buildEnvProfile(envName, [component]);
  const networking = new NetworkingStack(app, 'DeployedRdsNet', { env, profile, maxAzs: 2 });
  new RdsStack(app, 'DeployedRds', { env, profile, networking, component, extras: {} });
  return app;
}

export function computeTemplateHashes(): TemplateHashes {
  const hashes: Record<string, string> = {};
  for (const family of listFamilies()) hashApp(`family:${family.name}`, family.build(BASELINE_CONTEXT), hashes);
  hashApp('deployed:staging', buildDeployedRdsApp('staging'), hashes);
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const cdkLibVersion = (require('aws-cdk-lib/package.json') as { version: string }).version;
  return { cdkLibVersion, hashes };
}

