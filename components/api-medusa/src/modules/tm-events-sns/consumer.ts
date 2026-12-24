// @intent api-medusa compiles CommonJS (Node16); @thonnas/contracts is ESM, so
// a type-only import needs an explicit resolution-mode attribute (TS1541).
import type { DomainEventEnvelope, ThonnasEventConsumer } from '@thonnas/contracts' with { 'resolution-mode': 'import' };
import type { SqsMessage, SqsReceiveClient } from './config.js';
import {
  DEFAULT_DRAIN_TIMEOUT_MS,
  DEFAULT_HANDLER_TIMEOUT_MS,
  DEFAULT_LONG_POLL_SECONDS,
  DEFAULT_VISIBILITY_TIMEOUT_SECONDS,
  resolveLiveQueueUrl,
  type TmEventsSnsConfig,
} from './config.js';

type EnvelopeHandler = (envelope: DomainEventEnvelope) => Promise<void>;

export type SubscriberLogFields = {
  eventType?: string;
  consumerId?: string;
  correlationId?: string;
  messageId?: string;
  queueUrl?: string;
  reason: 'parse' | 'timeout' | 'handler' | 'poll' | 'drain';
  error?: unknown;
};

export type SubscriberLogger = {
  error(message: string, fields?: SubscriberLogFields): void;
  info?(message: string, fields?: SubscriberLogFields): void;
};

export type SqsThonnasEventConsumer = ThonnasEventConsumer & {
  pollOnce(): Promise<void>;
  start(): Promise<void>;
  stop(): Promise<void>;
  queueUrl: string;
  hasHandlers(): boolean;
};

export type CreateSqsConsumerOptions = {
  logger?: SubscriberLogger;
  handlerTimeoutMs?: number;
  drainTimeoutMs?: number;
  visibilityTimeoutSeconds?: number;
  longPollSeconds?: number;
};

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      resolve();
      return;
    }
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        resolve();
      },
      { once: true },
    );
    void reject;
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** @intent Unwrap SNS notification envelopes when raw delivery is off */
export function parseSqsEnvelope(body: string): DomainEventEnvelope {
  const parsed: unknown = JSON.parse(body);
  const inner =
    isRecord(parsed) && parsed.Type === 'Notification' && typeof parsed.Message === 'string'
      ? JSON.parse(parsed.Message)
      : parsed;
  if (!isRecord(inner) || typeof inner.eventType !== 'string' || !inner.eventType.trim()) {
    throw new Error('SQS body is not a DomainEventEnvelope');
  }
  return inner as unknown as DomainEventEnvelope;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function consoleLogger(): SubscriberLogger {
  return {
    error(message, fields) {
      const { error, ...rest } = fields ?? { reason: 'handler' as const };
      console.error(message, { ...rest, error: errorMessage(error) });
    },
  };
}

/** @intent Bind handlers by eventType; long-poll SQS with timeout, isolation, DLQ via non-delete, and drain */
export function createSqsThonnasEventConsumer(
  client: SqsReceiveClient,
  config: TmEventsSnsConfig,
  options: CreateSqsConsumerOptions = {},
): SqsThonnasEventConsumer {
  const handlers = new Map<string, EnvelopeHandler[]>();
  const queueUrl = () => resolveLiveQueueUrl(config);
  const logger = options.logger ?? consoleLogger();
  const handlerTimeoutMs = options.handlerTimeoutMs ?? config.handlerTimeoutMs ?? DEFAULT_HANDLER_TIMEOUT_MS;
  const drainTimeoutMs = options.drainTimeoutMs ?? config.drainTimeoutMs ?? DEFAULT_DRAIN_TIMEOUT_MS;
  const visibilityTimeoutSeconds =
    options.visibilityTimeoutSeconds ?? config.visibilityTimeoutSeconds ?? DEFAULT_VISIBILITY_TIMEOUT_SECONDS;
  const longPollSeconds = options.longPollSeconds ?? DEFAULT_LONG_POLL_SECONDS;
  const consumerId = config.consumerId?.trim() || undefined;
  const inFlight = new Set<Promise<void>>();
  let stopped = false;
  let loopPromise: Promise<void> | undefined;
  let abort: AbortController | undefined;

  async function dispatch(envelope: DomainEventEnvelope): Promise<void> {
    const list = handlers.get(envelope.eventType) ?? [];
    for (const handler of list) {
      await handler(envelope);
    }
  }

  async function handleMessage(message: SqsMessage): Promise<void> {
    let envelope: DomainEventEnvelope;
    try {
      envelope = parseSqsEnvelope(message.body);
    } catch (error) {
      logger.error('tm-events-sns: failed to parse SQS message', {
        reason: 'parse',
        consumerId,
        messageId: message.messageId,
        error,
      });
      return;
    }
    const dispatched = dispatch(envelope);
    const tracked = dispatched.finally(() => {
      inFlight.delete(tracked);
    });
    inFlight.add(tracked);
    void tracked.catch(() => undefined);
    try {
      const timedOut = await Promise.race([
        dispatched.then(() => false),
        sleep(handlerTimeoutMs).then(() => true),
      ]);
      if (timedOut) {
        logger.error('tm-events-sns: handler timed out; leaving message for retry/DLQ', {
          reason: 'timeout',
          consumerId,
          eventType: envelope.eventType,
          correlationId: envelope.correlationId,
          messageId: message.messageId,
        });
        return;
      }
      await client.delete({ QueueUrl: queueUrl(), ReceiptHandle: message.receiptHandle });
    } catch (error) {
      logger.error('tm-events-sns: handler failed; leaving message for retry/DLQ', {
        reason: 'handler',
        consumerId,
        eventType: envelope.eventType,
        correlationId: envelope.correlationId,
        messageId: message.messageId,
        error,
      });
    }
  }

  async function pollOnce(): Promise<void> {
    if (stopped) return;
    const messages = await client.receive({
      QueueUrl: queueUrl(),
      WaitTimeSeconds: longPollSeconds,
      VisibilityTimeout: visibilityTimeoutSeconds,
      MaxNumberOfMessages: 10,
      abortSignal: abort?.signal,
    });
    for (const message of messages) {
      if (stopped) break;
      const work = handleMessage(message);
      await work;
    }
  }

  async function drain(): Promise<void> {
    if (inFlight.size === 0) return;
    const pending = Promise.allSettled([...inFlight]);
    const timedOut = await Promise.race([pending.then(() => false), sleep(drainTimeoutMs).then(() => true)]);
    if (timedOut) {
      logger.error('tm-events-sns: drain timed out with in-flight handlers still running', {
        reason: 'drain',
        consumerId,
      });
    }
  }

  async function loop(): Promise<void> {
    while (!stopped) {
      try {
        await pollOnce();
      } catch (error) {
        if (stopped) return;
        logger.error('tm-events-sns: poll failed', { reason: 'poll', consumerId, queueUrl: queueUrl(), error });
        await sleep(1000, abort?.signal);
      }
    }
  }

  return {
    get queueUrl() {
      return queueUrl();
    },
    hasHandlers() {
      return handlers.size > 0;
    },
    register<T>(eventType: string, handler: (envelope: DomainEventEnvelope<T>) => Promise<void>): void {
      const list = handlers.get(eventType) ?? [];
      list.push(handler as EnvelopeHandler);
      handlers.set(eventType, list);
    },
    pollOnce,
    async start(): Promise<void> {
      if (stopped) return;
      if (loopPromise) return;
      abort = new AbortController();
      loopPromise = loop();
    },
    async stop(): Promise<void> {
      stopped = true;
      abort?.abort();
      if (loopPromise) {
        await loopPromise.catch(() => undefined);
        loopPromise = undefined;
      }
      await drain();
    },
  };
}

/** @intent Stop polling and drain in-flight handlers on SIGTERM/SIGINT */
export function bindTmEventsSnsProcessShutdown(consumer: SqsThonnasEventConsumer): void {
  const onSignal = () => {
    void consumer.stop().finally(() => {
      process.exitCode = process.exitCode ?? 0;
    });
  };
  process.once('SIGTERM', onSignal);
  process.once('SIGINT', onSignal);
}

