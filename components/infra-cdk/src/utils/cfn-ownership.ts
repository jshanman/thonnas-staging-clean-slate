// @intent Ask CloudFormation which stack (if any) owns a physical resource
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export type AwsCliRunner = (args: string[]) => Promise<string>;

export const defaultAwsCliRunner: AwsCliRunner = async (args) => {
  const { stdout } = await execFileAsync('aws', args, { timeout: 30000, maxBuffer: 16 * 1024 * 1024 });
  return stdout;
};

const errorText = (err: unknown): string => {
  if (err && typeof err === 'object') {
    const e = err as { stderr?: unknown; message?: unknown };
    return `${String(e.stderr ?? '')} ${String(e.message ?? '')}`;
  }
  return String(err);
};

/**
 * @intent Owning stack name, null when no live stack owns it (none lists it, or the one that does
 * already let go of it), undefined when ownership is unknown.
 * Callers must treat undefined as "owned": importing a stack-owned resource drops it from its
 * template and CloudFormation deletes it.
 */
export async function owningStackName(
  physicalResourceId: string,
  region: string,
  run: AwsCliRunner = defaultAwsCliRunner,
): Promise<string | null | undefined> {
  try {
    const stdout = await run([
      'cloudformation',
      'describe-stack-resources',
      '--region',
      region,
      '--physical-resource-id',
      physicalResourceId,
      '--query',
      'StackResources[0].[StackName,ResourceStatus]',
      '--output',
      'json',
    ]);
    const parsed = JSON.parse(stdout || 'null') as unknown;
    const [stackName, status] = Array.isArray(parsed) ? (parsed as unknown[]) : [parsed, undefined];
    // @intent A stack that skipped the resource on delete/rollback (DeletionPolicy: Retain) no longer
    // manages it -- e.g. a failed first create leaves the stack in ROLLBACK_COMPLETE with its retained
    // log group and ECR repository marked DELETE_SKIPPED. That is an orphan, not an owner.
    if (typeof status === 'string' && /^DELETE_(SKIPPED|COMPLETE)$/.test(status)) return null;
    return typeof stackName === 'string' && stackName ? stackName : undefined;
  } catch (err) {
    return /does not exist/i.test(errorText(err)) ? null : undefined;
  }
}

