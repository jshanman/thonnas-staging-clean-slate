// @intent `destroy --purge`: remove what a CDK destroy deliberately leaves behind (Retain'd secrets,
// instances and EBS volumes with deleteOnTermination=false) plus the `thonnas config setup` secrets
// ({project}/{env}/... and {env}/...), which live outside any stack. Throwaway-environment tool only:
// the caller must refuse prod. Secrets are force-deleted (no recovery window) because a pending-deletion
// secret keeps billing $0.40/month until the window ends.
import {
  DeleteVolumeCommand,
  DescribeInstancesCommand,
  EC2Client,
  ModifyInstanceAttributeCommand,
  TerminateInstancesCommand,
  waitUntilInstanceTerminated,
} from '@aws-sdk/client-ec2';
import { DeleteSecretCommand, ListSecretsCommand, SecretsManagerClient } from '@aws-sdk/client-secrets-manager';
import type { RetainedResource } from './retained-resources';

export interface PurgeClients {
  ec2: Pick<EC2Client, 'send'>;
  secrets: Pick<SecretsManagerClient, 'send'>;
  /** Injectable so tests do not poll AWS. */
  waitInstanceTerminated?: (instanceId: string) => Promise<void>;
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

export function createPurgeClients(region: string): PurgeClients {
  const ec2 = new EC2Client({ region });
  return {
    ec2,
    secrets: new SecretsManagerClient({ region }),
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

/**
 * Delete retained secrets/volumes/instances (and their orphan-prone volumes) plus config secrets.
 * Unsupported retained types (databases, search domains, buckets) are reported as skipped, never deleted.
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
    else result.skipped.push(`${r.resourceType} ${id} (not purged automatically)`);
  }

  // @intent Config secrets belong to the whole env, so sweep them only on a FULL destroy; a partial
  // destroy must not delete the secrets of components that are still deployed.
  const prefixes = input.sweepConfigSecrets ? configSecretPrefixes(input.env, input.project, input.deploySlug, input.componentKeys) : [];
  if (prefixes.length === 0) return result;
  const seen = new Set<string>();
  let nextToken: string | undefined;
  do {
    const page = await clients.secrets.send(new ListSecretsCommand({ NextToken: nextToken, MaxResults: 100 }));
    for (const s of page.SecretList ?? []) {
      if (s.Name && s.ARN && prefixes.some((p) => s.Name!.startsWith(p)) && !seen.has(s.ARN)) {
        seen.add(s.ARN);
        await deleteSecret(clients, s.ARN, result);
      }
    }
    nextToken = page.NextToken;
  } while (nextToken);

  return result;
}

export function formatPurgeSummary(result: PurgeResult): string[] {
  const lines = [`[purge] deleted ${result.deleted.length}, skipped ${result.skipped.length}, failed ${result.failed.length}`];
  for (const d of result.deleted) lines.push(`  deleted: ${d}`);
  for (const s of result.skipped) lines.push(`  skipped: ${s}`);
  for (const f of result.failed) lines.push(`  FAILED: ${f}`);
  return lines;
}

