import { Duration, RemovalPolicy, Stack, StackProps, Tags } from 'aws-cdk-lib';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as scheduler from 'aws-cdk-lib/aws-scheduler';
import { Construct } from 'constructs';
import {
  STATE_KEY,
  beaconBucketName,
  beaconFunctionName,
  beaconLogGroupName,
  beaconSecretParameterName,
} from '../beacon/names';

// @intent FEAT-010 (US-10): the "thonnas-beacon" strategy on AWS. One tiny Lambda, a daily EventBridge Scheduler schedule, its log
// group and a state bucket. Built from its own minimal CDK app (never part of runtime.ts / planner rows), production only.
// No VPC/NAT/EC2, everything DESTROY, and NO secret: the Lambda reads it from SSM at run time.

export interface BeaconStackProps extends StackProps {
  /** Project name used in resource and parameter names. */
  project: string;
  envName: string;
  /** Exact CloudFormation stack names to probe (never the beacon itself). */
  probeStacks: string[];
  /** Directory holding the bundled handler (index.js). */
  handlerDir: string;
  /** Concrete account and region (needed to scope the IAM resources). */
  env: { account: string; region: string };
}

export class BeaconStack extends Stack {
  readonly functionName: string;
  readonly bucketName: string;
  readonly secretParameterName: string;

  constructor(scope: Construct, id: string, props: BeaconStackProps) {
    super(scope, id, props);
    const { account, region } = props.env;
    const fnName = beaconFunctionName(props.project, props.envName);
    this.functionName = fnName;
    this.secretParameterName = beaconSecretParameterName(props.project, props.envName);
    this.bucketName = beaconBucketName(props.project, props.envName, account, region);

    const bucket = new s3.Bucket(this, 'StateBucket', {
      bucketName: this.bucketName,
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      removalPolicy: RemovalPolicy.DESTROY,
      autoDeleteObjects: false,
    });

    const logGroup = new logs.LogGroup(this, 'LogGroup', {
      logGroupName: beaconLogGroupName(props.project, props.envName),
      retention: logs.RetentionDays.TWO_WEEKS,
      removalPolicy: RemovalPolicy.DESTROY,
    });

    const stackArns = props.probeStacks.map((name) => `arn:aws:cloudformation:${region}:${account}:stack/${name}/*`);
    const role = new iam.Role(this, 'FunctionRole', {
      assumedBy: new iam.ServicePrincipal('lambda.amazonaws.com'),
      inlinePolicies: {
        beacon: new iam.PolicyDocument({
          statements: [
            new iam.PolicyStatement({ actions: ['cloudformation:DescribeStacks'], resources: stackArns }),
            new iam.PolicyStatement({
              actions: ['ssm:GetParameter'],
              resources: [`arn:aws:ssm:${region}:${account}:parameter${this.secretParameterName}`],
            }),
            new iam.PolicyStatement({ actions: ['s3:GetObject'], resources: [bucket.arnForObjects(STATE_KEY)] }),
            new iam.PolicyStatement({
              actions: ['logs:CreateLogStream', 'logs:PutLogEvents'],
              resources: [logGroup.logGroupArn, `${logGroup.logGroupArn}:*`],
            }),
          ],
        }),
      },
    });

    const fn = new lambda.Function(this, 'Function', {
      functionName: fnName,
      runtime: lambda.Runtime.NODEJS_22_X,
      handler: 'index.handler',
      code: lambda.Code.fromAsset(props.handlerDir),
      memorySize: 128,
      timeout: Duration.seconds(15),
      role,
      logGroup,
      environment: {
        BEACON_STATE_BUCKET: bucket.bucketName,
        BEACON_STATE_KEY: STATE_KEY,
        BEACON_PROBE_STACKS: props.probeStacks.join(','),
        BEACON_SECRET_PARAM: this.secretParameterName,
      },
    });

    const schedulerRole = new iam.Role(this, 'SchedulerRole', {
      assumedBy: new iam.ServicePrincipal('scheduler.amazonaws.com'),
      inlinePolicies: {
        invoke: new iam.PolicyDocument({
          statements: [new iam.PolicyStatement({ actions: ['lambda:InvokeFunction'], resources: [fn.functionArn] })],
        }),
      },
    });

    const schedule = new scheduler.CfnSchedule(this, 'DailySchedule', {
      scheduleExpression: 'rate(1 day)',
      flexibleTimeWindow: { mode: 'OFF' },
      state: 'ENABLED',
      target: { arn: fn.functionArn, roleArn: schedulerRole.roleArn },
    });
    schedule.node.addDependency(fn, logGroup, schedulerRole);

    Tags.of(this).add('thonnas:component', 'thonnas-beacon');
  }
}

