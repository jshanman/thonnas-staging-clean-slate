import { deployNameKey } from '../cdk/env-profiles';
import {
  DescribeServicesCommand,
  DescribeTaskDefinitionCommand,
  ECSClient,
} from '@aws-sdk/client-ecs';
import type { ReleasedContainer } from '../stacks/released-container';
import { isReleasedContainerImage } from '../stacks/released-container';
import { wiringClusterName } from './ecs-fargate';

export async function loadReleasedFargateContainers(input: {
  region: string;
  env: string;
  projectName?: string;
  deploySlug?: string;
  components: string[];
}): Promise<Record<string, ReleasedContainer>> {
  const cluster = wiringClusterName(input.env, input.projectName);
  const ecs = new ECSClient({ region: input.region });
  const out: Record<string, ReleasedContainer> = {};
  for (const component of input.components) {
    const service = `${deployNameKey(input.env, input.deploySlug)}-${component}`;
    try {
      const described = await ecs.send(new DescribeServicesCommand({ cluster, services: [service] }));
      // @intent DescribeServices returns INACTIVE services too (ECS never purges the record), not
      // just the live ListServices set -- a service that failed to deploy and rolled back is
      // INACTIVE with desiredCount 0, but still has a taskDefinition reference. Treating that as
      // "already released" and carrying its (possibly broken, e.g. a secret ARN from a resource
      // that no longer exists) config forward creates a self-perpetuating trap: every subsequent
      // apply attempt inherits the same stale reference from the previous attempt's own failure.
      if (described.services?.[0]?.status !== 'ACTIVE') continue;
      const taskArn = described.services?.[0]?.taskDefinition;
      if (!taskArn) continue;
      const task = await ecs.send(new DescribeTaskDefinitionCommand({ taskDefinition: taskArn }));
      const container = task.taskDefinition?.containerDefinitions?.[0];
      const image = container?.image?.trim() ?? '';
      if (!isReleasedContainerImage(image)) continue;
      out[component] = {
        image,
        environment: (container?.environment ?? [])
          .filter((entry): entry is { name: string; value: string } => Boolean(entry.name))
          .map((entry) => ({ name: entry.name, value: entry.value ?? '' })),
        secrets: (container?.secrets ?? [])
          .filter((entry): entry is { name: string; valueFrom: string } => Boolean(entry.name && entry.valueFrom))
          .map((entry) => ({ name: entry.name, valueFrom: entry.valueFrom })),
      };
    } catch {
      // @intent Missing service on first apply is not an error
    }
  }
  return out;
}



