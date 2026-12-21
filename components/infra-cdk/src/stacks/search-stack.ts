import { CfnOutput, RemovalPolicy, SecretValue, Stack, StackProps } from 'aws-cdk-lib';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as opensearch from 'aws-cdk-lib/aws-opensearchservice';
import * as secretsmanager from 'aws-cdk-lib/aws-secretsmanager';
import { Construct } from 'constructs';
import { EnvProfile } from '../cdk/env-profiles';
import { NetworkingStack } from './networking-stack';
import { ResolvedCloudComponent } from '../types';
import { extraBoolean, resolvePortableExtras } from '../release/portable-extras';
import { defaultManagedSecretName } from '../utils/path-helpers';

export interface SearchStackProps extends StackProps {
  profile: EnvProfile;
  component: ResolvedCloudComponent;
  networking: NetworkingStack;
  /** Portable extras from thonnas-infra (`secretName`, `peerSecurityGroupIds`). */
  extras?: Record<string, unknown>;
}

const stringList = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0) : [];

const resolveSearchExtras = (props: SearchStackProps): Record<string, unknown> => ({
  ...(props.component.metadata.extras ?? {}),
  ...(props.extras ?? {}),
});

const resolveSecretName = (props: SearchStackProps, extras: Record<string, unknown>): string => {
  if (typeof extras.secretName === 'string' && extras.secretName.trim()) return extras.secretName.trim();
  const named = props.component.metadata.secrets?.find((secret) => secret.name.trim())?.name.trim();
  const kind = named && !named.includes('/') ? named : 'search';
  if (named?.includes('/')) {
    const proj = (props.profile.projectKey || '').toLowerCase().replace(/[^a-z0-9-_]/g, '').slice(0, 32);
    return proj && !named.startsWith(`${proj}/`) ? `${proj}/${named}` : named;
  }
  return defaultManagedSecretName(props.profile.projectKey, props.profile.envKey, props.component.component, kind, props.profile.deploySlug);
};

/**
 * Provision a single-node Amazon OpenSearch Service domain on private subnets with a generated
 * master-user password (`infra.search.fulltext` variant `opensearch`). Fine-grained access
 * control + a Secrets Manager password is this strategy's chosen auth approach -- not IAM SigV4
 * -- so the search.fulltext adapter stays a plain basic-auth HTTP client with no AWS SDK code.
 */
// @intent Single-AZ MVP, same shape as DocDbStack/RedisStack: SG, generated secret, private subnets
export class SearchStack extends Stack {
  public readonly domain: opensearch.Domain;
  public readonly secret: secretsmanager.ISecret;
  public readonly secretArn: string;
  public readonly domainEndpoint: string;
  public readonly searchSecurityGroup: ec2.SecurityGroup;

  constructor(scope: Construct, id: string, props: SearchStackProps) {
    super(scope, id, props);
    const privateSubnets = props.networking.privateSubnetSelection;
    if (!privateSubnets?.subnets?.length) {
      throw new Error(
        `SearchStack requires private subnets (NAT) for env "${props.profile.envKey}". ` +
          'OpenSearch must not use public subnets. Enable private subnets on NetworkingStack (staging/production).',
      );
    }
    // @intent AWS rejects an OpenSearch domain with no zoneAwareness unless given EXACTLY one
    // subnet ("You must specify exactly one subnet") -- confirmed via a real deploy, not just
    // CDK synth. NetworkingStack always selects all private subnets across 2 AZs, so a single-AZ
    // single-node domain must pin to just the first one rather than passing the whole selection.
    const singleAzSubnet: ec2.SubnetSelection = { subnets: [privateSubnets.subnets[0]] };

    const rawExtras = resolveSearchExtras(props);
    const extras = resolvePortableExtras({ env: props.profile.envKey, extras: rawExtras });
    // @intent Respect an explicit extras.protect.fromDelete (true or false) over the shared
    // reliability-posture default. When unset, default to protected (true) for every env except
    // "development" -- the shared RELIABILITY_TABLE's dev/standard split (used by DocDb/RDS/Redis)
    // only treats staging/prod as protected, which left throwaway/non-dev test fixtures (e.g.
    // "staging" burner-account verification runs) accidentally protected-by-default and unable to
    // tear down via infra:destroy. Scoped to this component only; the shared posture table is
    // unchanged for other data-plane constructs.
    const explicitProtect = extraBoolean(rawExtras, 'protect.fromDelete');
    const protect = explicitProtect ?? props.profile.envKey.toLowerCase() !== 'development';

    const sg = new ec2.SecurityGroup(this, 'SearchSg', {
      vpc: props.networking.vpc,
      description: 'OpenSearch ingress from declared peer SGs',
      allowAllOutbound: true,
    });
    this.searchSecurityGroup = sg;
    // @intent Allow 443 only from named peer SGs; Fargate peers open on SearchToEcs
    const peerIds = stringList(extras.peerSecurityGroupIds);
    peerIds.forEach((peerId, index) => {
      const peer = ec2.SecurityGroup.fromSecurityGroupId(this, `PeerSg${index}`, peerId, { mutable: false });
      sg.addIngressRule(peer, ec2.Port.tcp(443), 'OpenSearch from peer SG');
    });

    const secretName = resolveSecretName(props, extras);
    const secret = new secretsmanager.Secret(this, 'SearchAdminSecret', {
      secretName,
      generateSecretString: {
        secretStringTemplate: JSON.stringify({ username: 'admin' }),
        generateStringKey: 'password',
        // @intent OpenSearch's default strong-password policy needs all four character classes
        excludePunctuation: false,
        requireEachIncludedType: true,
        passwordLength: 24,
      },
    });
    this.secret = secret;
    this.secretArn = secret.secretArn;

    this.domain = new opensearch.Domain(this, 'SearchDomain', {
      version: opensearch.EngineVersion.OPENSEARCH_2_17,
      vpc: props.networking.vpc,
      vpcSubnets: [singleAzSubnet],
      securityGroups: [sg],
      // @intent Single-AZ MVP: zoneAwareness requires 2+ AZs (AWS rejects availabilityZoneCount: 1),
      // so a single data node must leave it unset entirely rather than passing a count of 1.
      capacity: { dataNodes: 1, dataNodeInstanceType: 't3.small.search' },
      ebs: { volumeSize: 20, volumeType: ec2.EbsDeviceVolumeType.GP3 },
      enforceHttps: true,
      nodeToNodeEncryption: true,
      encryptionAtRest: { enabled: true },
      fineGrainedAccessControl: {
        masterUserName: 'admin',
        masterUserPassword: SecretValue.secretsManager(secret.secretArn, { jsonField: 'password' }),
      },
      // @intent Confirmed via a real deploy: without an access policy, OpenSearch's outer IAM
      // resource-policy gate rejects every request as "User: anonymous is not authorized" --
      // including valid FGAC master-user Basic Auth -- before FGAC's own internal security
      // plugin ever gets a chance to authenticate it. Basic Auth always presents as anonymous at
      // this layer, so per-consumer scoping can't happen here regardless. Tried scoping this with
      // an aws:SourceVpc condition first (confirmed via a real deploy+invoke that it silently
      // never matches, causing an implicit deny) -- that condition key only applies to *public*
      // domains fronted by a separate VPC Endpoint resource; this domain is natively VPC-based
      // (ENIs directly in the subnet), so there's no VPC Endpoint to populate it. For this domain
      // type, AWS's own FGAC guidance is that the access policy is *meant* to be unconditionally
      // open -- the real security boundary is already the VPC + SearchToEcsStack's SG peer
      // allowlist (network layer) + the FGAC master password (identity layer), not this policy.
      accessPolicies: [
        new iam.PolicyStatement({
          effect: iam.Effect.ALLOW,
          principals: [new iam.AnyPrincipal()],
          actions: ['es:*'],
          resources: ['*'],
        }),
      ],
      removalPolicy: protect ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY,
    });

    this.domainEndpoint = this.domain.domainEndpoint;
    new CfnOutput(this, 'SearchSecretArn', { value: this.secretArn });
    new CfnOutput(this, 'SearchDomainEndpoint', { value: this.domainEndpoint });
    // @intent Unlike DocDB/RDS, AWS::OpenSearchService::Domain has no CloudFormation
    // DeletionProtection property (and no equivalent UpdateDomainConfig field) -- there is no
    // first-deploy-lock risk to defer to a post-apply hook. RemovalPolicy.RETAIN above is the
    // only "protect.fromDelete" lever this resource type has.
  }
}

