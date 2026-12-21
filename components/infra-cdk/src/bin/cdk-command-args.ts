import path from 'node:path';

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
}): string[] {
  const stackTarget = options.deployStackNames?.length ? options.deployStackNames : ['--all'];
  return [
    options.command,
    ...stackTarget,
    '--app',
    options.appArg,
    ...(options.command === 'deploy' ? ['--concurrency', String(CDK_DEPLOY_CONCURRENCY)] : []),
    '--context',
    `ThonnasProjectRoot=${options.projectRootForContext}`,
    '--outputs-file',
    path.join(options.outDir, 'cdk-outputs.json'),
    '--output',
    options.outDir,
    ...options.extraArgs.filter((a) => a !== '--all'),
  ];
}

