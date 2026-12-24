import { Module, Global } from '@nestjs/common';
import { MqttMetricsBridgeService } from './mqtt-metrics-bridge.service';
import { MqttService } from './mqtt.service';

/**
 * TM MQTT Module for real-time pub/sub messaging
 *
 * Provides MQTT client for publishing messages to Mosquitto broker.
 * `MqttMetricsBridgeService` forwards MQTT telemetry through `THONNAS_CONTRACTS_METRICS_IMPL`
 * (noop or vendor wiring such as SigNoz) without importing observe.metrics backends.
 */
// @intent Register MQTT client plus contract-only metrics bridge in tm-mqtt
@Global()
@Module({
  providers: [MqttService, MqttMetricsBridgeService],
  exports: [MqttService],
})
export class TmMqttModule {}


