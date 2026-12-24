import {
  DescribeTasksCommand,
  type DescribeTasksCommandOutput,
  ECSClient,
  RunTaskCommand,
  waitUntilTasksStopped,
} from '@aws-sdk/client-ecs';
import { DescribeSecurityGroupsCommand, DescribeSubnetsCommand, DescribeVpcsCommand, EC2Client } from '@aws-sdk/client-ec2';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { BindingResult } from './bindings';
import { releaseNameKey, releaseAccountNameKey, type ReleaseContext } from './context';
import { buildEnvProfile } from '../cdk/env-profiles';
import { wiringClusterName } from './ecs-fargate';
import { releaseRunnerFamily, releaseRunnerSecurityGroupName } from '../stacks/release-runner-stack';

const execFileAsync = promisify(execFile);

// @intent Injectable so tests never need to mock child_process globally -- same pattern as
// cfn-ownership.ts's AwsCliRunner.
export type GitCliRunner = (args: string[], cwd: string) => Promise<string>;

export const defaultGitCliRunner: GitCliRunner = async (args, cwd) => {
  const { stdout } = await execFileAsync('git', args, { cwd, timeout: 15000 });
  return stdout.trim();
};

export interface ReleaseRunnerGitContext {
  remoteUrl: string;
  ref: string;
}

// @intent FEAT-013 Phase 3.6 / Section 26.8: the release runner needs the deploying project's
// own files, which a bare Fargate container has no way to get on its own. The dispatcher (which
// already runs from a real checkout -- a CI runner, or an operator's own machine) resolves its
// own current git remote + ref, so the entrypoint can clone exactly that state.
export async function resolveGitContext(
  projectRoot: string,
  runner: GitCliRunner = defaultGitCliRunner,
): Promise<ReleaseRunnerGitContext | { error: string }> {
  try {
    const [remoteUrl, ref] = await Promise.all([
      runner(['remote', 'get-url', 'origin'], projectRoot),
      runner(['rev-parse', 'HEAD'], projectRoot),
    ]);
    if (!remoteUrl || !ref) {
      return { error: `release runner: "${projectRoot}" has no git remote "origin" or no HEAD commit.` };
    }
    return { remoteUrl, ref };
  } catch (error) {
    return {
      error: `release runner: "${projectRoot}" is not a git checkout this dispatch can clone from (${error instanceof Error ? error.message : String(error)}). The release-runner container needs the project's own files and cannot run without them.`,
    };
  }
}

// @intent FEAT-013 Phase 3.5 / Section 26: dispatch a managed-strategy binding's
// releaseCommand/seedCommand/rollbackCommand through the shared release-runner task, with a
// structured distinction between "the release runner itself failed to dispatch" and "the
// dispatched command exited non-zero" (Section 26.7's 2nd open question).

export type ReleaseRunnerCommandKind = 'release' | 'seed' | 'rollback';

export type ReleaseRunnerOutcome = 'dispatch-failed' | 'command-failed' | 'succeeded';

export interface ReleaseRunnerDispatchResult {
  ok: boolean;
  outcome: ReleaseRunnerOutcome;
  message: string;
  taskArn?: string;
  exitCode?: number;
  logGroupName?: string;
  logStreamName?: string;
}

// @intent Extras read off ctx.extras for a managed-strategy binding declaring release/seed/
// rollback commands (nested under extras, not as top-level strategy-slot siblings, matching
// this codebase's own convention for every other implementation-specific field -- see
// load-target.ts's StrategySlot, which only ever surfaces .key/.extras generically).
export interface ReleaseRunnerCommandExtras {
  releaseCommand?: string;
  seedCommand?: string;
  rollbackCommand?: string;
}

export function readReleaseRunnerCommand(
  ctx: ReleaseContext,
  kind: ReleaseRunnerCommandKind,
): string | undefined {
  const extras = ctx.extras as ReleaseRunnerCommandExtras | undefined;
  const value = kind === 'release' ? extras?.releaseCommand : kind === 'seed' ? extras?.seedCommand : extras?.rollbackCommand;
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

// @intent Resolve by naming convention + direct AWS API calls, matching ecs-fargate.ts's own
// style (wiringClusterName, resolveEcsReleaseIds) -- never a stored ARN or SSM lookup.
async function resolveNetworkConfig(
  ec2: EC2Client,
  envKey: string,
  nameKey: string,
  projectName?: string,
): Promise<
  | { subnets: string[]; securityGroupId: string }
  | { error: string }
> {
  // @intent Every project's env VPC is tagged Name={env}-vpc, so that tag alone picks an arbitrary
  // project's VPC in a shared account. The Networking stack name is unique to this project+env.
  const networkingStack = `${buildEnvProfile(envKey, [], undefined, projectName).networkingStackPrefix}Networking`;
  const vpcs = await ec2.send(
    new DescribeVpcsCommand({
      Filters: [
        { Name: 'tag:Name', Values: [`${envKey}-vpc`] },
        { Name: 'tag:aws:cloudformation:stack-name', Values: [networkingStack] },
      ],
    }),
  );
  const vpcId = vpcs.Vpcs?.[0]?.VpcId;
  if (!vpcId) {
    return { error: `release runner: no VPC named ${envKey}-vpc found for stack ${networkingStack}. Apply first.` };
  }
  const subnets = await ec2.send(
    new DescribeSubnetsCommand({
      Filters: [
        { Name: 'vpc-id', Values: [vpcId] },
        { Name: 'tag:aws-cdk:subnet-type', Values: ['Private'] },
      ],
    }),
  );
  const subnetIds = (subnets.Subnets ?? []).map((s) => s.SubnetId).filter((id): id is string => Boolean(id));
  if (subnetIds.length === 0) {
    return { error: `release runner: no private subnets found in VPC ${vpcId}. Apply first.` };
  }
  const sgName = releaseRunnerSecurityGroupName(nameKey);
  const sgs = await ec2.send(
    new DescribeSecurityGroupsCommand({
      Filters: [
        { Name: 'group-name', Values: [sgName] },
        { Name: 'vpc-id', Values: [vpcId] },
      ],
    }),
  );
  const securityGroupId = sgs.SecurityGroups?.[0]?.GroupId;
  if (!securityGroupId) {
    return {
      error: `release runner: no security group named ${sgName} found. Apply first (requires a component to declare releaseCommand/seedCommand/rollbackCommand).`,
    };
  }
  return { subnets: subnetIds, securityGroupId };
}

// @intent Container-level exit code/reason, not the task-level stoppedReason -- distinguishes
// "the runner dispatched and ran the command, which then failed" from an ECS-level dispatch
// failure (capacity, networking, image pull) that never got to run the command at all.
function readContainerOutcome(description: DescribeTasksCommandOutput): { exitCode?: number; reason?: string } {
  const container = description.tasks?.[0]?.containers?.[0];
  return { exitCode: container?.exitCode, reason: container?.reason };
}

export async function dispatchReleaseRunnerCommand(
  ctx: ReleaseContext,
  kind: ReleaseRunnerCommandKind,
  command: string,
  gitRunner: GitCliRunner = defaultGitCliRunner,
): Promise<ReleaseRunnerDispatchResult> {
  const region = process.env.AWS_REGION || process.env.CDK_DEFAULT_REGION || 'us-east-1';
  const ecs = new ECSClient({ region });
  const ec2 = new EC2Client({ region });
  const projectName =
    (typeof ctx.extras?.projectName === 'string' && ctx.extras.projectName.trim()) ||
    process.env.THONNAS_PROJECT_NAME?.trim() ||
    undefined;
  const cluster = wiringClusterName(ctx.env, projectName);
  const network = await resolveNetworkConfig(ec2, ctx.env, releaseNameKey(ctx), projectName);
  if ('error' in network) {
    return { ok: false, outcome: 'dispatch-failed', message: network.error };
  }
  // @intent Fail closed, not a container that could never succeed anyway (Section 26.8) --
  // the release runner has no other way to get the deploying project's own files.
  const gitContext = await resolveGitContext(ctx.projectRoot, gitRunner);
  if ('error' in gitContext) {
    return { ok: false, outcome: 'dispatch-failed', message: gitContext.error };
  }
  // @intent Relayed from the dispatcher's own environment, never minted here -- the CI runner
  // (or operator's shell) already has both (Section 26.8). AWS_REGION specifically: ECS Fargate
  // does not auto-inject it the way Lambda does, and the container's own `thonnas config
  // resolve` (entrypoint.sh) needs it to reach Secrets Manager for the real managed-connection
  // credentials -- same region the dispatcher itself already resolved above for its own ECS/EC2
  // clients, so there is no second place this could come from.
  const environment = [
    { name: 'GIT_REMOTE_URL', value: gitContext.remoteUrl },
    { name: 'GIT_REF', value: gitContext.ref },
    { name: 'AWS_REGION', value: region },
    ...(process.env.GITHUB_TOKEN ? [{ name: 'GITHUB_TOKEN', value: process.env.GITHUB_TOKEN }] : []),
    ...(process.env.THONNAS_REGISTRY_AUTH_TOKEN
      ? [{ name: 'THONNAS_REGISTRY_AUTH_TOKEN', value: process.env.THONNAS_REGISTRY_AUTH_TOKEN }]
      : []),
  ];
  let runResult;
  try {
    runResult = await ecs.send(
      new RunTaskCommand({
        cluster,
        taskDefinition: releaseRunnerFamily(releaseAccountNameKey(ctx)),
        launchType: 'FARGATE',
        networkConfiguration: {
          awsvpcConfiguration: {
            subnets: network.subnets,
            securityGroups: [network.securityGroupId],
            assignPublicIp: 'DISABLED',
          },
        },
        overrides: {
          containerOverrides: [{ name: 'release-runner', command: ['sh', '-c', command], environment }],
        },
      }),
    );
  } catch (error) {
    return {
      ok: false,
      outcome: 'dispatch-failed',
      message: `release runner failed to dispatch (${kind}Command): ${error instanceof Error ? error.message : String(error)}`,
    };
  }
  const failure = runResult.failures?.[0];
  if (failure || !runResult.tasks?.[0]?.taskArn) {
    return {
      ok: false,
      outcome: 'dispatch-failed',
      message: `release runner failed to dispatch (${kind}Command): ${failure?.reason ?? 'RunTask returned no task.'}`,
    };
  }
  const taskArn = runResult.tasks[0].taskArn;
  try {
    await waitUntilTasksStopped({ client: ecs, maxWaitTime: 600 }, { cluster, tasks: [taskArn] });
  } catch (error) {
    return {
      ok: false,
      outcome: 'dispatch-failed',
      message: `release runner (${kind}Command) did not stop within the wait window: ${error instanceof Error ? error.message : String(error)}. Task: ${taskArn}`,
      taskArn,
    };
  }
  const described = await ecs.send(new DescribeTasksCommand({ cluster, tasks: [taskArn] }));
  const { exitCode, reason } = readContainerOutcome(described);
  const logGroupName = `release-runner`;
  if (exitCode === 0) {
    return {
      ok: true,
      outcome: 'succeeded',
      message: `${kind}Command succeeded (task ${taskArn}).`,
      taskArn,
      exitCode,
      logGroupName,
    };
  }
  if (exitCode === undefined) {
    // @intent Container never reported an exit code at all (e.g. stopped before starting,
    // CannotPullContainerError) -- an ECS/infra-level dispatch failure, not the command's own.
    return {
      ok: false,
      outcome: 'dispatch-failed',
      message: `release runner (${kind}Command) stopped without a container exit code: ${reason ?? 'unknown reason'}. Task: ${taskArn}`,
      taskArn,
      logGroupName,
    };
  }
  return {
    ok: false,
    outcome: 'command-failed',
    message: `${kind}Command exited ${exitCode} (task ${taskArn}): ${reason ?? 'see release-runner CloudWatch logs'}.`,
    taskArn,
    exitCode,
    logGroupName,
  };
}

function toBindingResult(binding: string, result: ReleaseRunnerDispatchResult): BindingResult {
  return {
    ok: result.ok,
    kind: result.ok ? 'released' : 'unknown',
    binding,
    message: result.message,
  };
}

// @intent Dispatch releaseCommand, then (non-production only) seedCommand after it succeeds --
// never before, since seed data cannot be written into tables a migration hasn't created yet
// (Section 26.3 point 3, Section 26.4).
export async function releaseManagedBinding(
  ctx: ReleaseContext,
  binding: string,
  gitRunner: GitCliRunner = defaultGitCliRunner,
): Promise<BindingResult> {
  const releaseCommand = readReleaseRunnerCommand(ctx, 'release');
  if (!releaseCommand) {
    return {
      ok: true,
      kind: 'noop',
      binding,
      from: null,
      to: 'noop',
      message: `Binding ${binding} declares no releaseCommand; apply-only, same as before this mechanism existed.`,
    };
  }
  const released = await dispatchReleaseRunnerCommand(ctx, 'release', releaseCommand, gitRunner);
  if (!released.ok) return toBindingResult(binding, released);
  const seedCommand = ctx.env !== 'production' ? readReleaseRunnerCommand(ctx, 'seed') : undefined;
  if (!seedCommand) {
    return { ok: true, kind: 'released', binding, message: released.message };
  }
  const seeded = await dispatchReleaseRunnerCommand(ctx, 'seed', seedCommand, gitRunner);
  if (!seeded.ok) return toBindingResult(binding, seeded);
  return { ok: true, kind: 'released', binding, message: `${released.message} ${seeded.message}` };
}

export async function rollbackManagedBinding(
  ctx: ReleaseContext,
  binding: string,
  gitRunner: GitCliRunner = defaultGitCliRunner,
): Promise<BindingResult> {
  const rollbackCommand = readReleaseRunnerCommand(ctx, 'rollback');
  if (!rollbackCommand) {
    return {
      ok: true,
      kind: 'noop',
      binding,
      from: null,
      to: 'noop',
      message: `Binding ${binding} declares no rollbackCommand; rollback is a no-op, same as before this mechanism existed.`,
    };
  }
  const result = await dispatchReleaseRunnerCommand(ctx, 'rollback', rollbackCommand, gitRunner);
  return toBindingResult(binding, result);
}

