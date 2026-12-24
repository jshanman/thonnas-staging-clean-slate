// @usecase InfraCdk@1.0.0
// @intent FEAT-010 phase 5b (US-14): the `infra.scheduled-job` strategy on AWS. ONE Lambda per declaring component (a placeholder that FAILS until the first release publishes the real body through the
// lambda-alias binding), the alias `live`, one EventBridge Scheduler schedule per declared job (cron, UTC), a scheduler role that may only invoke the alias, a log group and an alarm on function errors.
// No VPC, no NAT, no secret resource: the service token lives in a Secrets Manager secret the OPERATOR creates (`scheduledJobTokenSecretName`), read at each run; the stack only grants read on that one secret.
import { CfnOutput, Duration, RemovalPolicy, Stack, StackProps } from 'aws-cdk-lib';
import * as cloudwatch from 'aws-cdk-lib/aws-cloudwatch';
import * as cwActions from 'aws-cdk-lib/aws-cloudwatch-actions';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as scheduler from 'aws-cdk-lib/aws-scheduler';
import * as sns from 'aws-cdk-lib/aws-sns';
import { Construct } from 'constructs';
import { boundedName } from '../cdk/env-profiles';
import { PlannedResource, ResolvedCloudComponent } from '../types';

export const SCHEDULED_JOB_ALIAS = 'live';

export interface ScheduledJobDefinition {
  name: string;
  description?: string;
  /** EventBridge Scheduler cron, six fields: cron(min hour day-of-month month day-of-week year), evaluated in UTC */
  cron: string;
  method: 'POST';
  path: string;
  body?: Record<string, unknown>;
  timeoutSeconds: number;
}

export interface ScheduledJobStackProps extends StackProps {
  component: ResolvedCloudComponent;
  resources: PlannedResource[];
  /** Per-deployment name prefix (`{env}` or `{env}-{slug}`); defaults to the component's env. */
  nameKey?: string;
}

/** One function per component, so the stack and the release binding derive the same name. */
export function scheduledJobFunctionName(env: string, component: string): string {
  return boundedName(`${env}-${component}-jobs`, 64);
}

/** The Secrets Manager secret that holds the service token. Created once by the operator; the stack never creates or changes it. */
export function scheduledJobTokenSecretName(env: string, component: string): string {
  return `thonnas/${env}/${component}/service-token`;
}

const slug = (value: string): string => value.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '');

export function scheduleName(env: string, component: string, job: string): string {
  return boundedName(`${env}-${component}-${slug(job)}`, 64);
}

export class ScheduledJobStack extends Stack {
  readonly functionName: string;
  readonly tokenSecretName: string;

  constructor(scope: Construct, id: string, props: ScheduledJobStackProps) {
    super(scope, id, props);
    const { component, resources } = props;
    const resource = resources.find((r) => r.kind === 'scheduledJob');
    if (!resource?.props) throw new Error(`ScheduledJobStack ${id}: no scheduledJob resource was planned`);
    const schedules = resource.props.schedules as ScheduledJobDefinition[];
    const apiBaseUrl = resource.props.apiBaseUrl as string;
    const alarmTopicArn = resource.props.alarmTopicArn as string | undefined;

    const nameKey = props.nameKey ?? component.env;
    this.functionName = scheduledJobFunctionName(nameKey, component.component);
    this.tokenSecretName = scheduledJobTokenSecretName(component.env, component.component);
    const timeout = Math.min(900, Math.max(...schedules.map((s) => s.timeoutSeconds)) + 60);

    const logGroup = new logs.LogGroup(this, 'LogGroup', {
      logGroupName: `/aws/lambda/${this.functionName}`,
      retention: logs.RetentionDays.ONE_MONTH,
      removalPolicy: RemovalPolicy.DESTROY,
    });

    // @intent Placeholder only: it THROWS, so an unreleased function can never look like a month that closed
    const fn = new lambda.Function(this, 'JobsHandler', {
      functionName: this.functionName,
      runtime: lambda.Runtime.NODEJS_22_X,
      handler: 'index.handler',
      timeout: Duration.seconds(timeout),
      memorySize: 256,
      logGroup,
      environment: { API_BASE_URL: apiBaseUrl, TOKEN_SECRET_ID: this.tokenSecretName },
      code: lambda.Code.fromInline("exports.handler = async () => { throw new Error('scheduled-job handler has not been released yet: run thonnas release'); };"),
    });
    // exactly this one secret (the ARN has a random suffix, so the name is matched with six wildcard characters)
    fn.addToRolePolicy(
      new iam.PolicyStatement({
        actions: ['secretsmanager:GetSecretValue'],
        resources: [`arn:${this.partition}:secretsmanager:${this.region}:${this.account}:secret:${this.tokenSecretName}-??????`],
      }),
    );

    const alias = new lambda.Alias(this, 'LiveAlias', { aliasName: SCHEDULED_JOB_ALIAS, version: fn.currentVersion });
    // @intent A failed month is ONE attempt: the Scheduler target is asynchronous, so Lambda's own async retries would start the close again. The alarm tells the operator; the idempotent re-POST is the retry.
    const noRetry = new lambda.EventInvokeConfig(this, 'NoAsyncRetry', { function: fn, qualifier: SCHEDULED_JOB_ALIAS, retryAttempts: 0, maxEventAge: Duration.hours(1) });
    noRetry.node.addDependency(alias); // the qualifier is a plain string, so CDK would not order it after the alias

    const schedulerRole = new iam.Role(this, 'SchedulerRole', {
      assumedBy: new iam.ServicePrincipal('scheduler.amazonaws.com', { conditions: { StringEquals: { 'aws:SourceAccount': this.account } } }),
      inlinePolicies: {
        invoke: new iam.PolicyDocument({ statements: [new iam.PolicyStatement({ actions: ['lambda:InvokeFunction'], resources: [alias.functionArn] })] }),
      },
    });

    schedules.forEach((job, index) => {
      new scheduler.CfnSchedule(this, `Schedule${index}`, {
        name: scheduleName(nameKey, component.component, job.name),
        description: job.description?.slice(0, 512),
        scheduleExpression: job.cron,
        scheduleExpressionTimezone: 'UTC',
        flexibleTimeWindow: { mode: 'OFF' },
        state: 'ENABLED',
        target: {
          arn: alias.functionArn,
          roleArn: schedulerRole.roleArn,
          input: JSON.stringify({ job: job.name, method: job.method, path: job.path, body: job.body ?? {}, timeoutSeconds: job.timeoutSeconds }),
          retryPolicy: { maximumRetryAttempts: 0, maximumEventAgeInSeconds: 3600 },
        },
      });
    });

    const alarm = new cloudwatch.Alarm(this, 'ErrorsAlarm', {
      alarmName: `${this.functionName}-errors`,
      alarmDescription: 'A scheduled job failed or could not start (for example the service token was refused). Check the log group, replace the token if needed, then run the job again by hand.',
      metric: fn.metricErrors({ period: Duration.minutes(5), statistic: 'Sum' }),
      threshold: 1,
      evaluationPeriods: 1,
      comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
      treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
    });
    // Scheduler could not invoke the function at all (role/alias problem, throttling): no Lambda error exists then, so the Errors alarm stays green
    const deliveryAlarm = new cloudwatch.Alarm(this, 'DeliveryAlarm', {
      alarmName: `${this.functionName}-delivery`,
      alarmDescription: 'EventBridge Scheduler failed to invoke the scheduled-job function or dropped an invocation.',
      metric: new cloudwatch.MathExpression({
        expression: 'e + d',
        period: Duration.minutes(5),
        usingMetrics: {
          e: new cloudwatch.Metric({ namespace: 'AWS/Scheduler', metricName: 'TargetErrorCount', statistic: 'Sum', period: Duration.minutes(5) }),
          d: new cloudwatch.Metric({ namespace: 'AWS/Scheduler', metricName: 'InvocationDroppedCount', statistic: 'Sum', period: Duration.minutes(5) }),
        },
      }),
      threshold: 1,
      evaluationPeriods: 1,
      comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
      treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
    });
    if (alarmTopicArn) {
      const topic = sns.Topic.fromTopicArn(this, 'AlarmTopic', alarmTopicArn);
      alarm.addAlarmAction(new cwActions.SnsAction(topic));
      deliveryAlarm.addAlarmAction(new cwActions.SnsAction(topic));
    }

    new CfnOutput(this, 'FunctionName', { value: fn.functionName });
    new CfnOutput(this, 'FunctionAlias', { value: alias.aliasName });
    new CfnOutput(this, 'TokenSecretName', { value: this.tokenSecretName });
  }
}

