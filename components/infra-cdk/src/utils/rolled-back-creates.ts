// @intent A stack whose FIRST create fails ends in ROLLBACK_COMPLETE, and CloudFormation skips its
// Retain'd resources on the way out. Its generated secret keeps its fixed name, so the retry (cdk deletes
// and recreates the stack) fails with "secret already exists". That secret is the credential of something
// that was never created, so apply removes it -- unless the same rollback also left a data store or host
// behind, in which case the secret may be its only credential and nothing is touched.
import { CloudFormationClient, DescribeStackResourcesCommand, DescribeStacksCommand } from '@aws-sdk/client-cloudformation';
import { DeleteSecretCommand, SecretsManagerClient } from '@aws-sdk/client-secrets-manager';

const KEEPS_DATA = /^AWS::(RDS|DocDB|ElastiCache|OpenSearchService|Elasticsearch|EC2::Instance|EC2::Volume|S3::Bucket|DynamoDB)/;

export interface RolledBackCreateClients {
  cfn: Pick<CloudFormationClient, 'send'>;
  secrets: Pick<SecretsManagerClient, 'send'>;
  log?: (message: string) => void;
}

/**
 * `ownerTags` are this run's thonnas:* stack tags; a ROLLBACK_COMPLETE stack that does not carry every one
 * of them was applied by another project, env or deploy slug and is left alone.
 */
export async function clearRolledBackCreateSecrets(
  stackNames: string[],
  ownerTags: Record<string, string>,
  clients: RolledBackCreateClients,
): Promise<{ deleted: string[]; kept: string[] }> {
  const outcome = { deleted: [] as string[], kept: [] as string[] };
  for (const stackName of stackNames) {
    let resources;
    try {
      const stack = (await clients.cfn.send(new DescribeStacksCommand({ StackName: stackName }))).Stacks?.[0];
      if (stack?.StackStatus !== 'ROLLBACK_COMPLETE') continue;
      const tags = Object.fromEntries((stack.Tags ?? []).map((t) => [t.Key ?? '', t.Value ?? '']));
      if (!Object.entries(ownerTags).every(([key, value]) => tags[key] === value)) continue;
      resources = (await clients.cfn.send(new DescribeStackResourcesCommand({ StackName: stackName }))).StackResources ?? [];
    } catch {
      continue; // no such stack, or not readable: nothing to clean
    }
    const skipped = resources.filter((r) => r.ResourceStatus === 'DELETE_SKIPPED' && r.PhysicalResourceId);
    const secrets = skipped.filter((r) => r.ResourceType === 'AWS::SecretsManager::Secret');
    if (secrets.length === 0) continue;
    const data = skipped.filter((r) => KEEPS_DATA.test(r.ResourceType ?? ''));
    if (data.length) {
      for (const s of secrets) outcome.kept.push(s.PhysicalResourceId!);
      clients.log?.(
        `[cdk] ${stackName} rolled back its first create but left ${data.map((d) => `${d.ResourceType} ${d.PhysicalResourceId}`).join(', ')} behind; keeping its secret(s) ${secrets.map((s) => s.PhysicalResourceId).join(', ')}. The retry will fail on the existing name until these are removed deliberately.`,
      );
      continue;
    }
    for (const s of secrets) {
      try {
        await clients.secrets.send(new DeleteSecretCommand({ SecretId: s.PhysicalResourceId!, ForceDeleteWithoutRecovery: true }));
        outcome.deleted.push(s.PhysicalResourceId!);
        clients.log?.(`[cdk] ${stackName} rolled back its first create; removed the secret it left behind (${s.PhysicalResourceId}) so the retry can create it.`);
      } catch (error) {
        if (!/NotFound/.test((error as { name?: string }).name ?? '')) clients.log?.(`[cdk] Could not remove leftover secret ${s.PhysicalResourceId}: ${(error as Error).message}`);
      }
    }
  }
  return outcome;
}

