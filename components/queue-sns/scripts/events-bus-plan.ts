// @intent Aggregate every thonnas-events.json into one SNS topic plus SQS queue/DLQ plan
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import {
  claimsToQueuePlan,
  LOCALSTACK_ACCOUNT_ID,
  renderDlqName,
  renderQueueName,
  renderQueueUrl,
  renderTopicArn,
  renderTopicName,
  type EventClaimFile,
  type QueuePlan,
} from './claims-to-queues.ts';

const SKIP_DIR_NAMES = new Set([
  'node_modules',
  'dist',
  '.git',
  'generated',
  'coverage',
  '.next',
  '.turbo',
]);

export type EventsBusQueue = QueuePlan & {
  queueName: string;
  dlqName: string;
  queueUrl: string;
  queueArn: string;
  dlqArn: string;
};

export type EventsBusPlan = {
  env: string;
  region: string;
  accountId: string;
  endpoint?: string;
  topicName: string;
  topicArn: string;
  queues: EventsBusQueue[];
};

export type EventsBusPlanOptions = {
  env: string;
  region?: string;
  accountId?: string;
  endpoint?: string;
  projectRoot: string;
  /** Wins over THONNAS_PROJECT_NAME and root thonnas-package.json name */
  projectName?: string;
};

// @intent Caller override, then THONNAS_PROJECT_NAME, then root thonnas-package.json name
export function resolveBusProjectName(projectRoot: string, explicit?: string): string | undefined {
  if (explicit?.trim()) return explicit.trim();
  const fromEnv = process.env.THONNAS_PROJECT_NAME?.trim();
  if (fromEnv) return fromEnv;
  try {
    const pkgPath = path.join(projectRoot, 'thonnas-package.json');
    const parsed = JSON.parse(readFileSync(pkgPath, 'utf8')) as { name?: unknown };
    if (typeof parsed.name === 'string' && parsed.name.trim()) return parsed.name.trim();
  } catch {
    // missing or invalid package file — names stay env-code-only
  }
  return undefined;
}

// @intent beta runs against LocalStack (not real SNS/SQS) same as local dev
function isLocalEnv(env: string): boolean {
  const lower = env.trim().toLowerCase();
  return lower === 'development' || lower === 'local' || lower === 'beta';
}

function walkEventClaimFiles(rootDir: string): string[] {
  const found: string[] = [];
  const walk = (dir: string): void => {
    let entries: ReturnType<typeof readdirSync>;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (SKIP_DIR_NAMES.has(entry.name)) continue;
        walk(full);
        continue;
      }
      if (entry.isFile() && entry.name === 'thonnas-events.json') {
        found.push(full);
      }
    }
  };
  try {
    if (statSync(rootDir).isDirectory()) walk(rootDir);
  } catch {
    return [];
  }
  return found.sort((a, b) => a.localeCompare(b));
}

function relativePath(rootDir: string, filePath: string): string {
  return path.relative(rootDir, filePath).replace(/\\/g, '/');
}

/** @intent Discover claim files and merge one queue per consumerId (duplicate ids throw) */
export function collectQueuePlansFromProject(projectRoot: string): QueuePlan[] {
  const files = walkEventClaimFiles(projectRoot);
  const owners = new Map<string, string>();
  const merged = new Map<string, QueuePlan>();
  for (const filePath of files) {
    let parsed: EventClaimFile;
    try {
      parsed = JSON.parse(readFileSync(filePath, 'utf8')) as EventClaimFile;
    } catch (error) {
      throw new Error(
        `Failed to parse ${relativePath(projectRoot, filePath)}: ${(error as Error).message}`,
      );
    }
    const plans = claimsToQueuePlan(parsed);
    for (const plan of plans) {
      const prior = owners.get(plan.consumerId);
      if (prior && prior !== filePath) {
        throw new Error(
          `Duplicate consumerId "${plan.consumerId}" in ${relativePath(projectRoot, filePath)} (already ${relativePath(projectRoot, prior)})`,
        );
      }
      owners.set(plan.consumerId, filePath);
      merged.set(plan.consumerId, plan);
    }
  }
  return [...merged.values()].sort((a, b) => a.consumerId.localeCompare(b.consumerId));
}

/** @intent Build the apply-ready topic/queue/DLQ plan from installed claims */
export function buildEventsBusPlan(options: EventsBusPlanOptions): EventsBusPlan {
  const env = options.env.trim() || 'development';
  const region = (options.region ?? 'us-east-1').trim() || 'us-east-1';
  const accountId =
    (options.accountId ?? (isLocalEnv(env) ? LOCALSTACK_ACCOUNT_ID : '')).trim() ||
    (isLocalEnv(env) ? LOCALSTACK_ACCOUNT_ID : '');
  if (!accountId) {
    throw new Error(
      `QUEUE_SNS account id is required for env "${env}". Set CDK_DEFAULT_ACCOUNT or AWS_ACCOUNT_ID.`,
    );
  }
  const endpoint = options.endpoint?.trim() || undefined;
  const projectName = resolveBusProjectName(options.projectRoot, options.projectName);
  const topicName = renderTopicName(env, projectName);
  const queuePlans = collectQueuePlansFromProject(options.projectRoot);
  const queues: EventsBusQueue[] = queuePlans.map((plan) => {
    const queueName = renderQueueName(env, plan.consumerId, projectName);
    const dlqName = renderDlqName(env, plan.consumerId, projectName);
    return {
      ...plan,
      queueName,
      dlqName,
      queueUrl: renderQueueUrl(region, accountId, queueName, endpoint),
      queueArn: `arn:aws:sqs:${region}:${accountId}:${queueName}`,
      dlqArn: `arn:aws:sqs:${region}:${accountId}:${dlqName}`,
    };
  });
  return {
    env,
    region,
    accountId,
    ...(endpoint ? { endpoint } : {}),
    topicName,
    topicArn: renderTopicArn(region, accountId, env, projectName),
    queues,
  };
}

export function queueUrlMapFromPlan(plan: EventsBusPlan): Record<string, string> {
  return Object.fromEntries(plan.queues.map((queue) => [queue.consumerId, queue.queueUrl]));
}

