import { DeleteRepositoryCommand, DescribeRepositoriesCommand, ECRClient, ListTagsForResourceCommand as ListEcrTagsCommand } from '@aws-sdk/client-ecr';
import {
  CloudWatchLogsClient,
  DeleteLogGroupCommand,
  DescribeLogGroupsCommand,
  ListTagsForResourceCommand as ListLogTagsCommand,
} from '@aws-sdk/client-cloudwatch-logs';
import { CloudFormationClient, DescribeStackResourcesCommand } from '@aws-sdk/client-cloudformation';
// @intent `destroy --purge`: remove what a CDK destroy deliberately leaves behind (Retain'd secrets,
// instances and EBS volumes with deleteOnTermination=false) plus the `thonnas config setup` secrets
// ({project}/{env}/... and {env}/...), which live outside any stack. Throwaway-environment tool only:
// the caller must refuse prod. Secrets are force-deleted (no recovery window) because a pending-deletion
// secret keeps billing $0.40/month until the window ends.
import {
  DeleteVolumeCommand,
  DescribeVolumesCommand,
  DescribeInstancesCommand,
  EC2Client,
  ModifyInstanceAttributeCommand,
  TerminateInstancesCommand,
  waitUntilInstanceTerminated,
} from '@aws-sdk/client-ec2';
import {
  DeleteDBClusterCommand,
  DeleteDBInstanceCommand as DeleteDocDbInstanceCommand,
  DeleteDBSubnetGroupCommand as DeleteDocDbSubnetGroupCommand,
  DescribeDBClustersCommand,
  DocDBClient,
  ModifyDBClusterCommand,
} from '@aws-sdk/client-docdb';
import {
  DeleteDBInstanceCommand,
  DeleteDBSubnetGroupCommand,
  DescribeDBClustersCommand as DescribeRdsClustersCommand,
  DescribeDBInstancesCommand,
  ModifyDBInstanceCommand,
  RDSClient,
} from '@aws-sdk/client-rds';
import { DeleteSecretCommand, ListSecretsCommand, SecretsManagerClient } from '@aws-sdk/client-secrets-manager';
import type { RetainedResource } from './retained-resources';

export interface PurgeClients {
  ec2: Pick<EC2Client, 'send'>;
  secrets: Pick<SecretsManagerClient, 'send'>;
  rds?: Pick<RDSClient, 'send'>;
  docdb?: Pick<DocDBClient, 'send'>;
  ecr?: Pick<ECRClient, 'send'>;
  logs?: Pick<CloudWatchLogsClient, 'send'>;
  /** Used to check that no live stack still manages a leftover found by tag. */
  cfn?: Pick<CloudFormationClient, 'send'>;
  /** Injectable so tests do not poll AWS. */
  waitInstanceTerminated?: (instanceId: string) => Promise<void>;
  /** Resolves once the database no longer exists. Injectable so tests do not poll AWS. */
  waitDatabaseGone?: (kind: 'rds-instance' | 'docdb-cluster', id: string) => Promise<void>;
}

// @intent Retained by CloudFormation so a failed deploy never loses images or logs; on an explicit
// --purge of a full teardown they are just billable leftovers. Only ever called for resources listed in
// a stack this deployment owns.
async function deleteEcrRepository(clients: PurgeClients, name: string, result: PurgeResult): Promise<void> {
  if (!clients.ecr) return void result.skipped.push(`ecr repository ${name} (no ECR client)`);
  try {
    await clients.ecr.send(new DeleteRepositoryCommand({ repositoryName: name, force: true }));
    result.deleted.push(`ecr repository ${name}`);
  } catch (error) {
    if (/RepositoryNotFound/.test((error as { name?: string }).name ?? '')) result.skipped.push(`ecr repository ${name} (already gone)`);
    else result.failed.push(`ecr repository ${name}: ${(error as Error).message}`);
  }
}

async function deleteLogGroup(clients: PurgeClients, name: string, result: PurgeResult): Promise<void> {
  if (!clients.logs) return void result.skipped.push(`log group ${name} (no CloudWatch Logs client)`);
  try {
    await clients.logs.send(new DeleteLogGroupCommand({ logGroupName: name }));
    result.deleted.push(`log group ${name}`);
  } catch (error) {
    if (isNotFound(error)) result.skipped.push(`log group ${name} (already gone)`);
    else result.failed.push(`log group ${name}: ${(error as Error).message}`);
  }
}

export interface PurgeResult {
  deleted: string[];
  skipped: string[];
  failed: string[];
}

const isNotFound = (error: unknown): boolean => {
  const e = error as { name?: string; Code?: string; code?: string };
  const code = e?.name ?? e?.Code ?? e?.code ?? '';
  return /NotFound|ResourceNotFoundException/.test(code);
};

// @intent Poll until Describe reports the database missing; a delete call returning is not proof it is gone.
async function pollUntilGone(describe: () => Promise<boolean>, label: string, timeoutMs = 30 * 60_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      if (!(await describe())) return;
    } catch (error) {
      if (isNotFound(error)) return;
      throw error;
    }
    if (Date.now() > deadline) throw new Error(`${label} still exists after ${Math.round(timeoutMs / 60_000)} minutes`);
    await new Promise((resolve) => setTimeout(resolve, 20_000));
  }
}

export function createPurgeClients(region: string): PurgeClients {
  const ec2 = new EC2Client({ region });
  const rds = new RDSClient({ region });
  const docdb = new DocDBClient({ region });
  return {
    ec2,
    secrets: new SecretsManagerClient({ region }),
    rds,
    docdb,
    ecr: new ECRClient({ region }),
    logs: new CloudWatchLogsClient({ region }),
    cfn: new CloudFormationClient({ region, maxAttempts: 12, retryMode: 'adaptive' }),
    waitDatabaseGone: (kind, id) =>
      kind === 'rds-instance'
        ? pollUntilGone(
            async () => Boolean((await rds.send(new DescribeDBInstancesCommand({ DBInstanceIdentifier: id }))).DBInstances?.length),
            `RDS instance ${id}`,
          )
        : pollUntilGone(
            async () => Boolean((await docdb.send(new DescribeDBClustersCommand({ DBClusterIdentifier: id }))).DBClusters?.length),
            `DocumentDB cluster ${id}`,
          ),
    waitInstanceTerminated: async (instanceId) => {
      await waitUntilInstanceTerminated({ client: ec2 as EC2Client, maxWaitTime: 600 }, { InstanceIds: [instanceId] });
    },
  };
}

/**
 * @intent Exact namespaces this destroy owns, never the bare `{env}/` shape (other projects / non-thonnas secrets).
 * - Slugged deploy: `{project}/{env}/{slug}/` -- that slug's own namespace.
 * - Unslugged deploy: `{project}/{env}/{component}/` per known component, because `{project}/{env}/` alone would
 *   also match every slugged sibling's `{project}/{env}/{slug}/...` secrets.
 * No project name => nothing to sweep.
 */
export function configSecretPrefixes(env: string, project?: string, deploySlug?: string, componentKeys: string[] = []): string[] {
  const proj = (project ?? '').toLowerCase().replace(/[^a-z0-9-_]/g, '').slice(0, 32);
  if (!proj) return [];
  const slug = (deploySlug ?? '').trim();
  if (slug) return [`${proj}/${env}/${slug}/`];
  return [...new Set(componentKeys.filter(Boolean))].map((c) => `${proj}/${env}/${c}/`);
}

async function deleteSecret(clients: PurgeClients, id: string, result: PurgeResult): Promise<void> {
  try {
    await clients.secrets.send(new DeleteSecretCommand({ SecretId: id, ForceDeleteWithoutRecovery: true }));
    result.deleted.push(`secret ${id}`);
  } catch (error) {
    if (isNotFound(error)) result.skipped.push(`secret ${id} (already gone)`);
    else result.failed.push(`secret ${id}: ${(error as Error).message}`);
  }
}

async function deleteVolume(clients: PurgeClients, id: string, result: PurgeResult): Promise<void> {
  try {
    await clients.ec2.send(new DeleteVolumeCommand({ VolumeId: id }));
    result.deleted.push(`volume ${id}`);
  } catch (error) {
    if (isNotFound(error)) result.skipped.push(`volume ${id} (already gone)`);
    else result.failed.push(`volume ${id}: ${(error as Error).message}`);
  }
}

async function purgeInstance(clients: PurgeClients, instanceId: string, result: PurgeResult): Promise<void> {
  // Volumes must be read BEFORE termination: with deleteOnTermination=false they outlive the instance.
  let volumeIds: string[] = [];
  try {
    const described = await clients.ec2.send(new DescribeInstancesCommand({ InstanceIds: [instanceId] }));
    const instance = described.Reservations?.[0]?.Instances?.[0];
    if (instance?.State?.Name === 'terminated') {
      result.skipped.push(`instance ${instanceId} (already terminated)`);
      return;
    }
    volumeIds = (instance?.BlockDeviceMappings ?? []).map((m) => m.Ebs?.VolumeId).filter((v): v is string => Boolean(v));
  } catch (error) {
    if (isNotFound(error)) {
      result.skipped.push(`instance ${instanceId} (already gone)`);
      return;
    }
    result.failed.push(`instance ${instanceId}: ${(error as Error).message}`);
    return;
  }
  try {
    await clients.ec2.send(
      new ModifyInstanceAttributeCommand({ InstanceId: instanceId, DisableApiTermination: { Value: false } }),
    );
    await clients.ec2.send(new TerminateInstancesCommand({ InstanceIds: [instanceId] }));
    await clients.waitInstanceTerminated?.(instanceId);
    result.deleted.push(`instance ${instanceId}`);
  } catch (error) {
    result.failed.push(`instance ${instanceId}: ${(error as Error).message}`);
    return;
  }
  for (const volumeId of volumeIds) await deleteVolume(clients, volumeId, result);
}

// @intent A Retain'd RDS instance outlives its stack and keeps billing; DeletionProtection must go first.
async function purgeRdsInstance(clients: PurgeClients, id: string, result: PurgeResult): Promise<void> {
  if (!clients.rds) return void result.skipped.push(`rds instance ${id} (no RDS client)`);
  try {
    await clients.rds.send(new ModifyDBInstanceCommand({ DBInstanceIdentifier: id, DeletionProtection: false, ApplyImmediately: true }));
    await clients.rds.send(new DeleteDBInstanceCommand({ DBInstanceIdentifier: id, SkipFinalSnapshot: true, DeleteAutomatedBackups: true }));
    await clients.waitDatabaseGone?.('rds-instance', id);
    result.deleted.push(`rds instance ${id}`);
  } catch (error) {
    if (isNotFound(error)) result.skipped.push(`rds instance ${id} (already gone)`);
    else result.failed.push(`rds instance ${id}: ${(error as Error).message}`);
  }
}

// @intent A DocumentDB cluster cannot be deleted while it has instances, and its subnet group cannot be
// deleted while the cluster exists -- so: member instances, then the cluster, and wait for it to be gone.
async function purgeDocDbCluster(clients: PurgeClients, id: string, result: PurgeResult): Promise<void> {
  if (!clients.docdb) return void result.skipped.push(`docdb cluster ${id} (no DocumentDB client)`);
  try {
    const described = await clients.docdb.send(new DescribeDBClustersCommand({ DBClusterIdentifier: id }));
    const members = (described.DBClusters?.[0]?.DBClusterMembers ?? []).map((m) => m.DBInstanceIdentifier).filter((m): m is string => Boolean(m));
    for (const member of members) {
      try {
        await clients.docdb.send(new DeleteDocDbInstanceCommand({ DBInstanceIdentifier: member }));
        result.deleted.push(`docdb instance ${member}`);
      } catch (error) {
        // An instance already being deleted is fine; the cluster wait below covers it.
        if (!isNotFound(error) && !/InvalidDBInstanceState/.test((error as { name?: string }).name ?? '')) throw error;
      }
    }
    await clients.docdb.send(new ModifyDBClusterCommand({ DBClusterIdentifier: id, DeletionProtection: false, ApplyImmediately: true }));
    await clients.docdb.send(new DeleteDBClusterCommand({ DBClusterIdentifier: id, SkipFinalSnapshot: true }));
    await clients.waitDatabaseGone?.('docdb-cluster', id);
    result.deleted.push(`docdb cluster ${id}`);
  } catch (error) {
    if (isNotFound(error)) result.skipped.push(`docdb cluster ${id} (already gone)`);
    else result.failed.push(`docdb cluster ${id}: ${(error as Error).message}`);
  }
}

async function deleteSubnetGroup(clients: PurgeClients, type: string, id: string, result: PurgeResult): Promise<void> {
  try {
    if (type === 'AWS::DocDB::DBSubnetGroup') await clients.docdb?.send(new DeleteDocDbSubnetGroupCommand({ DBSubnetGroupName: id }));
    else await clients.rds?.send(new DeleteDBSubnetGroupCommand({ DBSubnetGroupName: id }));
    result.deleted.push(`db subnet group ${id}`);
  } catch (error) {
    if (isNotFound(error)) result.skipped.push(`db subnet group ${id} (already gone)`);
    else result.failed.push(`db subnet group ${id}: ${(error as Error).message}`);
  }
}

/**
 * @intent Retain'd resources that live inside the env's VPC. While one exists the Networking stack (and,
 * for DocumentDB, the database's own stack) cannot be deleted, so a full teardown must remove these
 * BEFORE the stacks -- or not start at all.
 */
export const VPC_BOUND_RETAINED_TYPES = new Set([
  'AWS::RDS::DBInstance',
  'AWS::DocDB::DBCluster',
  'AWS::DocDB::DBInstance',
  'AWS::EC2::Instance',
]);

export function vpcBoundRetained(retained: RetainedResource[]): RetainedResource[] {
  return retained.filter((r) => VPC_BOUND_RETAINED_TYPES.has(r.resourceType));
}

/** @intent Managed data stores: deleting one destroys data that no redeploy can bring back. */
export const isRetainedDatabase = (r: RetainedResource): boolean => /^AWS::(RDS|DocDB)::DB(Instance|Cluster)$/.test(r.resourceType);

/**
 * @intent --purge-data only reaches databases whose stack is proven to be this env's: it carries apply's
 * thonnas:* stack tags with this run's project, env and deploy slug. A stack matched by name is not proof
 * enough to destroy data; its databases are returned here so the caller refuses instead.
 */
export function databasesWithoutProvenOwner(retained: RetainedResource[], provenStackNames: Set<string>): RetainedResource[] {
  return retained.filter((r) => isRetainedDatabase(r) && !provenStackNames.has(r.stackName));
}

/**
 * @intent Pre-destroy deletion of the retained resources that would block stack deletion. Databases are
 * touched ONLY when `databases` is true -- that is a separate, explicit caller decision (--purge-data),
 * never implied by --purge: code and stacks can be redeployed, deleted data cannot.
 */
export async function purgeVpcBoundResources(
  retained: RetainedResource[],
  clients: PurgeClients,
  scope: { instances: boolean; databases: boolean },
): Promise<PurgeResult> {
  const result: PurgeResult = { deleted: [], skipped: [], failed: [] };
  const bound = vpcBoundRetained(retained)
    .filter((r) => r.physicalResourceId)
    .filter((r) => (isRetainedDatabase(r) ? scope.databases : scope.instances));
  // Clusters first: deleting one removes its member instances too.
  for (const r of bound.filter((b) => b.resourceType === 'AWS::DocDB::DBCluster')) await purgeDocDbCluster(clients, r.physicalResourceId!, result);
  for (const r of bound) {
    const id = r.physicalResourceId!;
    if (r.resourceType === 'AWS::RDS::DBInstance') await purgeRdsInstance(clients, id, result);
    else if (r.resourceType === 'AWS::EC2::Instance') await purgeInstance(clients, id, result);
    else if (r.resourceType === 'AWS::DocDB::DBInstance' && !result.deleted.includes(`docdb instance ${id}`)) {
      try {
        await clients.docdb?.send(new DeleteDocDbInstanceCommand({ DBInstanceIdentifier: id }));
        result.deleted.push(`docdb instance ${id}`);
      } catch (error) {
        if (isNotFound(error)) result.skipped.push(`docdb instance ${id} (already gone)`);
        else result.failed.push(`docdb instance ${id}: ${(error as Error).message}`);
      }
    }
  }
  return result;
}

/**
 * Delete retained secrets/volumes/instances (and their orphan-prone volumes), database subnet groups, plus
 * config secrets. Retained databases are handled by purgeVpcBoundResources (before the stacks are deleted).
 * Unsupported retained types (search domains, buckets) are reported as skipped, never deleted.
 */
export async function purgeLeftovers(
  input: { env: string; project?: string; deploySlug?: string; componentKeys?: string[]; retained: RetainedResource[]; sweepConfigSecrets: boolean },
  clients: PurgeClients,
): Promise<PurgeResult> {
  const result: PurgeResult = { deleted: [], skipped: [], failed: [] };

  for (const r of input.retained) {
    const id = r.physicalResourceId;
    if (!id) {
      result.skipped.push(`${r.resourceType} ${r.stackName}/${r.logicalId} (no physical id)`);
      continue;
    }
    if (r.resourceType === 'AWS::SecretsManager::Secret') await deleteSecret(clients, id, result);
    else if (r.resourceType === 'AWS::EC2::Volume') await deleteVolume(clients, id, result);
    else if (r.resourceType === 'AWS::EC2::Instance') await purgeInstance(clients, id, result);
    else if (r.resourceType === 'AWS::RDS::DBSubnetGroup' || r.resourceType === 'AWS::DocDB::DBSubnetGroup') await deleteSubnetGroup(clients, r.resourceType, id, result);
    else if (VPC_BOUND_RETAINED_TYPES.has(r.resourceType)) continue; // deleted before the stacks by purgeVpcBoundResources
    else if (r.resourceType === 'AWS::ECR::Repository') await deleteEcrRepository(clients, id, result);
    else if (r.resourceType === 'AWS::Logs::LogGroup') await deleteLogGroup(clients, id, result);
    else result.skipped.push(`${r.resourceType} ${id} (not purged automatically)`);
  }

  // @intent Config secrets belong to the whole env, so sweep them only on a FULL destroy; a partial
  // destroy must not delete the secrets of components that are still deployed.
  const prefixes = input.sweepConfigSecrets ? configSecretPrefixes(input.env, input.project, input.deploySlug, input.componentKeys) : [];
  for (const secret of await listConfigSecrets(prefixes, clients)) await deleteSecret(clients, secret.arn, result);
  return result;
}

/** @intent The `thonnas config setup` secrets under this deployment's exact namespaces (see configSecretPrefixes). */
export async function listConfigSecrets(prefixes: string[], clients: Pick<PurgeClients, 'secrets'>): Promise<{ name: string; arn: string }[]> {
  if (prefixes.length === 0) return [];
  const found = new Map<string, string>();
  let nextToken: string | undefined;
  do {
    const page = await clients.secrets.send(new ListSecretsCommand({ NextToken: nextToken, MaxResults: 100 }));
    for (const s of page.SecretList ?? []) {
      if (s.Name && s.ARN && prefixes.some((p) => s.Name!.startsWith(p))) found.set(s.ARN, s.Name);
    }
    nextToken = page.NextToken;
  } while (nextToken);
  return [...found].map(([arn, name]) => ({ arn, name }));
}

export interface DeploymentTags {
  project: string;
  env: string;
  deploySlug: string;
}

export interface TaggedLeftovers {
  /** Proven this deployment's by tag, and managed by no live stack. */
  logGroups: string[];
  ecrRepositories: string[];
  /** Unattached EBS volumes (a compose host's or fleet's retained data volume). */
  volumes: string[];
  /** Under this deployment's names but without thonnas:* tags: reported, never deleted. */
  untagged: string[];
}

const TAG_PROJECT = 'thonnas:project';
const TAG_ENV = 'thonnas:env';
const TAG_DEPLOY_SLUG = 'thonnas:deploy-slug';

// 'own' only when project, env AND deploy slug all equal this run's; a slug's leftovers are never the
// unslugged env's, and the other way round.
function tagVerdict(tags: Record<string, string | undefined>, id: DeploymentTags): 'own' | 'other' | 'untagged' {
  if (!(TAG_ENV in tags)) return 'untagged';
  return tags[TAG_ENV] === id.env && (tags[TAG_PROJECT] ?? '') === id.project && (tags[TAG_DEPLOY_SLUG] ?? '') === id.deploySlug ? 'own' : 'other';
}

// true = some live stack still manages it; false = definitely none; undefined = could not tell (treated as managed).
async function managedByLiveStack(cfn: Pick<CloudFormationClient, 'send'>, physicalId: string): Promise<boolean | undefined> {
  try {
    const out = await cfn.send(new DescribeStackResourcesCommand({ PhysicalResourceId: physicalId }));
    const resource = (out.StackResources ?? []).find((r) => r.PhysicalResourceId === physicalId);
    if (!resource) return false;
    return !/^DELETE_(SKIPPED|COMPLETE)$/.test(resource.ResourceStatus ?? '');
  } catch (error) {
    return /does not exist/i.test((error as Error)?.message ?? '') ? false : undefined;
  }
}

/**
 * @intent Retained log groups and ECR repositories whose stack is ALREADY gone -- left by an earlier
 * destroy without --purge, a destroy that failed partway, or a rolled-back create. No stack lists them any
 * more, so they are found by this deployment's own name prefixes and then proven by the thonnas:* tags
 * CloudFormation copied onto them from apply's stack tags. Anything untagged is reported, not deleted.
 */
export async function findTaggedLeftovers(
  id: DeploymentTags,
  scope: { logGroupPrefix?: string; ecrRepositoryPrefix?: string },
  clients: PurgeClients,
): Promise<TaggedLeftovers> {
  const found: TaggedLeftovers = { logGroups: [], ecrRepositories: [], volumes: [], untagged: [] };
  if (!clients.cfn) return found;
  const consider = async (kind: 'log group' | 'ecr repository', name: string, tags: Record<string, string | undefined>, into: string[]) => {
    const verdict = tagVerdict(tags, id);
    if (verdict === 'other') return;
    if ((await managedByLiveStack(clients.cfn!, name)) !== false) return;
    if (verdict === 'own') into.push(name);
    else found.untagged.push(`${kind} ${name}`);
  };
  if (clients.logs && scope.logGroupPrefix) {
    let nextToken: string | undefined;
    do {
      const page = await clients.logs.send(new DescribeLogGroupsCommand({ logGroupNamePrefix: scope.logGroupPrefix, nextToken }));
      for (const group of page.logGroups ?? []) {
        if (!group.logGroupName || !group.arn) continue;
        let tags: Record<string, string> = {};
        try {
          tags = (await clients.logs.send(new ListLogTagsCommand({ resourceArn: group.arn.replace(/:\*$/, '') }))).tags ?? {};
        } catch {
          continue; // cannot prove ownership
        }
        await consider('log group', group.logGroupName, tags, found.logGroups);
      }
      nextToken = page.nextToken;
    } while (nextToken);
  }
  if (clients.ecr && scope.ecrRepositoryPrefix) {
    let nextToken: string | undefined;
    do {
      const page = await clients.ecr.send(new DescribeRepositoriesCommand({ nextToken }));
      for (const repo of page.repositories ?? []) {
        if (!repo.repositoryName || !repo.repositoryArn || !repo.repositoryName.startsWith(scope.ecrRepositoryPrefix)) continue;
        let tags: Record<string, string | undefined> = {};
        try {
          const listed = await clients.ecr.send(new ListEcrTagsCommand({ resourceArn: repo.repositoryArn }));
          tags = Object.fromEntries((listed.tags ?? []).map((t) => [t.Key ?? '', t.Value]));
        } catch {
          continue;
        }
        await consider('ecr repository', repo.repositoryName, tags, found.ecrRepositories);
      }
      nextToken = page.nextToken;
    } while (nextToken);
  }
  // Volumes have no name to look under; the tag filter itself is exact, and only unattached ones count.
  {
    let nextToken: string | undefined;
    do {
      const page = await clients.ec2.send(
        new DescribeVolumesCommand({
          NextToken: nextToken,
          Filters: [
            { Name: `tag:${TAG_ENV}`, Values: [id.env] },
            { Name: 'status', Values: ['available'] },
          ],
        }),
      );
      for (const volume of page.Volumes ?? []) {
        if (!volume.VolumeId) continue;
        const tags = Object.fromEntries((volume.Tags ?? []).map((t) => [t.Key ?? '', t.Value]));
        if (tagVerdict(tags, id) !== 'own') continue;
        if ((await managedByLiveStack(clients.cfn, volume.VolumeId)) === false) found.volumes.push(volume.VolumeId);
      }
      nextToken = page.NextToken;
    } while (nextToken);
  }
  return found;
}

/** @intent Delete what findTaggedLeftovers proved is this deployment's; report the untagged look-alikes. */
export async function purgeTaggedLeftovers(leftovers: TaggedLeftovers, clients: PurgeClients): Promise<PurgeResult> {
  const result: PurgeResult = { deleted: [], skipped: [], failed: [] };
  for (const name of leftovers.ecrRepositories) await deleteEcrRepository(clients, name, result);
  for (const name of leftovers.logGroups) await deleteLogGroup(clients, name, result);
  for (const volumeId of leftovers.volumes) await deleteVolume(clients, volumeId, result);
  for (const item of leftovers.untagged) result.skipped.push(`${item} (no thonnas:* tags, so not proven to be this deployment's; delete by hand if it is a leftover)`);
  return result;
}

/**
 * @intent A stack reaching DELETE_COMPLETE does not prove its database is gone (Retain skips it), so ask
 * the database APIs directly. The RDS API lists DocumentDB clusters/instances too, and CloudFormation
 * stamps every database it creates with aws:cloudformation:stack-name.
 */
export async function findSurvivingDatabases(stackNames: string[], rds: Pick<RDSClient, 'send'>): Promise<string[]> {
  const ours = new Set(stackNames);
  const ownedBy = (tags?: { Key?: string; Value?: string }[]) =>
    tags?.find((t) => t.Key === 'aws:cloudformation:stack-name' && t.Value && ours.has(t.Value))?.Value;
  const survivors: string[] = [];
  let marker: string | undefined;
  do {
    const page = await rds.send(new DescribeDBInstancesCommand({ Marker: marker }));
    for (const db of page.DBInstances ?? []) {
      const owner = ownedBy(db.TagList);
      if (owner && db.DBInstanceStatus !== 'deleting') survivors.push(`${db.Engine ?? 'db'} instance ${db.DBInstanceIdentifier} (from ${owner})`);
    }
    marker = page.Marker;
  } while (marker);
  do {
    const page = await rds.send(new DescribeRdsClustersCommand({ Marker: marker }));
    for (const cluster of page.DBClusters ?? []) {
      const owner = ownedBy(cluster.TagList);
      if (owner && cluster.Status !== 'deleting') survivors.push(`${cluster.Engine ?? 'db'} cluster ${cluster.DBClusterIdentifier} (from ${owner})`);
    }
    marker = page.Marker;
  } while (marker);
  return survivors;
}

export function formatPurgeSummary(result: PurgeResult): string[] {
  const lines = [`[purge] deleted ${result.deleted.length}, skipped ${result.skipped.length}, failed ${result.failed.length}`];
  for (const d of result.deleted) lines.push(`  deleted: ${d}`);
  for (const s of result.skipped) lines.push(`  skipped: ${s}`);
  for (const f of result.failed) lines.push(`  FAILED: ${f}`);
  return lines;
}

/**
 * @intent What a full destroy WITHOUT --purge leaves in the account, with the way to remove each: `--purge`
 * where it is allowed, the exact commands where it is not (production).
 */
export function formatLeftoverReport(input: {
  secrets: string[];
  logGroups: string[];
  ecrRepositories: string[];
  volumes?: string[];
  untagged: string[];
  region: string;
  canPurge: boolean;
}): string[] {
  const volumes = input.volumes ?? [];
  const total = input.secrets.length + input.logGroups.length + input.ecrRepositories.length + volumes.length;
  if (total === 0 && input.untagged.length === 0) return [];
  const lines: string[] = [];
  if (total) {
    lines.push(`⚠ ${total} resource(s) of this deployment are in no stack and still exist:`);
    for (const s of input.secrets) lines.push(`  - config secret ${s}`);
    for (const g of input.logGroups) lines.push(`  - log group ${g}`);
    for (const r of input.ecrRepositories) lines.push(`  - ecr repository ${r}`);
    for (const v of volumes) lines.push(`  - unattached volume ${v} (its data is deleted with it)`);
    if (input.canPurge) {
      lines.push('  Re-run this destroy with --purge to delete them.');
    } else {
      lines.push('  --purge is refused for production; delete them deliberately:');
      for (const s of input.secrets) lines.push(`    aws secretsmanager delete-secret --region ${input.region} --secret-id "${s}"`);
      for (const g of input.logGroups) lines.push(`    aws logs delete-log-group --region ${input.region} --log-group-name "${g}"`);
      for (const r of input.ecrRepositories) lines.push(`    aws ecr delete-repository --region ${input.region} --force --repository-name "${r}"`);
      for (const v of volumes) lines.push(`    aws ec2 delete-volume --region ${input.region} --volume-id ${v}`);
    }
  }
  for (const u of input.untagged) lines.push(`  Not proven to be this deployment's (no thonnas:* tags): ${u}`);
  return lines;
}

