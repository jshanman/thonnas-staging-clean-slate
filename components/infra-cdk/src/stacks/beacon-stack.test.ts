import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from '@jest/globals';
import { App } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { BeaconStack } from './beacon-stack';

const handlerDir = fs.mkdtempSync(path.join(os.tmpdir(), 'beacon-handler-test-'));
fs.writeFileSync(path.join(handlerDir, 'index.js'), 'exports.handler = async () => ({});');

const build = () => {
  const app = new App();
  const stack = new BeaconStack(app, 'ShopProductionBeacon', {
    project: 'shop',
    envName: 'production',
    probeStacks: ['ShopProductionApi', 'ShopProductionData'],
    handlerDir,
    env: { account: '123456789012', region: 'us-east-2' },
  });
  return Template.fromStack(stack);
};

describe('BeaconStack', () => {
  const t = build();
  const json = JSON.stringify(t.toJSON());

  it('has one Node 22 Lambda (128 MB, 15 s) and one daily schedule', () => {
    t.resourceCountIs('AWS::Lambda::Function', 1);
    t.hasResourceProperties('AWS::Lambda::Function', { Runtime: 'nodejs22.x', MemorySize: 128, Timeout: 15, Handler: 'index.handler' });
    t.resourceCountIs('AWS::Scheduler::Schedule', 1);
    t.hasResourceProperties('AWS::Scheduler::Schedule', { ScheduleExpression: 'rate(1 day)', FlexibleTimeWindow: { Mode: 'OFF' } });
  });

  it('has an explicit 14-day log group and DESTROY removal everywhere', () => {
    t.hasResourceProperties('AWS::Logs::LogGroup', { RetentionInDays: 14, LogGroupName: Match.stringLikeRegexp('^/aws/lambda/thonnas-beacon-') });
    for (const res of Object.values(t.toJSON().Resources as Record<string, { DeletionPolicy?: string }>)) {
      expect(['Retain', 'Snapshot', 'RetainExceptOnCreate']).not.toContain(res.DeletionPolicy);
    }
    t.hasResource('AWS::S3::Bucket', { DeletionPolicy: 'Delete' });
    t.hasResource('AWS::Logs::LogGroup', { DeletionPolicy: 'Delete' });
  });

  it('has a private SSE-S3 bucket and no auto-delete custom resource', () => {
    t.hasResourceProperties('AWS::S3::Bucket', {
      PublicAccessBlockConfiguration: { BlockPublicAcls: true, BlockPublicPolicy: true, IgnorePublicAcls: true, RestrictPublicBuckets: true },
      BucketEncryption: Match.objectLike({ ServerSideEncryptionConfiguration: Match.anyValue() }),
    });
    t.resourceCountIs('Custom::S3AutoDeleteObjects', 0);
  });

  it('has no VPC, NAT or EC2 resources', () => {
    expect(Object.values(t.toJSON().Resources as Record<string, { Type: string }>).map((r) => r.Type).filter((x) => x.startsWith('AWS::EC2::'))).toEqual([]);
  });

  it('grants exactly the four IAM permissions, scoped', () => {
    const roles = Object.values(t.toJSON().Resources as Record<string, { Type: string; Properties: any }>).filter((r) => r.Type === 'AWS::IAM::Role');
    const fnRole = roles.find((r) => r.Properties.AssumeRolePolicyDocument.Statement[0].Principal.Service === 'lambda.amazonaws.com')!;
    const statements = fnRole.Properties.Policies[0].PolicyDocument.Statement as Array<{ Action: string | string[]; Resource: unknown }>;
    const actions = statements.flatMap((s) => (Array.isArray(s.Action) ? s.Action : [s.Action])).sort();
    expect(actions).toEqual(['cloudformation:DescribeStacks', 'logs:CreateLogStream', 'logs:PutLogEvents', 's3:GetObject', 'ssm:GetParameter']);
    expect(statements[0].Resource).toEqual([
      'arn:aws:cloudformation:us-east-2:123456789012:stack/ShopProductionApi/*',
      'arn:aws:cloudformation:us-east-2:123456789012:stack/ShopProductionData/*',
    ]);
    expect(statements[1].Resource).toBe('arn:aws:ssm:us-east-2:123456789012:parameter/thonnas/shop/production/beacon/secret');
    expect(json).not.toContain('"Resource":"*"');
  });

  it('has only static non-secret config in the environment, no deployment data, no outputs', () => {
    t.hasResourceProperties('AWS::Lambda::Function', {
      Environment: { Variables: Match.objectLike({ BEACON_STATE_KEY: 'state.json', BEACON_PROBE_STACKS: 'ShopProductionApi,ShopProductionData', BEACON_SECRET_PARAM: '/thonnas/shop/production/beacon/secret' }) },
    });
    const vars = Object.keys(
      (Object.values(t.toJSON().Resources as Record<string, any>).find((r) => r.Type === 'AWS::Lambda::Function')!.Properties.Environment.Variables),
    ).sort();
    expect(vars).toEqual(['BEACON_PROBE_STACKS', 'BEACON_SECRET_PARAM', 'BEACON_STATE_BUCKET', 'BEACON_STATE_KEY']);
    for (const forbidden of ['DEPLOYMENT_ID', 'PROJECT_ID', 'REGISTRY', 'dep-1']) expect(json).not.toContain(forbidden);
    expect(t.toJSON().Outputs).toBeUndefined();
  });

  it('s3:GetObject is limited to the state object', () => {
    const roles = Object.values(t.toJSON().Resources as Record<string, any>).filter((r) => r.Type === 'AWS::IAM::Role');
    const statements = roles.flatMap((r) => r.Properties.Policies?.[0]?.PolicyDocument.Statement ?? []);
    const s3 = statements.find((s: any) => s.Action === 's3:GetObject');
    expect(JSON.stringify(s3.Resource)).toContain('/state.json');
    expect(JSON.stringify(s3.Resource)).not.toContain('/*');
  });

  it('schedule depends on the function, log group and role', () => {
    const sched = Object.values(t.toJSON().Resources as Record<string, { Type: string; DependsOn?: string[] }>).find((r) => r.Type === 'AWS::Scheduler::Schedule')!;
    expect(sched.DependsOn?.length).toBeGreaterThanOrEqual(3);
  });
});

