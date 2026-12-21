import { beforeEach, describe, expect, it } from '@jest/globals';
import { App } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { buildEnvProfile } from '../cdk/env-profiles';
import { createCdkApp } from '../cdk/runtime';
import { getRegisteredPostApplyHooks, resetPostApplyHooksForTest } from '../cdk/post-apply-hooks';
import { NetworkingStack } from './networking-stack';
import { RdsStack, RDS_DELETION_PROTECTION_OUTPUT_KEY } from './rds-stack';
import { DependencyGraph, ResolvedCloudComponent } from '../types';

const env = { account: '123456789012', region: 'us-east-1' };

const fixtureDb = (overrides?: Partial<ResolvedCloudComponent>): ResolvedCloudComponent => ({
  id: 'staging-fixture-db-database',
  component: 'fixture-db',
  env: 'staging',
  strategy: 'database',
  construct: 'RdsPostgresInstance',
  scope: 'service',
  requires: [],
  metadata: {
    extras: { engine: 'postgres', peerSecurityGroupIds: ['sg-0123456789abcdef0'] },
    engine: 'postgres',
  },
  ...overrides,
});

const emptyGraph = (): DependencyGraph => ({ environment: 'staging', nodes: [], edges: [] });

const hasOpen5432 = (template: Template): boolean => {
  const sgs = template.findResources('AWS::EC2::SecurityGroup');
  return Object.values(sgs).some((resource) => {
    const ingress = (resource as { Properties?: { SecurityGroupIngress?: Array<Record<string, unknown>> } }).Properties
      ?.SecurityGroupIngress;
    if (!Array.isArray(ingress)) return false;
    return ingress.some((rule) => {
      const cidr = rule.CidrIp;
      const from = Number(rule.FromPort);
      const to = Number(rule.ToPort);
      const covers5432 = (!Number.isFinite(from) && !Number.isFinite(to)) || (from <= 5432 && to >= 5432);
      return covers5432 && (cidr === '0.0.0.0/0' || cidr === '::/0');
    });
  });
};

describe('RdsStack', () => {
  beforeEach(() => {
    resetPostApplyHooksForTest();
  });

  it('synthesizes instance, secret, and SG on private subnets without an app build', () => {
    const app = new App();
    const profile = buildEnvProfile('staging', []);
    const networking = new NetworkingStack(app, 'Net', { env, profile, maxAzs: 2 });
    const stack = new RdsStack(app, 'Rds', {
      env,
      profile,
      networking,
      component: fixtureDb(),
      extras: { secretName: 'staging/fixture-db/custom', peerSecurityGroupIds: ['sg-0123456789abcdef0'] },
    });
    const template = Template.fromStack(stack);
    template.resourceCountIs('AWS::RDS::DBInstance', 1);
    template.hasResourceProperties('AWS::RDS::DBInstance', { PubliclyAccessible: false });
    expect(template.findResources('AWS::SecretsManager::Secret')).not.toEqual({});
    expect(template.findResources('AWS::EC2::SecurityGroup')).not.toEqual({});
    expect(template.findResources('AWS::RDS::DBSubnetGroup')).not.toEqual({});
    expect(hasOpen5432(template)).toBe(false);
    const secrets = template.findResources('AWS::SecretsManager::Secret');
    const names = Object.values(secrets).map(
      (resource) => (resource as { Properties?: { Name?: string } }).Properties?.Name,
    );
    expect(names).toContain('staging/fixture-db/custom');
  });

  it('throws when private subnets are missing', () => {
    const app = new App();
    const profile = buildEnvProfile('beta', []);
    const networking = new NetworkingStack(app, 'NetBeta', { env, profile, maxAzs: 2 });
    expect(
      () =>
        new RdsStack(app, 'RdsBeta', {
          env,
          profile,
          networking,
          component: { ...fixtureDb(), env: 'beta' },
        }),
    ).toThrow(/private subnet/i);
  });

  it('rejects non-postgres engines', () => {
    const app = new App();
    const profile = buildEnvProfile('staging', []);
    const networking = new NetworkingStack(app, 'NetEngine', { env, profile, maxAzs: 2 });
    expect(
      () =>
        new RdsStack(app, 'RdsEngine', {
          env,
          profile,
          networking,
          component: fixtureDb(),
          extras: { engine: 'mysql' },
        }),
    ).toThrow(/engine: postgres/);
  });
});

describe('createCdkApp RDS wiring', () => {
  it('synthesizes RdsPostgresInstance with Networking', () => {
    const app = createCdkApp({
      env: 'staging',
      graph: emptyGraph(),
      resolution: { components: [fixtureDb()], resources: [] },
      imageTag: 'latest',
      accountId: env.account,
      region: env.region,
    });
    const stack = app.node.findAll().find((node) => node instanceof RdsStack) as RdsStack | undefined;
    expect(stack).toBeDefined();
    const template = Template.fromStack(stack!);
    template.resourceCountIs('AWS::RDS::DBInstance', 1);
  });

  it('uses metadata.extras secretName and peer SGs without a separate extras constructor arg', () => {
    const app = createCdkApp({
      env: 'staging',
      graph: emptyGraph(),
      resolution: {
        components: [
          fixtureDb({
            metadata: {
              extras: {
                engine: 'postgres',
                secretName: 'staging/fixture-db/from-extras',
                peerSecurityGroupIds: ['sg-0123456789abcdef0'],
              },
              engine: 'postgres',
            },
          }),
        ],
        resources: [],
      },
      imageTag: 'latest',
      accountId: env.account,
      region: env.region,
    });
    const stack = app.node.findAll().find((node) => node instanceof RdsStack) as RdsStack | undefined;
    expect(stack).toBeDefined();
    const template = Template.fromStack(stack!);
    const secrets = template.findResources('AWS::SecretsManager::Secret');
    const names = Object.values(secrets).map(
      (resource) => (resource as { Properties?: { Name?: string } }).Properties?.Name,
    );
    expect(names).toContain('staging/fixture-db/from-extras');
    const inlineIngress = Object.values(template.findResources('AWS::EC2::SecurityGroup')).flatMap(
      (resource) =>
        (resource as { Properties?: { SecurityGroupIngress?: Array<Record<string, unknown>> } }).Properties
          ?.SecurityGroupIngress ?? [],
    );
    const separateIngress = Object.values(template.findResources('AWS::EC2::SecurityGroupIngress')).map(
      (resource) => (resource as { Properties?: Record<string, unknown> }).Properties ?? {},
    );
    const ingress = [...inlineIngress, ...separateIngress];
    expect(ingress).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          FromPort: 5432,
          ToPort: 5432,
          SourceSecurityGroupId: 'sg-0123456789abcdef0',
        }),
      ]),
    );
  });

  it('applies standard backup and multi-AZ, but never sets DeletionProtection in the template', () => {
    const app = new App();
    const profile = buildEnvProfile('staging', []);
    const networking = new NetworkingStack(app, 'NetStd', { env, profile, maxAzs: 2 });
    const stack = new RdsStack(app, 'RdsStd', {
      env,
      profile,
      networking,
      component: fixtureDb({
        metadata: { extras: { engine: 'postgres', reliability: 'standard' }, engine: 'postgres' },
      }),
    });
    const template = Template.fromStack(stack);
    // @intent DeletionProtection must stay false at the template level even when "protected" --
    // see rds-stack.ts's comment: a template-managed true would permanently lock a stack whose
    // very first deploy fails on a different resource. Real protection is a post-apply hook.
    template.hasResourceProperties('AWS::RDS::DBInstance', {
      DeletionProtection: false,
      MultiAZ: true,
      BackupRetentionPeriod: 7,
    });
  });

  it('defers deletion protection to a post-apply hook instead of setting it at synth time', () => {
    const app = new App();
    const profile = buildEnvProfile('staging', []);
    const networking = new NetworkingStack(app, 'NetProtectHook', { env, profile, maxAzs: 2 });
    const stack = new RdsStack(app, 'RdsProtectHook', {
      env,
      profile,
      networking,
      component: fixtureDb({
        metadata: { extras: { engine: 'postgres', reliability: 'standard' }, engine: 'postgres' },
      }),
    });
    const template = Template.fromStack(stack);
    template.hasOutput(RDS_DELETION_PROTECTION_OUTPUT_KEY, {});
    expect(getRegisteredPostApplyHooks()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          stackName: stack.stackName,
          type: 'enable-rds-deletion-protection',
          resourceIdOutputKey: RDS_DELETION_PROTECTION_OUTPUT_KEY,
        }),
      ]),
    );
  });

  it('leaves dev unprotected and single-AZ', () => {
    const app = new App();
    const profile = buildEnvProfile('staging', []);
    const networking = new NetworkingStack(app, 'NetDev', { env, profile, maxAzs: 2 });
    const stack = new RdsStack(app, 'RdsDev', {
      env,
      profile,
      networking,
      component: fixtureDb({
        metadata: { extras: { engine: 'postgres', reliability: 'dev' }, engine: 'postgres' },
      }),
    });
    const template = Template.fromStack(stack);
    template.hasResourceProperties('AWS::RDS::DBInstance', {
      DeletionProtection: false,
      MultiAZ: false,
    });
  });

  it('does not emit a DB instance for AuroraPostgresCluster', () => {
    expect(() =>
      createCdkApp({
        env: 'staging',
        graph: emptyGraph(),
        resolution: {
          components: [{ ...fixtureDb(), construct: 'AuroraPostgresCluster' }],
          resources: [],
        },
        imageTag: 'latest',
        accountId: env.account,
        region: env.region,
      }),
    ).toThrow(/AuroraPostgresCluster is not implemented/);
  });
});



describe('RdsStack emulator workaround (FEAT-001, US-6)', () => {
  const build = (emulatorPlainPassword?: boolean) => {
    const app = new App();
    const profile = buildEnvProfile('staging', []);
    const networking = new NetworkingStack(app, 'NetEmu', { env, profile, maxAzs: 2 });
    const stack = new RdsStack(app, 'RdsEmu', {
      env,
      profile,
      networking,
      component: fixtureDb(),
      ...(emulatorPlainPassword === undefined ? {} : { emulatorPlainPassword }),
    });
    return Template.fromStack(stack);
  };

  it('by default the password is the generated-secret dynamic reference and the instance carries its secret (unchanged)', () => {
    const template = build();
    const db = Object.values(template.findResources('AWS::RDS::DBInstance'))[0] as { Properties: { MasterUserPassword: unknown } };
    expect(JSON.stringify(db.Properties.MasterUserPassword)).toContain('resolve:secretsmanager');
    expect(Object.keys(template.findResources('AWS::SecretsManager::Secret'))).toHaveLength(1);
  });

  it('an explicit false is the same template as leaving the property out', () => {
    expect(JSON.stringify(build(false).toJSON())).toBe(JSON.stringify(build().toJSON()));
  });

  it('with the workaround the password is plain, deterministic and valid for the emulator, and the secret holds the same value', () => {
    const first = build(true);
    const db = Object.values(first.findResources('AWS::RDS::DBInstance'))[0] as { Properties: { MasterUserPassword: string } };
    const password = db.Properties.MasterUserPassword;
    expect(typeof password).toBe('string');
    expect(password).toMatch(/^[0-9a-f]{32}$/);
    expect(JSON.stringify(first.toJSON())).not.toContain('resolve:secretsmanager');
    const secrets = Object.values(first.findResources('AWS::SecretsManager::Secret')) as Array<{ Properties: { SecretString: string; Name: string } }>;
    expect(secrets).toHaveLength(1);
    expect(JSON.parse(secrets[0].Properties.SecretString)).toMatchObject({ username: 'thonnas', password, engine: 'postgres' });
    // deterministic: a second synth gives the identical template, so a repeat deploy reports no changes
    expect(JSON.stringify(build(true).toJSON())).toBe(JSON.stringify(first.toJSON()));
  });
});

