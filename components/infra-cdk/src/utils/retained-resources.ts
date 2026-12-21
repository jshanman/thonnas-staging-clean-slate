// @intent Surface resources a stack destroy will NOT remove, so an operator sees it immediately
// instead of hitting a cryptic downstream error (e.g. a security group "has a dependent object")
// minutes or runs later with no link back to the real cause.
import {
  CloudFormationClient,
  DescribeStackResourcesCommand,
  GetTemplateCommand,
} from '@aws-sdk/client-cloudformation';

export interface RetainedResource {
  stackName: string;
  logicalId: string;
  resourceType: string;
  physicalResourceId?: string;
}

/**
 * @intent Inspect a stack's template for DeletionPolicy/UpdateReplacePolicy: Retain before it is
 * destroyed -- once DELETE_COMPLETE, the template and physical IDs are no longer retrievable, so
 * this must run BEFORE the destroy command, not after.
 */
export async function findRetainedResources(
  stackName: string,
  region: string,
  cfn: CloudFormationClient = new CloudFormationClient({ region }),
): Promise<RetainedResource[]> {
  let template: Record<string, unknown>;
  try {
    const got = await cfn.send(new GetTemplateCommand({ StackName: stackName }));
    template = JSON.parse(got.TemplateBody || '{}') as Record<string, unknown>;
  } catch {
    return [];
  }
  const resources = (template.Resources ?? {}) as Record<string, { Type?: string; DeletionPolicy?: string; UpdateReplacePolicy?: string }>;
  const retainedLogicalIds = Object.entries(resources)
    .filter(([, def]) => def?.DeletionPolicy === 'Retain' || def?.UpdateReplacePolicy === 'Retain')
    .map(([logicalId, def]) => ({ logicalId, resourceType: def?.Type || 'Unknown' }));
  if (retainedLogicalIds.length === 0) return [];

  let physicalIds: Record<string, string> = {};
  try {
    const described = await cfn.send(new DescribeStackResourcesCommand({ StackName: stackName }));
    for (const r of described.StackResources ?? []) {
      if (r.LogicalResourceId && r.PhysicalResourceId) physicalIds[r.LogicalResourceId] = r.PhysicalResourceId;
    }
  } catch {
    // @intent Physical IDs are a convenience, not required -- still report logical/type on failure
  }

  return retainedLogicalIds.map(({ logicalId, resourceType }) => ({
    stackName,
    logicalId,
    resourceType,
    physicalResourceId: physicalIds[logicalId],
  }));
}

/** @intent One line per stack scanned so callers can log a clear, actionable summary at the end of a destroy run. */
export function formatRetainedResourcesWarning(all: RetainedResource[]): string[] {
  if (all.length === 0) return [];
  const lines = [
    `⚠ ${all.length} resource(s) with DeletionPolicy: Retain were NOT deleted and still exist in AWS:`,
  ];
  for (const r of all) {
    lines.push(
      `  - ${r.stackName} / ${r.logicalId} (${r.resourceType})${r.physicalResourceId ? `: ${r.physicalResourceId}` : ''}`,
    );
  }
  lines.push(
    '  If this is a throwaway/test environment, delete these manually -- they will otherwise block a future apply with a cross-resource dependency error. If this is a production-safety policy, no action is needed.',
  );
  return lines;
}

