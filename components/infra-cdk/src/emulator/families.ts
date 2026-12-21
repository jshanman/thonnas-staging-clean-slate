// @intent Map each stack family the emulator matrix deploys to infra-cdk's real stack classes
import { App } from 'aws-cdk-lib';
import { buildEnvProfile } from '../cdk/env-profiles';
import { DocDbStack } from '../stacks/docdb-stack';
import { EcsServiceStack } from '../stacks/ecs-service-stack';
import { EcsSharedStack } from '../stacks/ecs-shared-stack';
import { ComposeHostStack } from '../stacks/compose-host-stack';
import { EventsBusStack } from '../stacks/events-bus-stack';
import { NetworkingStack } from '../stacks/networking-stack';
import { RdsStack } from '../stacks/rds-stack';
import { RedisStack } from '../stacks/redis-stack';
import { StaticSiteStack } from '../stacks/static-site-stack';
import { StorageStack } from '../stacks/storage-stack';
import type { PlannedResource, ResolvedCloudComponent } from '../types';
import { EMULATOR_ACCOUNT_ID } from './emulator-config';

export const FAMILY_NAMES = ['network', 'ecs-alb', 'ecs-alb-dns', 'website', 'storage', 'events', 'docdb', 'redis', 'rds', 'compose-host'] as const;
export type FamilyName = (typeof FAMILY_NAMES)[number];

/** Prerequisites the runner creates in the emulator before deploying a family. */
export type FamilyNeed = 'hostedZone' | 'certificate';

export interface FamilyContext {
  region: string;
  /** Root domain used for hostnames; env development falls back to example.local in infra-cdk. */
  rootDomain: string;
  /** Real hosted zone id created in the emulator, when the family needs one. */
  hostedZoneId?: string;
  certificateArn?: string;
  certificateStatus?: string;
  /** Short unique suffix for globally unique names such as S3 buckets. */
  suffix: string;
}

export interface FamilySpec {
  name: FamilyName;
  description: string;
  /** Stack ids the family deploys (also the CloudFormation stack names). */
  stackIds: string[];
  /** False for families that are listed but not attempted unless explicitly requested. */
  attemptedByDefault: boolean;
  notAttemptedReason?: string;
  /** The flag that opts a not-attempted family in (--include-known-gaps opts in every one of them). */
  optInFlag?: '--include-rds' | '--include-known-gaps';
  /**
   * CloudFormation resource types that must exist after deploy. A stack that silently skips
   * resources (for example CloudFront while a certificate is not issued) must not count as a pass.
   */
  requiredResourceTypes: string[];
  needs: FamilyNeed[];
  /** True when the family's stacks create Secrets Manager secrets the matrix must confirm. */
  createsSecrets: boolean;
  build: (context: FamilyContext) => App;
}

const ENV_NAME = 'development';

const stackEnv = (context: FamilyContext) => ({ account: EMULATOR_ACCOUNT_ID, region: context.region });

// @intent Build a resolved component fixture without importing test files
const component = (
  construct: string,
  name: string,
  strategy: string,
  metadata: ResolvedCloudComponent['metadata'] = {},
): ResolvedCloudComponent => ({
  id: `${ENV_NAME}-${name}`,
  component: name,
  env: ENV_NAME,
  strategy,
  construct,
  scope: 'service',
  requires: [],
  metadata,
});

const planned = (kind: PlannedResource['kind'], name: string, props: Record<string, unknown>): PlannedResource => ({
  id: `${kind}-${name}`,
  kind,
  component: name,
  env: ENV_NAME,
  scope: 'service',
  props,
});

const network = (app: App, context: FamilyContext, stackId: string, components: ResolvedCloudComponent[] = []) => {
  const profile = buildEnvProfile(ENV_NAME, components);
  const networking = new NetworkingStack(app, stackId, { env: stackEnv(context), profile, maxAzs: 2 });
  return { profile, networking };
};

// @intent Build the ECS/ALB family, optionally with the Route 53 alias that needs the ALB hosted-zone attribute
const buildEcsAlb = (context: FamilyContext, options: { withDnsAlias: boolean; stackPrefix: string }): App => {
  const app = new App();
  // Distinct service name per variant so log groups and repositories never collide across families.
  const serviceName = options.withDnsAlias ? 'emu-dns' : 'emu-api';
  const api = component('ECSFargateService', serviceName, 'runtime', {
    runtimeType: 'ecs-fargate',
    ports: [3000],
    exposed: true,
    ...(options.withDnsAlias ? { hostname: `${ENV_NAME}.${serviceName}.${context.rootDomain}` } : {}),
    routing: 'alb',
    certificateArn: context.certificateArn,
    extras: {},
  });
  const { profile, networking } = network(app, context, `${options.stackPrefix}Net`, [api]);
  const shared = new EcsSharedStack(app, `${options.stackPrefix}Shared`, {
    env: stackEnv(context),
    profile,
    networking,
    enableAlb: true,
    certificateArn: context.certificateArn,
    ...(options.withDnsAlias ? { rootDomain: context.rootDomain } : {}),
  });
  new EcsServiceStack(app, `${options.stackPrefix}Service`, {
    env: stackEnv(context),
    profile,
    networking,
    shared,
    component: api,
    repositoryName: `emu-${context.suffix}/${serviceName}`,
    imageTag: 'latest',
  });
  return app;
};

const FAMILIES: FamilySpec[] = [
  {
    name: 'network',
    description: 'VPC and subnets (NetworkingStack)',
    stackIds: ['EmuNetwork'],
    attemptedByDefault: true,
    requiredResourceTypes: ['AWS::EC2::VPC', 'AWS::EC2::Subnet', 'AWS::EC2::InternetGateway'],
    needs: [],
    createsSecrets: false,
    build: (context) => {
      const app = new App();
      network(app, context, 'EmuNetwork');
      return app;
    },
  },
  {
    name: 'ecs-alb',
    description:
      'ECS cluster, ALB with HTTPS listener, Fargate service, ECR repository and log groups, without a DNS alias (EcsSharedStack, EcsServiceStack)',
    stackIds: ['EmuEcsAlbNet', 'EmuEcsAlbShared', 'EmuEcsAlbService'],
    attemptedByDefault: true,
    requiredResourceTypes: [
      'AWS::ECS::Cluster',
      'AWS::ECS::Service',
      'AWS::ElasticLoadBalancingV2::LoadBalancer',
      'AWS::ElasticLoadBalancingV2::Listener',
      'AWS::ECR::Repository',
      'AWS::Logs::LogGroup',
    ],
    needs: ['certificate'],
    createsSecrets: false,
    build: (context) => buildEcsAlb(context, { withDnsAlias: false, stackPrefix: 'EmuEcsAlb' }),
  },
  {
    name: 'ecs-alb-dns',
    description: 'Same as ecs-alb plus the Route 53 alias to the load balancer (addLoadBalancerHostnameAlias)',
    stackIds: ['EmuEcsDnsNet', 'EmuEcsDnsShared', 'EmuEcsDnsService'],
    attemptedByDefault: false,
    notAttemptedReason:
      'known emulator gap: Route 53 rejects the ALB alias record because the alias target arrives with evaluateTargetHealth null',
    optInFlag: '--include-known-gaps',
    requiredResourceTypes: ['AWS::ECS::Service', 'AWS::ElasticLoadBalancingV2::LoadBalancer', 'AWS::Route53::RecordSet'],
    needs: ['hostedZone', 'certificate'],
    createsSecrets: false,
    build: (context) => buildEcsAlb(context, { withDnsAlias: true, stackPrefix: 'EmuEcsDns' }),
  },
  {
    name: 'website',
    description: 'Static site: S3 origin, CloudFront, Route 53 record, ACM certificate (StaticSiteStack)',
    stackIds: ['EmuStaticSite'],
    attemptedByDefault: true,
    requiredResourceTypes: ['AWS::S3::Bucket', 'AWS::CloudFront::Distribution', 'AWS::Route53::RecordSet'],
    needs: ['hostedZone', 'certificate'],
    createsSecrets: false,
    build: (context) => {
      const websiteDomain = `${ENV_NAME}.emu-web.${context.rootDomain}`;
      const hostedZoneContext = context.hostedZoneId
        ? {
            // Key format as reported by CDK's own missing-context list (verified by synthesizing without it).
            [`hosted-zone:account=${EMULATOR_ACCOUNT_ID}:domainName=${context.rootDomain}:region=${context.region}`]: {
              Id: `/hostedzone/${context.hostedZoneId}`,
              Name: `${context.rootDomain}.`,
            },
          }
        : {};
      const certContext = context.certificateArn
        ? {
            [`ThonnasCertArn:${websiteDomain}`]: context.certificateArn,
            [`ThonnasCertStatus:${websiteDomain}`]: context.certificateStatus ?? 'ISSUED',
          }
        : {};
      const app = new App({ context: { ...hostedZoneContext, ...certContext } });
      const web = component('StaticSite', 'emu-web', 'website');
      new StaticSiteStack(app, 'EmuStaticSite', {
        env: stackEnv(context),
        profile: buildEnvProfile(ENV_NAME, []),
        component: web,
        resources: [
          planned('s3WebsiteBucket', 'emu-web', {
            bucket: `emu-web-origin-${context.suffix}`,
            website_domain: websiteDomain,
            hosted_zone_domain: context.rootDomain,
          }),
          planned('s3StaticSiteDeployment', 'emu-web', {
            website_domain: websiteDomain,
            hosted_zone_domain: context.rootDomain,
            outputPath: 'build',
          }),
        ],
      });
      return app;
    },
  },
  {
    name: 'storage',
    description: 'S3 storage bucket (StorageStack)',
    stackIds: ['EmuStorage'],
    attemptedByDefault: true,
    requiredResourceTypes: ['AWS::S3::Bucket'],
    needs: [],
    createsSecrets: false,
    build: (context) => {
      const app = new App();
      new StorageStack(app, 'EmuStorage', {
        env: stackEnv(context),
        profile: buildEnvProfile(ENV_NAME, []),
        component: component('S3StorageBucket', 'emu-storage', 'storage'),
        resources: [planned('s3StorageBucket', 'emu-storage', { bucket: `emu-storage-${context.suffix}` })],
      });
      return app;
    },
  },
  {
    name: 'events',
    description: 'SNS topic, SQS queue and dead-letter queue with a filtered subscription (EventsBusStack)',
    stackIds: ['EmuEvents'],
    attemptedByDefault: true,
    requiredResourceTypes: ['AWS::SNS::Topic', 'AWS::SQS::Queue', 'AWS::SNS::Subscription'],
    needs: [],
    createsSecrets: false,
    build: (context) => {
      const app = new App();
      new EventsBusStack(app, 'EmuEvents', {
        env: stackEnv(context),
        profile: buildEnvProfile(ENV_NAME, []),
        topicName: `emu-${ENV_NAME}-events`,
        queues: [
          {
            consumerId: 'emu-consumer',
            queueName: `emu-${ENV_NAME}-consumer`,
            dlqName: `emu-${ENV_NAME}-consumer-dlq`,
            filterPolicy: { eventType: ['emu.test.created'] },
          },
        ],
      });
      return app;
    },
  },
  {
    name: 'docdb',
    description: 'DocumentDB cluster and its generated credential secret (DocDbStack)',
    stackIds: ['EmuDocDbNet', 'EmuDocDb'],
    attemptedByDefault: true,
    requiredResourceTypes: ['AWS::DocDB::DBCluster', 'AWS::DocDB::DBInstance', 'AWS::SecretsManager::Secret'],
    needs: [],
    createsSecrets: true,
    build: (context) => {
      const app = new App();
      const doc = component('AwsDocumentDbCluster', 'emu-doc', 'document', {
        extras: { engine: 'mongodb-compatible' },
        engine: 'mongodb-compatible',
      });
      const { profile, networking } = network(app, context, 'EmuDocDbNet', [doc]);
      new DocDbStack(app, 'EmuDocDb', { env: stackEnv(context), profile, networking, component: doc, extras: {} });
      return app;
    },
  },
  {
    name: 'redis',
    description: 'ElastiCache Redis replication group and its secret (RedisStack)',
    stackIds: ['EmuRedisNet', 'EmuRedis'],
    attemptedByDefault: true,
    requiredResourceTypes: ['AWS::ElastiCache::ReplicationGroup', 'AWS::SecretsManager::Secret'],
    needs: [],
    createsSecrets: true,
    build: (context) => {
      const app = new App();
      const cache = component('ElasticacheRedisCluster', 'emu-cache', 'cache', {
        extras: { engine: 'redis' },
        engine: 'redis',
      });
      const { profile, networking } = network(app, context, 'EmuRedisNet', [cache]);
      new RedisStack(app, 'EmuRedis', { env: stackEnv(context), profile, networking, component: cache, extras: {} });
      return app;
    },
  },
  {
    name: 'rds',
    description: 'RDS Postgres instance (RdsStack)',
    stackIds: ['EmuRdsNet', 'EmuRds'],
    // @intent US-6: attempted by default since the emulator-only plain-password workaround (RdsStack.emulatorPlainPassword) makes it deploy
    attemptedByDefault: true,
    requiredResourceTypes: ['AWS::RDS::DBInstance', 'AWS::SecretsManager::Secret'],
    needs: [],
    createsSecrets: true,
    build: (context) => {
      const app = new App();
      const rds = component('RdsPostgresInstance', 'emu-rds', 'relational', {
        extras: { engine: 'postgres' },
        engine: 'postgres',
      });
      const { profile, networking } = network(app, context, 'EmuRdsNet', [rds]);
      new RdsStack(app, 'EmuRds', { env: stackEnv(context), profile, networking, component: rds, extras: {}, emulatorPlainPassword: true });
      return app;
    },
  },
  {
    name: 'compose-host',
    description: 'EC2 compose host (ComposeHostStack)',
    stackIds: ['EmuComposeNet', 'EmuComposeHost'],
    attemptedByDefault: false,
    notAttemptedReason: 'the emulator ignores BlockDeviceMappings on AWS::EC2::Instance, which the compose host sets',
    optInFlag: '--include-known-gaps',
    requiredResourceTypes: ['AWS::EC2::Instance'],
    needs: [],
    createsSecrets: false,
    build: (context) => {
      const app = new App();
      const config = {
        gitRepositoryUrl: 'https://example.invalid/acme/thonnas-project.git',
        branch: 'main',
        composeFile: 'docker-compose.yml',
        workingDirectory: '/opt/thonnas-app',
        publishedServices: [],
      };
      const host: ResolvedCloudComponent = {
        id: `${ENV_NAME}-emu-compose`,
        component: 'emu-compose',
        env: ENV_NAME,
        strategy: 'compose-host',
        construct: 'ComposeHostEc2',
        scope: 'service',
        requires: [],
        metadata: { compose: config },
      };
      const { profile, networking } = network(app, context, 'EmuComposeNet', [host]);
      new ComposeHostStack(app, 'EmuComposeHost', { env: stackEnv(context), profile, networking, component: host, config });
      return app;
    },
  },
];

export const listFamilies = (): FamilySpec[] => FAMILIES.slice();

export const getFamily = (name: string): FamilySpec => {
  const family = FAMILIES.find((f) => f.name === name);
  if (!family) {
    throw new Error(`Unknown family "${name}". Known families: ${FAMILY_NAMES.join(', ')}.`);
  }
  return family;
};

