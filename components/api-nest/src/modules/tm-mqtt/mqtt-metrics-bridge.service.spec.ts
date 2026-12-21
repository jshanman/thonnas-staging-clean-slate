import { Test, TestingModule } from '@nestjs/testing';
import type { ThonnasMetrics } from '@thonnas/contracts';
import { THONNAS_CONTRACTS_METRICS_IMPL } from '@/common/thonnas/thonnas-contracts.tokens';
import { MqttMetricsBridgeService } from './mqtt-metrics-bridge.service';
import { MqttService } from './mqtt.service';

describe('MqttMetricsBridgeService', () => {
  let bridge: MqttMetricsBridgeService;
  let metrics: jest.Mocked<ThonnasMetrics>;
  let mqttSubscribe: jest.Mock;

  beforeEach(async () => {
    metrics = {
      recordCounter: jest.fn(),
      addEvent: jest.fn(),
    };
    mqttSubscribe = jest.fn().mockResolvedValue(undefined);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        MqttMetricsBridgeService,
        {
          provide: MqttService,
          useValue: { subscribe: mqttSubscribe },
        },
        {
          provide: THONNAS_CONTRACTS_METRICS_IMPL,
          useValue: metrics,
        },
      ],
    }).compile();

    bridge = module.get(MqttMetricsBridgeService);
  });

  it('subscribes to wildcard topic on init', async () => {
    await bridge.onModuleInit();

    expect(mqttSubscribe).toHaveBeenCalledWith('#', expect.any(Function));
  });

  it('records counter from object payload via injected metrics contract', async () => {
    await bridge.onModuleInit();
    const handler = mqttSubscribe.mock.calls[0][1] as (topic: string, payload: unknown) => void;

    handler('users/count', { count: 5, region: 'us' });

    expect(metrics.recordCounter).toHaveBeenCalledWith('users.count.gauge', 5, {
      topic: 'users/count',
      region: 'us',
    });
  });

  it('records message counter for non-object payloads', async () => {
    await bridge.onModuleInit();
    const handler = mqttSubscribe.mock.calls[0][1] as (topic: string, payload: unknown) => void;

    handler('events/ping', 'ok');

    expect(metrics.recordCounter).toHaveBeenCalledWith('events.ping.message', 1, {
      topic: 'events/ping',
    });
  });
});

