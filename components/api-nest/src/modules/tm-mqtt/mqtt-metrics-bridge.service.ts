import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import type { ThonnasAttributes, ThonnasMetrics } from '@thonnas/contracts';
import { THONNAS_CONTRACTS_METRICS_IMPL } from '@/common/thonnas/thonnas-contracts.tokens';
import { MqttService } from './mqtt.service';

/**
 * Subscribes to MQTT broadcasts and forwards them through the portable {@link ThonnasMetrics} contract.
 * Vendor backends (e.g. SigNoz) bind `THONNAS_CONTRACTS_METRICS_IMPL` at the component layer.
 */
// @intent Bridge MQTT telemetry into ThonnasMetrics without importing observe.metrics backends
@Injectable()
export class MqttMetricsBridgeService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(MqttMetricsBridgeService.name);
  private readonly mqttWildcardPattern = '#';

  constructor(
    private readonly mqttService: MqttService,
    @Inject(THONNAS_CONTRACTS_METRICS_IMPL)
    private readonly metrics: ThonnasMetrics,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.subscribeToAllTopics();
  }

  onModuleDestroy(): void {
    this.logger.log('MQTT metrics bridge destroyed');
  }

  private async subscribeToAllTopics(): Promise<void> {
    try {
      await this.mqttService.subscribe(this.mqttWildcardPattern, (topic, payload) => {
        this.handleMqttMessage(topic, payload);
      });

      this.logger.log(`Subscribed to all MQTT topics (${this.mqttWildcardPattern})`);
    } catch (error) {
      this.logger.error('Failed to subscribe to MQTT topics:', error);
    }
  }

  private handleMqttMessage(topic: string, payload: unknown): void {
    try {
      const metricName = topic.replace(/\//g, '.');

      if (typeof payload === 'object' && payload !== null) {
        const record = payload as Record<string, unknown>;
        const value = Number(record['count'] ?? record['value'] ?? record['duration'] ?? 1);
        this.metrics.recordCounter(`${metricName}.gauge`, value, {
          topic,
          ...this.extractThonnasAttributes(record),
        });
      } else if (typeof payload === 'number') {
        this.metrics.recordCounter(`${metricName}.gauge`, payload, { topic });
      } else {
        this.metrics.recordCounter(`${metricName}.message`, 1, { topic });
      }

      this.logger.debug(`Published metric from topic ${topic}`);
    } catch (error) {
      this.logger.error(`Failed to publish metric from topic ${topic}:`, error);
    }
  }

  private extractThonnasAttributes(payload: Record<string, unknown>): ThonnasAttributes {
    const attrs: ThonnasAttributes = {};
    const valueFields = new Set(['count', 'value', 'duration', 'timestamp', 'data']);

    for (const [key, value] of Object.entries(payload)) {
      if (valueFields.has(key)) {
        continue;
      }
      if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
        attrs[key] = value;
      }
    }

    return attrs;
  }
}

