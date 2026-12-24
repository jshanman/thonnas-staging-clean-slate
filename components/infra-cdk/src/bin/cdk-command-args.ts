import path from 'node:path';
import { STACK_TAGS_CONTEXT_KEY, formatStackTagsContext } from '../cdk/stack-tags';

// @intent CDK's own stack-level parallelism, off by default (concurrency 1). For deploy this is
// purely additive -- real latency on a ~20-stack env comes from unrelated stacks (e.g. two
// independent fleet bootstraps) waiting on each other for no reason, not from any correctness
// requirement. Deliberately NOT applied to destroy: a real teardown hit a case where the shared
// Wiring/EcsSharedStack was torn down concurrently with (and before) its dependent ECS service
// stacks, failing with ECS's own ClusterContainsServicesException -- the cluster reference those
// stacks hold apparently isn't tracked by CDK's automatic cross-stack dependency detection the
// same way deploy's ordering relies on. Destroy is infrequent enough that staying serial (and
// therefore provably safe) costs little.
export const CDK_DEPLOY_CONCURRENCY = 4;

export function buildCdkCommandArgs(options: {
  command: 'deploy' | 'destroy';
  appArg: string;
  projectRootForContext: string;
  outDir: string;
  extraArgs: string[];
  deployStackNames?: string[];
  /** Stack tags (deploy only), handed to the CDK app as context so it can tag each stack itself. Destroy finds an env's stacks by these, so every apply must set them. */
  stackTags?: Record<string, string>;
}): string[] {
  const stackTarget = options.deployStackNames?.length ? options.deployStackNames : ['--all'];
  return [
    options.command,
    ...stackTarget,
    '--app',
    options.appArg,
    ...(options.command === 'deploy' ? ['--concurrency', String(CDK_DEPLOY_CONCURRENCY)] : []),
    ...(options.command === 'deploy'
      && Object.keys(options.stackTags ?? {}).length > 0
      ? ['--context', `${STACK_TAGS_CONTEXT_KEY}=${formatStackTagsContext(options.stackTags ?? {})}`]
      : []),
    '--context',
    `ThonnasProjectRoot=${options.projectRootForContext}`,
    '--outputs-file',
    path.join(options.outDir, 'cdk-outputs.json'),
    '--output',
    options.outDir,
    ...options.extraArgs.filter((a) => a !== '--all'),
  ];
}

