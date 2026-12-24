import { Global, Inject, Injectable, Module, Optional } from '@nestjs/common';
import type { OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import {
  THONNAS_CONTRACTS_EVENTS_CONSUMER,
  THONNAS_CONTRACTS_EVENTS_IMPL,
} from '@/common/thonnas/thonnas-contracts.tokens';
import { ThonnasConfigService } from '../../common/thonnas/config';
import { createSnsThonnasEvents } from './adapter.js';
import { createAwsSnsPublishClient, createAwsSqsReceiveClient } from './aws-clients.js';
import { readTmEventsSnsConfig } from './config.js';
import type { SnsPublishClient, SqsReceiveClient } from './config.js';
import { createSqsThonnasEventConsumer, type SqsThonnasEventConsumer } from './consumer.js';

export const TM_EVENTS_SNS_PUBLISH_CLIENT = Symbol('TM_EVENTS_SNS_PUBLISH_CLIENT');
export const TM_EVENTS_SNS_RECEIVE_CLIENT = Symbol('TM_EVENTS_SNS_RECEIVE_CLIENT');

// @intent Prefer mapped config; fall back to process.env so CDK QUEUE_SNS_* / TM_EVENTS_SNS_* bind
function readBoundEventsConfig(configService: ThonnasConfigService) {
  return readTmEventsSnsConfig({
    get: (key) => {
      if (configService.has(key)) {
        const value = configService.get<string>(key, '');
        if (typeof value === 'string' && value.trim()) return value;
      }
      const fromEnv = process.env[key];
      return fromEnv && fromEnv.trim() ? fromEnv : undefined;
    },
  });
}

// @intent Match the TM_EVENTS_SNS_CONSUMER_ID default declared in thonnas-config.json
const DEFAULT_NEST_CONSUMER_ID = 'tm-ecommerce-entitlements';

// @intent A deployed task gets no .env file, so the declared default must also hold in code
function bindNestConsumer(config: ReturnType<typeof readBoundEventsConfig>) {
  if (config.consumerId?.trim() || config.queueUrl?.trim()) return config;
  return { ...config, consumerId: DEFAULT_NEST_CONSUMER_ID };
}

function stubConsumer(): SqsThonnasEventConsumer {
  return {
    queueUrl: '',
    hasHandlers() {
      return false;
    },
    register() {},
    async pollOnce() {},
    async start() {},
    async stop() {},
  };
}

@Injectable()
class TmEventsSnsLifecycle implements OnApplicationBootstrap, OnApplicationShutdown {
  constructor(
    @Optional()
    @Inject(THONNAS_CONTRACTS_EVENTS_CONSUMER)
    private readonly consumer?: SqsThonnasEventConsumer,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    if (!this.consumer?.hasHandlers()) return;
    await this.consumer.start();
  }

  async onApplicationShutdown(): Promise<void> {
    await this.consumer?.stop();
  }
}

// @intent Bind ThonnasEvents + SQS consumer; start polling after handlers register; drain on shutdown
@Global()
@Module({
  providers: [
    {
      provide: TM_EVENTS_SNS_PUBLISH_CLIENT,
      useFactory: async (configService: ThonnasConfigService) => {
        const config = readBoundEventsConfig(configService);
        return createAwsSnsPublishClient(config);
      },
      inject: [ThonnasConfigService],
    },
    {
      provide: TM_EVENTS_SNS_RECEIVE_CLIENT,
      useFactory: async (configService: ThonnasConfigService) => {
        const config = bindNestConsumer(readBoundEventsConfig(configService));
        if (!config.consumerId && !config.queueUrl) return undefined;
        return createAwsSqsReceiveClient(config);
      },
      inject: [ThonnasConfigService],
    },
    {
      provide: THONNAS_CONTRACTS_EVENTS_IMPL,
      useFactory: (configService: ThonnasConfigService, client: SnsPublishClient | undefined) => {
        const config = readBoundEventsConfig(configService);
        if (!client) {
          return { publish: async () => undefined };
        }
        return createSnsThonnasEvents(client, config);
      },
      inject: [ThonnasConfigService, { token: TM_EVENTS_SNS_PUBLISH_CLIENT, optional: true }],
    },
    {
      provide: THONNAS_CONTRACTS_EVENTS_CONSUMER,
      useFactory: (configService: ThonnasConfigService, client: SqsReceiveClient | undefined) => {
        const config = bindNestConsumer(readBoundEventsConfig(configService));
        if (!client) return stubConsumer();
        try {
          return createSqsThonnasEventConsumer(client, config);
        } catch {
          return stubConsumer();
        }
      },
      inject: [ThonnasConfigService, { token: TM_EVENTS_SNS_RECEIVE_CLIENT, optional: true }],
    },
    TmEventsSnsLifecycle,
  ],
  exports: [THONNAS_CONTRACTS_EVENTS_IMPL, THONNAS_CONTRACTS_EVENTS_CONSUMER],
})
export class TmEventsSnsModule {}

