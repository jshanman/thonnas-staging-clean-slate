export type TmEventsSnsConfig = {
  region: string;
  topicArn: string;
  queueUrl?: string;
  consumerId?: string;
  endpoint?: string;
  envName?: string;
  queueUrlMap?: Record<string, string>;
  handlerTimeoutMs?: number;
  drainTimeoutMs?: number;
  visibilityTimeoutSeconds?: number;
};

export type SnsMessageAttribute = {
  DataType: 'String';
  StringValue: string;
};

export type SnsPublishClient = {
  publish(input: {
    TopicArn: string;
    Message: string;
    MessageAttributes: Record<string, SnsMessageAttribute>;
  }): Promise<void>;
};

export type SqsMessage = {
  body: string;
  receiptHandle: string;
  messageId?: string;
};

export type SqsReceiveInput = {
  QueueUrl: string;
  WaitTimeSeconds: number;
  VisibilityTimeout?: number;
  MaxNumberOfMessages?: number;
  abortSignal?: AbortSignal;
};

export type SqsReceiveClient = {
  receive(input: SqsReceiveInput): Promise<SqsMessage[]>;
  delete(input: { QueueUrl: string; ReceiptHandle: string }): Promise<void>;
};

export const DEFAULT_HANDLER_TIMEOUT_MS = 20_000;
export const DEFAULT_DRAIN_TIMEOUT_MS = 25_000;
export const DEFAULT_VISIBILITY_TIMEOUT_SECONDS = 60;
export const DEFAULT_LONG_POLL_SECONDS = 20;

function parseQueueUrlMap(raw: unknown): Record<string, string> | undefined {
  if (!raw) return undefined;
  if (typeof raw === 'object' && !Array.isArray(raw)) {
    const out: Record<string, string> = {};
    for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
      if (typeof value === 'string' && value.trim()) out[key] = value.trim();
    }
    return Object.keys(out).length > 0 ? out : undefined;
  }
  if (typeof raw === 'string' && raw.trim() && raw.trim() !== '{}') {
    try {
      return parseQueueUrlMap(JSON.parse(raw));
    } catch {
      return undefined;
    }
  }
  return undefined;
}

const ENV_CODES: Record<string, string> = {
  development: 'dv',
  local: 'dv',
  dev: 'dv',
  staging: 'st',
  production: 'pd',
  prod: 'pd',
  beta: 'bt',
};

function envCode(env: string): string {
  const key = env.trim().toLowerCase();
  if (ENV_CODES[key]) return ENV_CODES[key];
  const compact = key.replace(/[^a-z0-9]/g, '');
  if (compact.length >= 2) return compact.slice(0, 2);
  if (compact.length === 1) return compact;
  return 'xx';
}

function sanitizeBusProjectName(projectName?: string): string {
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

// @intent Same formula as queue-sns renderQueueName / renderTopicName
function renderBusName(env: string, suffix: string, projectName?: string): string {
  const code = envCode(env);
  const project = sanitizeBusProjectName(projectName);
  const prefix = project ? `${project}-${code}` : code;
  return `${prefix}-thonnas-${suffix}`;
}

/** @intent Resolve queue URL from explicit URL, map, LocalStack endpoint, or queue-sns name formula */
export function resolveQueueUrl(config: TmEventsSnsConfig): string {
  if (config.queueUrl && config.queueUrl.trim()) return config.queueUrl.trim();
  const consumerId = (config.consumerId ?? '').trim();
  const mapped = consumerId && config.queueUrlMap?.[consumerId];
  if (mapped) return mapped;
  const env = (config.envName ?? 'development').trim();
  if (!consumerId) {
    throw new Error('TM_EVENTS_SNS_QUEUE_URL or TM_EVENTS_SNS_CONSUMER_ID is required');
  }
  const queueName = renderBusName(env, consumerId, process.env.THONNAS_PROJECT_NAME);
  const endpoint = config.endpoint?.trim();
  if (endpoint) {
    return `${endpoint.replace(/\/$/, '')}/000000000000/${queueName}`;
  }
  // @intent No LocalStack endpoint and no queueUrlMap entry for this consumer -- derive a real
  // SQS URL from the deployed topic ARN's account id rather than returning a bare queue name,
  // which the AWS SDK rejects downstream with an opaque ERR_INVALID_URL far from this call site.
  const account = config.topicArn?.split(':')[4];
  if (account) {
    return `https://sqs.${config.region}.amazonaws.com/${account}/${queueName}`;
  }
  throw new Error(
    `Cannot resolve SQS queue URL for consumerId "${consumerId}": no TM_EVENTS_SNS_QUEUE_URL, ` +
      'no entry in QUEUE_SNS_QUEUE_URL_MAP, no LocalStack endpoint, and no account id derivable ' +
      'from the topic ARN.',
  );
}

export type ConfigValueReader = {
  get(key: string): string | undefined;
};

const LOCALSTACK_ACCOUNT_ID = '000000000000';

function toPositiveInt(raw: unknown, fallback: number): number {
  const n = typeof raw === 'number' ? raw : Number(raw);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function nonEmpty(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed : undefined;
}

/** @intent LocalStack endpoint is development-only; a real AWS topic ARN is the deployed-bus signal */
export function resolveBrokerEndpoint(topicArn: string, endpoint?: string): string | undefined {
  const account = topicArn.split(':')[4];
  if (account && account !== LOCALSTACK_ACCOUNT_ID) return undefined;
  return endpoint;
}

/** @intent Same topic name as queue-sns / EventsBus: {project}-{envCode}-thonnas-events */
export function resolveTopicArn(input: {
  topicArn?: string;
  region?: string;
  endpoint?: string;
  envName?: string;
  accountId?: string;
}): string {
  const explicit = nonEmpty(input.topicArn);
  if (explicit) return explicit;
  const region = nonEmpty(input.region) || 'us-east-1';
  const env = nonEmpty(input.envName) || 'development';
  const endpoint = nonEmpty(input.endpoint);
  const accountId = nonEmpty(input.accountId) || (endpoint ? LOCALSTACK_ACCOUNT_ID : undefined);
  if (!accountId) return '';
  return `arn:aws:sns:${region}:${accountId}:${renderBusName(env, 'events', process.env.THONNAS_PROJECT_NAME)}`;
}

// @intent beta runs against LocalStack (not real SNS/SQS) same as local dev. infra-cdk still
// exports the real deployed topic ARN / queue URL map into .env.thonnas (queue-sns provisions
// real infra regardless of app-level env); ignore those explicit values on beta so the derived
// LocalStack ARN below (accountId=000000000000) wins instead.
function isLocalEnv(env: string | undefined): boolean {
  const lower = (env ?? '').trim().toLowerCase();
  return lower === 'development' || lower === 'local' || lower === 'beta' || lower === '';
}

// @intent queue-sns's exported QUEUE_SNS_QUEUE_URL_MAP already points at the LocalStack host
// (infra-cdk resolves the endpoint correctly) but keeps the real AWS account id in the URL path
// (e.g. http://infra-localstack:4566/<real-account>/<queue-name>). Swap in the LocalStack account
// id so the path matches what queue-sns actually provisioned, without needing envName/projectName
// to re-derive the queue name from scratch.
function rewriteQueueUrlMapForLocalStack(
  map: Record<string, string> | undefined,
): Record<string, string> | undefined {
  if (!map) return undefined;
  const out: Record<string, string> = {};
  for (const [consumerId, url] of Object.entries(map)) {
    out[consumerId] = url.replace(/^(https?:\/\/[^/]+)\/\d{12}\//, `$1/${LOCALSTACK_ACCOUNT_ID}/`);
  }
  return out;
}

// @intent Same rationale as rewriteQueueUrlMapForLocalStack: the exported topic ARN's name/region
// are already correct (real infra-cdk deploy), only the account id needs swapping for LocalStack.
function rewriteTopicArnForLocalStack(arn: string | undefined): string | undefined {
  if (!arn) return undefined;
  return arn.replace(/^(arn:aws:sns:[^:]+):\d{12}:/, `$1:${LOCALSTACK_ACCOUNT_ID}:`);
}

/** @intent Read TM_EVENTS_SNS_* from ConfigService; treat blank as missing; derive local ARN */
export function readTmEventsSnsConfig(config: ConfigValueReader): TmEventsSnsConfig {
  const region =
    nonEmpty(config.get('TM_EVENTS_SNS_REGION')) ||
    nonEmpty(config.get('QUEUE_SNS_REGION')) ||
    'us-east-1';
  const endpoint =
    nonEmpty(config.get('TM_EVENTS_SNS_ENDPOINT')) ||
    nonEmpty(config.get('INFRA_LOCALSTACK_ENDPOINT'));
  // @intent THONNAS_ENV is a compose-time variable (selects .env.<env>), not necessarily forwarded
  // into the container itself; NODE_ENV is always set to the same value via docker-compose and is
  // a reliable fallback.
  const envName = nonEmpty(config.get('THONNAS_ENV')) || nonEmpty(config.get('NODE_ENV'));
  const local = isLocalEnv(envName);
  const explicitTopicArn =
    nonEmpty(config.get('TM_EVENTS_SNS_TOPIC_ARN')) || nonEmpty(config.get('QUEUE_SNS_TOPIC_ARN'));
  const topicArn = resolveTopicArn({
    topicArn: local ? rewriteTopicArnForLocalStack(explicitTopicArn) : explicitTopicArn,
    region,
    endpoint,
    envName,
  });
  return {
    region,
    topicArn,
    queueUrl: config.get('TM_EVENTS_SNS_QUEUE_URL') as string | undefined,
    consumerId: config.get('TM_EVENTS_SNS_CONSUMER_ID') as string | undefined,
    endpoint: resolveBrokerEndpoint(topicArn, endpoint),
    envName,
    queueUrlMap: local
      ? rewriteQueueUrlMapForLocalStack(
          parseQueueUrlMap(config.get('QUEUE_SNS_QUEUE_URL_MAP') ?? config.get('TM_EVENTS_SNS_QUEUE_URL_MAP')),
        )
      : parseQueueUrlMap(config.get('QUEUE_SNS_QUEUE_URL_MAP') ?? config.get('TM_EVENTS_SNS_QUEUE_URL_MAP')),
    handlerTimeoutMs: toPositiveInt(config.get('TM_EVENTS_SNS_HANDLER_TIMEOUT_MS'), DEFAULT_HANDLER_TIMEOUT_MS),
    drainTimeoutMs: toPositiveInt(config.get('TM_EVENTS_SNS_DRAIN_TIMEOUT_MS'), DEFAULT_DRAIN_TIMEOUT_MS),
    visibilityTimeoutSeconds: toPositiveInt(
      config.get('TM_EVENTS_SNS_VISIBILITY_TIMEOUT_SECONDS'),
      DEFAULT_VISIBILITY_TIMEOUT_SECONDS,
    ),
  };
}

/** @intent Re-read env each poll so a late LocalStack provision / QUEUE_SNS_* map can unstick. */
export function resolveLiveQueueUrl(
  config: TmEventsSnsConfig,
  readEnv: ConfigValueReader = { get: (key) => process.env[key] },
): string {
  const fromEnv = readTmEventsSnsConfig(readEnv);
  const envCanDerive = Boolean(nonEmpty(fromEnv.queueUrl) || fromEnv.queueUrlMap || fromEnv.endpoint);
  return resolveQueueUrl({
    region: fromEnv.region || config.region,
    topicArn: fromEnv.topicArn || config.topicArn,
    consumerId: nonEmpty(fromEnv.consumerId) || nonEmpty(config.consumerId),
    endpoint: fromEnv.endpoint || config.endpoint,
    envName: fromEnv.envName || config.envName,
    queueUrl: nonEmpty(fromEnv.queueUrl) || (envCanDerive ? undefined : nonEmpty(config.queueUrl)),
    queueUrlMap: fromEnv.queueUrlMap ?? config.queueUrlMap,
  });
}


