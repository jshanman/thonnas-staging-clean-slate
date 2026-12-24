import { describe, expect, it } from '@jest/globals';
import { App } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { PlannedResource, ResolvedCloudComponent } from '../types';
import { SCHEDULED_JOB_ALIAS, ScheduledJobStack, scheduleName, scheduledJobFunctionName, scheduledJobTokenSecretName } from './scheduled-job-stack';

const env = { account: '123456789012', region: 'eu-west-1' };
const component: ResolvedCloudComponent = { id: 'staging-scheduled-jobs-aws', component: 'scheduled-jobs-aws', env: 'staging', strategy: 'infra.scheduled-job', construct: 'ScheduledJobs', scope: 'service', requires: [], metadata: {} };
const job = (name: string, cron = 'cron(0 4 2 * ? *)', timeoutSeconds = 600) => ({ name, cron, method: 'POST' as const, path: `/api/v1/internal/jobs/${name}`, body: {}, timeoutSeconds, description: `job ${name}` });
const planned = (props: Record<string, unknown> = {}): PlannedResource => ({
  id: 'scheduled-job-staging-scheduled-jobs-aws',
  kind: 'scheduledJob',
  env: 'staging',
  scope: 'service',
  component: 'scheduled-jobs-aws',
  props: { schedules: [job('revenue-close')], apiBaseUrl: 'https://api.staging.example.test', handlerPath: 'dist/index.js', ...props },
});
const synth = (props: Record<string, unknown> = {}) => {
  const stack = new ScheduledJobStack(new App(), 'StagingScheduledJobs', { env, component, resources: [planned(props)] });
  return { stack, template: Template.fromStack(stack) };
};

describe('ScheduledJobStack (FEAT-010 phase 5b)', () => {
  it('has one function named from env and component, on Node 22, with the api url and the secret NAME (never a value)', () => {
    const { template } = synth();
    template.resourceCountIs('AWS::Lambda::Function', 1);
    template.hasResourceProperties('AWS::Lambda::Function', {
      FunctionName: 'staging-scheduled-jobs-aws-jobs',
      Runtime: 'nodejs22.x',
      Handler: 'index.handler',
      Timeout: 660,
      Environment: { Variables: { API_BASE_URL: 'https://api.staging.example.test', TOKEN_SECRET_ID: 'thonnas/staging/scheduled-jobs-aws/service-token' } },
    });
    expect(scheduledJobFunctionName('staging', 'scheduled-jobs-aws')).toBe('staging-scheduled-jobs-aws-jobs');
    expect(scheduledJobTokenSecretName('staging', 'scheduled-jobs-aws')).toBe('thonnas/staging/scheduled-jobs-aws/service-token');
  });

  it('the placeholder body throws, so an unreleased function can never look like a month that closed', () => {
    const { template } = synth();
    const fn = Object.values(template.findResources('AWS::Lambda::Function'))[0] as { Properties: { Code: { ZipFile: string } } };
    expect(fn.Properties.Code.ZipFile).toContain('throw new Error');
    expect(fn.Properties.Code.ZipFile).not.toContain('statusCode');
  });

  it('creates one schedule per declaration: cron in UTC, no flexible window, no scheduler retries, the declared input, aimed at the alias', () => {
    const { template } = synth({ schedules: [job('revenue-close'), job('listing-poll', 'cron(0 */6 * * ? *)', 120)] });
    template.resourceCountIs('AWS::Scheduler::Schedule', 2);
    template.hasResourceProperties('AWS::Scheduler::Schedule', {
      Name: 'staging-scheduled-jobs-aws-revenue-close',
      ScheduleExpression: 'cron(0 4 2 * ? *)',
      ScheduleExpressionTimezone: 'UTC',
      FlexibleTimeWindow: { Mode: 'OFF' },
      State: 'ENABLED',
      Target: Match.objectLike({ RetryPolicy: { MaximumRetryAttempts: 0, MaximumEventAgeInSeconds: 3600 }, Input: JSON.stringify({ job: 'revenue-close', method: 'POST', path: '/api/v1/internal/jobs/revenue-close', body: {}, timeoutSeconds: 600 }) }),
    });
    template.hasResourceProperties('AWS::Scheduler::Schedule', { Name: 'staging-scheduled-jobs-aws-listing-poll', ScheduleExpression: 'cron(0 */6 * * ? *)' });
    expect(scheduleName('staging', 'scheduled-jobs-aws', 'Revenue Close!')).toBe('staging-scheduled-jobs-aws-revenue-close');
  });

  it('a failed run is one attempt: Lambda async retries are off and the event age is short', () => {
    const { template } = synth();
    template.hasResourceProperties('AWS::Lambda::EventInvokeConfig', { MaximumRetryAttempts: 0, MaximumEventAgeInSeconds: 3600, Qualifier: SCHEDULED_JOB_ALIAS });
  });

  it('least privilege: the scheduler may only invoke the alias, the function may only read its own token secret, and nothing uses *', () => {
    const { template } = synth();
    const policies = JSON.stringify(template.findResources('AWS::IAM::Policy')) + JSON.stringify(template.findResources('AWS::IAM::Role'));
    template.hasResourceProperties('AWS::IAM::Policy', {
      PolicyDocument: { Statement: Match.arrayWith([Match.objectLike({ Action: 'secretsmanager:GetSecretValue', Effect: 'Allow', Resource: Match.anyValue() })]) },
    });
    expect(policies).toContain('secret:thonnas/staging/scheduled-jobs-aws/service-token-??????');
    template.hasResourceProperties('AWS::IAM::Role', {
      AssumeRolePolicyDocument: { Statement: Match.arrayWith([Match.objectLike({ Principal: { Service: 'scheduler.amazonaws.com' } })]) },
      Policies: Match.arrayWith([Match.objectLike({ PolicyDocument: { Statement: [Match.objectLike({ Action: 'lambda:InvokeFunction' })] } })]),
    });
    expect(policies).not.toMatch(/"Resource":"\*"/);
    template.resourceCountIs('AWS::SecretsManager::Secret', 0);
  });

  it('has an alarm on function errors (missing data is not a breach) and an optional SNS action', () => {
    const plain = synth().template;
    plain.hasResourceProperties('AWS::CloudWatch::Alarm', { MetricName: 'Errors', Threshold: 1, ComparisonOperator: 'GreaterThanOrEqualToThreshold', TreatMissingData: 'notBreaching' });
    const withTopic = synth({ alarmTopicArn: 'arn:aws:sns:eu-west-1:123456789012:ops' }).template;
    withTopic.hasResourceProperties('AWS::CloudWatch::Alarm', { AlarmActions: ['arn:aws:sns:eu-west-1:123456789012:ops'] });
  });

  it('alarms Scheduler delivery failures too and trusts the scheduler service only for this account', () => {
    const { template } = synth();
    template.resourceCountIs('AWS::CloudWatch::Alarm', 2);
    template.hasResourceProperties('AWS::IAM::Role', { AssumeRolePolicyDocument: { Statement: Match.arrayWith([Match.objectLike({ Condition: { StringEquals: { 'aws:SourceAccount': '123456789012' } } })]) } });
    expect(Object.keys(template.findResources('AWS::Lambda::EventInvokeConfig'))).toHaveLength(1);
    const cfg = Object.values(template.findResources('AWS::Lambda::EventInvokeConfig'))[0] as { DependsOn?: string[] };
    expect((cfg.DependsOn ?? []).some((d) => d.startsWith('LiveAlias'))).toBe(true);
  });

  it('writes its own log group named after the function, and creates no network or secret', () => {
    const { template } = synth();
    template.hasResourceProperties('AWS::Logs::LogGroup', { LogGroupName: '/aws/lambda/staging-scheduled-jobs-aws-jobs' });
    for (const type of ['AWS::EC2::VPC', 'AWS::EC2::NatGateway', 'AWS::SecretsManager::Secret']) template.resourceCountIs(type, 0);
  });

  it('the timeout follows the longest schedule and never exceeds 900', () => {
    synth({ schedules: [job('a', undefined, 840)] }).template.hasResourceProperties('AWS::Lambda::Function', { Timeout: 900 });
    synth({ schedules: [job('a', undefined, 60)] }).template.hasResourceProperties('AWS::Lambda::Function', { Timeout: 120 });
  });

  it('refuses a stack without a planned resource', () => {
    expect(() => new ScheduledJobStack(new App(), 'X', { env, component, resources: [] })).toThrow(/no scheduledJob resource/);
  });
});

