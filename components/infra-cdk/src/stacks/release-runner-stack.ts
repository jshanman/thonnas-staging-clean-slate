import path from 'node:path';
import { Stack, StackProps } from 'aws-cdk-lib';
import { Construct } from 'constructs';
import { SecurityGroup } from 'aws-cdk-lib/aws-ec2';
import {
  ContainerImage,
  FargateTaskDefinition,
  LogDriver,
  OperatingSystemFamily,
} from 'aws-cdk-lib/aws-ecs';
import { DockerImageAsset } from 'aws-cdk-lib/aws-ecr-assets';
import { EnvProfile } from '../cdk/env-profiles';
import { NetworkingStack } from './networking-stack';
import { EcsSharedStack } from './ecs-shared-stack';
import { grantFargateExecutionRoleEcrPull, serviceLogGroup } from './ecs-service-stack';
import { buildServiceLogGroupName } from '../utils/path-helpers';

export interface ReleaseRunnerStackProps extends StackProps {
  profile: EnvProfile;
  networking: NetworkingStack;
  shared: EcsSharedStack;
}

// @intent Release-runner family name by convention -- release-time code (run-task-dispatcher.ts)
// resolves this same name, never a stored ARN, matching ecs-fargate.ts's resolve-by-convention
// style (wiringClusterName, serviceSecurityGroupExportName). Passing a bare family name to
// RunTask always resolves to that family's latest ACTIVE revision automatically.
export function releaseRunnerFamily(envKey: string): string {
  return `${envKey}-release-runner`;
}

// @intent Dedicated SG name, same naming convention as EcsServiceStack's own
// `${env}-${component}-ecs-sg` -- release-time code resolves this by EC2 `group-name` filter.
export function releaseRunnerSecurityGroupName(envKey: string): string {
  return `${envKey}-release-runner-ecs-sg`;
}

// @intent One shared, generic FargateTaskDefinition per project+env (Section 26.3) -- never a
// FargateService (RunTask is a one-shot dispatch, not a long-running service). The container's
// own CMD is never run for real; run-task-dispatcher.ts always overrides it at RunTask time with
// the actual releaseCommand/seedCommand/rollbackCommand string. Credentials reach this task via
// the SAME mechanism already injecting them into real app tasks (RelationalToEcsStack and
// friends) -- this stack's own SG is added as just another ecsPeers entry wherever those edges
// are instantiated (see cdk/runtime.ts), not duplicated here.
export class ReleaseRunnerStack extends Stack {
  public readonly taskDefinition: FargateTaskDefinition;

  public readonly serviceSecurityGroup: SecurityGroup;

  public readonly serviceSecurityGroupExportName: string;

  constructor(scope: Construct, id: string, props: ReleaseRunnerStackProps) {
    super(scope, id, props);

    if (!props.shared.cluster) {
      throw new Error('ECS cluster unavailable for the release runner (requires Fargate wiring).');
    }

    this.taskDefinition = new FargateTaskDefinition(this, 'TaskDefinition', {
      family: releaseRunnerFamily(props.profile.envKey),
      // @intent Bumped from 256/512 (Phase 3.5's original sizing, fine for a bare psql/db-migrate
      // dispatch) -- Phase 3.6's own `thonnas config resolve` step runs infra-cdk's own
      // `npm install && tsc` to regenerate config/secrets, which got OOM-killed ("Killed", no
      // other error) at 512MiB. Confirmed live.
      cpu: 1024,
      memoryLimitMiB: 2048,
      runtimePlatform: {
        operatingSystemFamily: OperatingSystemFamily.LINUX,
      },
    });
    grantFargateExecutionRoleEcrPull(this.taskDefinition);

    // @intent Build+push via the CDK-managed bootstrap asset ECR repo -- deliberate divergence
    // from this codebase's usual "pause image now, real image pushed at release time" pattern
    // (see ecs-service-stack.ts): the release-runner's image is a fixed utility image (thonnas
    // CLI + psql, generalized from dbt-postgres's own Dockerfile.init), not a per-project app
    // image that changes with each `thonnas release`. DockerImageAsset's build+push happens
    // automatically as part of `cdk deploy`, same as any other CDK asset.
    const image = new DockerImageAsset(this, 'ReleaseRunnerImage', {
      directory: path.join(__dirname, '..', '..', 'docker', 'release-runner'),
    });

    const logGroup = serviceLogGroup(
      this,
      'LogGroup',
      buildServiceLogGroupName(props.profile.stackPrefix, 'release-runner'),
    );

    this.taskDefinition.addContainer('ReleaseRunnerContainer', {
      containerName: 'release-runner',
      image: ContainerImage.fromDockerImageAsset(image),
      logging: LogDriver.awsLogs({
        streamPrefix: 'release-runner',
        logGroup,
      }),
      environment: {
        THONNAS_ENV: props.profile.envKey,
      },
    });

    this.serviceSecurityGroup = new SecurityGroup(this, 'ServiceSecurityGroup', {
      vpc: props.networking.vpc,
      allowAllOutbound: true,
      securityGroupName: releaseRunnerSecurityGroupName(props.profile.envKey),
    });
    this.serviceSecurityGroupExportName = `${this.stackName}-ServiceSg`;
    this.exportValue(this.serviceSecurityGroup.securityGroupId, {
      name: this.serviceSecurityGroupExportName,
    });
  }
}

