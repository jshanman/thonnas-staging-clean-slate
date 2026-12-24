// @intent Detect whether the target account/region has already been CDK bootstrapped
import { CloudFormationClient, DescribeStacksCommand } from '@aws-sdk/client-cloudformation';
import { SSMClient, GetParameterCommand } from '@aws-sdk/client-ssm';

const BOOTSTRAP_PARAMETER = '/cdk-bootstrap/hnb659fds/version';
const BOOTSTRAP_STACK_NAME = 'CDKToolkit';
const HEALTHY_STACK_STATUSES = new Set(['CREATE_COMPLETE', 'UPDATE_COMPLETE', 'UPDATE_ROLLBACK_COMPLETE']);
const bootstrapCache = new Map<string, boolean>();

export class BootstrapPermissionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BootstrapPermissionError';
  }
}

export interface BootstrapCheckDeps {
  ssm?: Pick<SSMClient, 'send'>;
  cloudFormation?: Pick<CloudFormationClient, 'send'>;
}

export interface BootstrapCheckOptions {
  /**
   * Also accept a healthy CDKToolkit CloudFormation stack when the SSM version parameter is absent.
   * Used only for the AWS Emulator; real-AWS behavior is unchanged.
   */
  cloudFormationFallback?: boolean;
  deps?: BootstrapCheckDeps;
}

const createSsmClient = (region: string): SSMClient => {
  return new SSMClient({ region });
};

const errorName = (error: unknown): string | undefined =>
  error && typeof error === 'object' && 'name' in error ? String((error as { name?: unknown }).name) : undefined;

// @intent Treat a healthy CDKToolkit stack as bootstrapped; a missing stack means not bootstrapped
const hasHealthyToolkitStack = async (
  region: string,
  client: Pick<CloudFormationClient, 'send'> = new CloudFormationClient({ region }),
): Promise<boolean> => {
  try {
    const result = await client.send(new DescribeStacksCommand({ StackName: BOOTSTRAP_STACK_NAME }));
    const status = result.Stacks?.[0]?.StackStatus;
    return Boolean(status && HEALTHY_STACK_STATUSES.has(status));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (errorName(error) === 'ValidationError' && /does not exist/i.test(message)) return false;
    throw error;
  }
};

export const isBootstrapped = async (
  accountId: string,
  region: string,
  options: BootstrapCheckOptions = {},
): Promise<boolean> => {
  const cacheKey = `${accountId}:${region}`;
  if (bootstrapCache.has(cacheKey)) {
    return bootstrapCache.get(cacheKey)!;
  }

  const client = options.deps?.ssm ?? createSsmClient(region);
  try {
    await client.send(
      new GetParameterCommand({
        Name: BOOTSTRAP_PARAMETER,
      }),
    );
    bootstrapCache.set(cacheKey, true);
    return true;
  } catch (error) {
    const name = errorName(error);
    const message = error instanceof Error ? error.message : String(error);

    if (name === 'ParameterNotFound') {
      const viaStack = options.cloudFormationFallback
        ? await hasHealthyToolkitStack(region, options.deps?.cloudFormation)
        : false;
      bootstrapCache.set(cacheKey, viaStack);
      return viaStack;
    }

    if (name === 'AccessDeniedException' || /AccessDenied/i.test(message)) {
      throw new BootstrapPermissionError(
        `Unable to read ${BOOTSTRAP_PARAMETER} in region ${region}. The AWS credentials must include the ssm:GetParameter permission.`,
      );
    }

    if (name === 'UnrecognizedClientException') {
      throw new BootstrapPermissionError(
        `AWS credentials were rejected while checking ${BOOTSTRAP_PARAMETER}. Verify that the access key is valid and has ssm:GetParameter.`,
      );
    }

    throw error;
  }
};

export const markBootstrapped = (accountId: string, region: string): void => {
  bootstrapCache.set(`${accountId}:${region}`, true);
};

/** Test helper: the cache is module-level, so tests reset it between cases. */
export const resetBootstrapCacheForTest = (): void => {
  bootstrapCache.clear();
};

