// @intent Map thonnas-events.json subscribers to one SQS queue plus SNS filter each

export type EventSubscribeClaim = {
  consumerId: string;
  events: string[];
  filter?: {
    eventType?: string[];
    aggregateId?: string[];
  };
};

export type EventClaimFile = {
  publishes?: unknown;
  subscribes?: EventSubscribeClaim[];
};

export type QueuePlan = {
  consumerId: string;
  queueNameTemplate: string;
  filterPolicy: {
    eventType: string[];
    aggregateId?: string[];
  };
};

/** {env} is the 2-char env code; {project} is omitted when unset */
export const QUEUE_NAME_TEMPLATE = '{project}-{env}-thonnas-{consumerId}';
export const DLQ_NAME_TEMPLATE = '{project}-{env}-thonnas-{consumerId}-dlq';
export const TOPIC_NAME_TEMPLATE = '{project}-{env}-thonnas-events';
export const LOCALSTACK_ACCOUNT_ID = '000000000000';
export const DEFAULT_MAX_RECEIVE_COUNT = 5;
export const DEFAULT_VISIBILITY_TIMEOUT_SECONDS = 60;
export const SQS_NAME_MAX_LENGTH = 80;

const ENV_CODES: Record<string, string> = {
  development: 'dv',
  local: 'dv',
  dev: 'dv',
  staging: 'st',
  production: 'pd',
  prod: 'pd',
  beta: 'bt',
};

// @intent Collapse canonical env names to 2 chars so project + consumerId fit SQS 80
export function envCode(env: string): string {
  const key = env.trim().toLowerCase();
  if (ENV_CODES[key]) return ENV_CODES[key];
  const compact = key.replace(/[^a-z0-9]/g, '');
  if (compact.length >= 2) return compact.slice(0, 2);
  if (compact.length === 1) return compact;
  return 'xx';
}

// @intent SNS/SQS-safe project segment (no slash); @scope/name → name
export function sanitizeBusProjectName(projectName?: string): string {
  if (!projectName?.trim()) return '';
  const leaf = projectName.trim().split('/').pop() ?? '';
  const unscoped = leaf.startsWith('@') ? leaf.slice(1) : leaf;
  return unscoped
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 32);
}

function assertSqsName(name: string, kind: string): string {
  if (name.length > SQS_NAME_MAX_LENGTH) {
    throw new Error(
      `${kind} "${name}" is ${name.length} chars; SQS names must be <= ${SQS_NAME_MAX_LENGTH}. Shorten project or consumerId.`,
    );
  }
  return name;
}

function renderBusName(env: string, projectName: string | undefined, suffix: string): string {
  const code = envCode(env);
  const project = sanitizeBusProjectName(projectName);
  const prefix = project ? `${project}-${code}` : code;
  return `${prefix}-thonnas-${suffix}`;
}

/** @intent One SNS topic per project env; {env} in the template is the 2-char code */
export function renderTopicName(env: string, projectName?: string): string {
  return renderBusName(env, projectName, 'events');
}

/** @intent SQS queue name for a consumerId (SQS 80-char cap) */
export function renderQueueName(env: string, consumerId: string, projectName?: string): string {
  return assertSqsName(renderBusName(env, projectName, consumerId), 'SQS queue');
}

/** @intent SQS dead-letter queue name for a consumerId */
export function renderDlqName(env: string, consumerId: string, projectName?: string): string {
  return assertSqsName(renderBusName(env, projectName, `${consumerId}-dlq`), 'SQS DLQ');
}

/** @intent SNS topic ARN from region, account, env, and optional project */
export function renderTopicArn(
  region: string,
  accountId: string,
  env: string,
  projectName?: string,
): string {
  return `arn:aws:sns:${region}:${accountId}:${renderTopicName(env, projectName)}`;
}

/** @intent SQS queue ARN from region, account, and name */
export function renderQueueArn(region: string, accountId: string, queueName: string): string {
  return `arn:aws:sqs:${region}:${accountId}:${queueName}`;
}

/** @intent In-cluster LocalStack URL, otherwise AWS SQS HTTPS URL */
export function renderQueueUrl(
  region: string,
  accountId: string,
  queueName: string,
  endpoint?: string,
): string {
  if (endpoint && endpoint.trim()) {
    return `${endpoint.replace(/\/$/, '')}/${accountId}/${queueName}`;
  }
  return `https://sqs.${region}.amazonaws.com/${accountId}/${queueName}`;
}

/** @intent Derive one queue and filter policy per consumerId from slice claims */
export function claimsToQueuePlan(claim: EventClaimFile): QueuePlan[] {
  const subs = Array.isArray(claim.subscribes) ? claim.subscribes : [];
  const byId = new Map<string, QueuePlan>();
  for (const sub of subs) {
    if (!sub || typeof sub.consumerId !== 'string' || !sub.consumerId.trim()) continue;
    const eventType = [
      ...(Array.isArray(sub.filter?.eventType) ? sub.filter.eventType : []),
      ...(Array.isArray(sub.events) ? sub.events : []),
    ]
      .filter((id) => typeof id === 'string' && id.trim())
      .map((id) => id.trim());
    const uniqueTypes = [...new Set(eventType)];
    const aggregateId = Array.isArray(sub.filter?.aggregateId)
      ? sub.filter.aggregateId.filter((id) => typeof id === 'string' && id.trim())
      : undefined;
    const existing = byId.get(sub.consumerId);
    if (existing) {
      existing.filterPolicy.eventType = [...new Set([...existing.filterPolicy.eventType, ...uniqueTypes])];
      continue;
    }
    byId.set(sub.consumerId, {
      consumerId: sub.consumerId,
      queueNameTemplate: QUEUE_NAME_TEMPLATE,
      filterPolicy: {
        eventType: uniqueTypes,
        ...(aggregateId && aggregateId.length > 0 ? { aggregateId } : {}),
      },
    });
  }
  return [...byId.values()].sort((a, b) => a.consumerId.localeCompare(b.consumerId));
}

