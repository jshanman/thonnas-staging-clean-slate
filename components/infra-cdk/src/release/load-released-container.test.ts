import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { loadReleasedFargateContainers } from './load-released-container';

const mockSend = jest.fn();

jest.mock('@aws-sdk/client-ecs', () => {
  const actual = jest.requireActual('@aws-sdk/client-ecs') as typeof import('@aws-sdk/client-ecs');
  return {
    ...actual,
    ECSClient: jest.fn().mockImplementation(() => ({ send: mockSend })),
  };
});

const REGION = 'us-east-1';
const ENV = 'staging';

function mockDescribe(options: {
  status?: string;
  taskDefinition?: string;
  image?: string;
  environment?: Array<{ name: string; value: string }>;
  secrets?: Array<{ name: string; valueFrom: string }>;
}): void {
  mockSend.mockImplementation(async (cmd: unknown) => {
    const name = (cmd as { constructor: { name: string } }).constructor.name;
    if (name === 'DescribeServicesCommand') {
      if (!options.status) return { services: [] };
      return {
        services: [{ status: options.status, taskDefinition: options.taskDefinition ?? 'arn:td:1' }],
      };
    }
    if (name === 'DescribeTaskDefinitionCommand') {
      return {
        taskDefinition: {
          containerDefinitions: [
            {
              image: options.image,
              environment: options.environment ?? [],
              secrets: options.secrets ?? [],
            },
          ],
        },
      };
    }
    throw new Error(`unexpected ${name}`);
  });
}

describe('loadReleasedFargateContainers', () => {
  beforeEach(() => {
    mockSend.mockReset();
  });

  it('ignores an INACTIVE service even if it has a released-looking task definition', async () => {
    mockDescribe({
      status: 'INACTIVE',
      image: 'public.ecr.aws/nginx/nginx:1.27',
      secrets: [{ name: 'THONNAS_MQTT_USERNAME', valueFrom: 'arn:aws:secretsmanager:us-east-1:1:secret:stale-abc:username::' }],
    });
    const result = await loadReleasedFargateContainers({
      region: REGION,
      env: ENV,
      components: ['api-go'],
    });
    expect(result).toEqual({});
  });

  it('preserves config from an ACTIVE, genuinely released service', async () => {
    mockDescribe({
      status: 'ACTIVE',
      image: 'public.ecr.aws/nginx/nginx:1.27',
      environment: [{ name: 'FOO', value: 'bar' }],
      secrets: [{ name: 'THONNAS_MQTT_USERNAME', valueFrom: 'arn:aws:secretsmanager:us-east-1:1:secret:live-xyz:username::' }],
    });
    const result = await loadReleasedFargateContainers({
      region: REGION,
      env: ENV,
      components: ['api-go'],
    });
    expect(result['api-go']).toEqual({
      image: 'public.ecr.aws/nginx/nginx:1.27',
      environment: [{ name: 'FOO', value: 'bar' }],
      secrets: [{ name: 'THONNAS_MQTT_USERNAME', valueFrom: 'arn:aws:secretsmanager:us-east-1:1:secret:live-xyz:username::' }],
    });
  });

  it('skips a component with no service found at all (first apply)', async () => {
    mockDescribe({});
    const result = await loadReleasedFargateContainers({
      region: REGION,
      env: ENV,
      components: ['api-go'],
    });
    expect(result).toEqual({});
  });

  it('skips an ACTIVE service still on the pause placeholder image', async () => {
    mockDescribe({ status: 'ACTIVE', image: 'public.ecr.aws/eks-distro/kubernetes/pause:3.9' });
    const result = await loadReleasedFargateContainers({
      region: REGION,
      env: ENV,
      components: ['api-go'],
    });
    expect(result).toEqual({});
  });
});

