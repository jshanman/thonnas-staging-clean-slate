import { Fn, Stack, StackProps } from 'aws-cdk-lib';
import { Construct } from 'constructs';
import { CfnSecurityGroupIngress } from 'aws-cdk-lib/aws-ec2';
import * as ecs from 'aws-cdk-lib/aws-ecs';
import { EnvProfile } from '../cdk/env-profiles';
import { NetworkingStack } from './networking-stack';
import { SearchStack } from './search-stack';
import { containerHasName, rememberContainerName } from './container-names';

export interface SearchToEcsPeer {
  taskDefinition: ecs.FargateTaskDefinition;
  serviceSecurityGroupExportName: string;
}

export interface SearchToEcsStackProps extends StackProps {
  profile: EnvProfile;
  networking: NetworkingStack;
  search: SearchStack;
  ecsPeers: SearchToEcsPeer[];
}

/**
 * Edge: open OpenSearch from Fargate + inject the search.fulltext strategy-standard env/secret
 * names directly (SEARCH_FULLTEXT_INTERNAL_URL / SEARCH_FULLTEXT_ADMIN_KEY) -- no DocumentDB-
 * style THONNAS_* generic prefix needed since the contract already defines its own canonical
 * names (see arch-thonnas's search.fulltext strategy doc). No SearchStack -> ECS cycle.
 */
// @intent Edge: open OpenSearch from Fargate + inject the strategy-standard secret/env names
export class SearchToEcsStack extends Stack {
  constructor(scope: Construct, id: string, props: SearchToEcsStackProps) {
    super(scope, id, props);

    const secret = props.search.secret;
    if (!props.ecsPeers.length) return;

    // @intent Peer SG ingress lives on the edge so SearchStack does not depend on Fargate
    props.ecsPeers.forEach((peer, index) => {
      new CfnSecurityGroupIngress(this, `EcsToSearch443${index}`, {
        groupId: props.search.searchSecurityGroup.securityGroupId,
        sourceSecurityGroupId: Fn.importValue(peer.serviceSecurityGroupExportName),
        ipProtocol: 'tcp',
        fromPort: 443,
        toPort: 443,
        description: 'OpenSearch from managed-host Fargate',
      });
    });

    const internalUrl = `https://${props.search.domainEndpoint}`;

    for (const peer of props.ecsPeers) {
      const container = peer.taskDefinition.defaultContainer;
      if (!container) continue;
      const addEnv = (name: string, value: string) => {
        if (containerHasName(container, name)) return;
        container.addEnvironment(name, value);
        rememberContainerName(container, name);
      };
      const addSecret = (name: string, field: string) => {
        if (containerHasName(container, name)) return;
        container.addSecret(name, ecs.Secret.fromSecretsManager(secret, field));
        rememberContainerName(container, name);
      };
      // @intent search.fulltext strategy-standard names, consumed directly by tm-search-opensearch
      addEnv('SEARCH_FULLTEXT_INTERNAL_URL', internalUrl);
      addSecret('SEARCH_FULLTEXT_ADMIN_KEY', 'password');
      secret.grantRead(peer.taskDefinition.obtainExecutionRole());
    }
  }
}

