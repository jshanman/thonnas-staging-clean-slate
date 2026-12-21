#!/usr/bin/env node
// @intent Hydrate QUEUE_SNS_* exports from claims + env (no AWS calls)
import {
  buildEventsBusPlan,
  queueUrlMapFromPlan,
} from './events-bus-plan.ts';
import { LOCALSTACK_ACCOUNT_ID } from './claims-to-queues.ts';
import { resolveContainerEndpoint } from './emulator.ts';

type ResolverContext = {
  env: string;
  options?: Record<string, unknown>;
};

// @intent beta runs against LocalStack (not real SNS/SQS) same as local dev
function isLocalEnv(env: string): boolean {
  const lower = env.trim().toLowerCase();
  return lower === 'development' || lower === 'local' || lower === 'beta';
}

function resolveProjectRoot(): string {
  return process.env.THONNAS_PROJECT_ROOT?.trim() || process.env.THONNAS_ROOT?.trim() || process.cwd();
}

function resolveRegion(): string {
  return (
    process.env.QUEUE_SNS_REGION?.trim() ||
    process.env.INFRA_LOCALSTACK_REGION?.trim() ||
    process.env.AWS_REGION?.trim() ||
    process.env.AWS_DEFAULT_REGION?.trim() ||
    'us-east-1'
  );
}

function resolveAccountId(env: string): string {
  if (isLocalEnv(env)) {
    return process.env.QUEUE_SNS_ACCOUNT_ID?.trim() || LOCALSTACK_ACCOUNT_ID;
  }
  return (
    process.env.QUEUE_SNS_ACCOUNT_ID?.trim() ||
    process.env.CDK_DEFAULT_ACCOUNT?.trim() ||
    process.env.AWS_ACCOUNT_ID?.trim() ||
    process.env.INFRA_CDK_ACCOUNT_ID?.trim() ||
    ''
  );
}

function resolveEndpoint(env: string): string | undefined {
  if (!isLocalEnv(env)) return undefined;
  // @intent With the AWS Emulator selected the exported queue URLs and endpoint point at it; otherwise unchanged (LocalStack)
  return resolveContainerEndpoint(resolveProjectRoot());
}

function loadPlan(env: string) {
  const accountId = resolveAccountId(env);
  if (!accountId) {
    return undefined;
  }
  return buildEventsBusPlan({
    env,
    region: resolveRegion(),
    accountId,
    endpoint: resolveEndpoint(env),
    projectRoot: resolveProjectRoot(),
  });
}

/** @intent generate-endpoints resolver: field = topicArn | region | queueUrlMap */
export function derive(ctx: ResolverContext): { value: unknown; format?: 'string' | 'json' } | undefined {
  const field = typeof ctx.options?.field === 'string' ? ctx.options.field : 'topicArn';
  const plan = loadPlan(ctx.env);
  if (!plan) return undefined;
  if (field === 'region') return { value: plan.region };
  if (field === 'queueUrlMap') return { value: queueUrlMapFromPlan(plan), format: 'json' };
  return { value: plan.topicArn };
}

