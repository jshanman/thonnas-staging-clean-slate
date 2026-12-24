import { randomBytes } from 'crypto';
import { hostname } from 'os';
import { Injectable, OnModuleInit, OnModuleDestroy, Logger } from '@nestjs/common';
import { ThonnasConfigService } from '../../common/thonnas/config';
import * as mqtt from 'mqtt';

type TmMqttModuleConfig = {
  broker: {
    host: string;
    port: number;
  };
  reconnectPeriod: number;
  connectTimeout: number;
  clientIdPrefix: string;
};

/**
 * Generic MQTT Service for publishing and subscribing to Mosquitto broker
 * 
 * Features:
 * - Auto-connect on module init
 * - Auto-reconnect on disconnect
 * - Topic-based publishing
 * - Dynamic subscription to any MQTT topics
 * - Error handling and logging
 * 
 * Usage:
 * ```typescript
 * constructor(private mqttService: MqttService) {}
 * 
 * // Publish a message
 * await this.mqttService.publish('users/count', { count: 42 });
 * 
 * // Subscribe to a topic
 * await this.mqttService.subscribe('users/count', (topic, payload) => {
 *   console.log(`Received from ${topic}:`, payload);
 * });
 * ```
 */
@Injectable()
export class MqttService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(MqttService.name);
  private client: mqtt.MqttClient | null = null;
  private isConnected = false;
  private messageHandlers: Map<string, (topic: string, payload: any) => void> = new Map();

  constructor(private configService: ThonnasConfigService) {}

  /**
   * Initialize MQTT connection on module startup
   */
  async onModuleInit(): Promise<void> {
    await this.connect();
  }

  /**
   * Disconnect MQTT on module shutdown
   */
  async onModuleDestroy(): Promise<void> {
    await this.disconnect();
  }

  /**
   * Connect to MQTT broker
   */
  private async connect(): Promise<void> {
    // @intent Read tm-mqtt module configuration via ThonnasConfigService
    const { broker, connectTimeout, reconnectPeriod, clientIdPrefix } =
      this.configService.get<TmMqttModuleConfig>('tm-mqtt');

    // Construct broker URL from host and port (derived from infra via queue-mqtt)
    const brokerUrl = `mqtt://${broker.host}:${broker.port}`;
    this.logger.log(`Connecting to MQTT broker: ${brokerUrl}`);

    // @intent Give every instance its own client id: a broker closes the older session of a duplicate id
    // The PID alone is 1 in every container, so two replicas kept disconnecting each other
    const identityId = `${hostname()}-${process.pid}-${randomBytes(3).toString('hex')}`;
    const clientId = `${clientIdPrefix}-${identityId}`;

    // @intent Use the broker credentials infra wires into backend services; anonymous when none are set
    const username = (process.env.THONNAS_MQTT_USERNAME ?? '').trim();
    const password = (process.env.THONNAS_MQTT_PASSWORD ?? '').trim();
    const credentials = username ? { username, password } : {};

    // @intent Remove unused reject parameter while keeping promise-based connect semantics
    return new Promise<void>((resolve) => {
      this.client = mqtt.connect(brokerUrl, {
        clientId: clientId,
        clean: true,
        connectTimeout,
        reconnectPeriod,
        ...credentials,
      });

      this.client.on('connect', () => {
        this.logger.log('Connected to MQTT broker');
        this.isConnected = true;
        resolve();
      });

      this.client.on('error', (error) => {
        this.logger.error('MQTT connection error:', error);
        this.isConnected = false;
        
        // Resolve anyway - reconnection will happen automatically
        resolve();
      });

      this.client.on('reconnect', () => {
        this.logger.log('Reconnecting to MQTT broker...');
      });

      this.client.on('close', () => {
        this.logger.warn('MQTT connection closed');
        this.isConnected = false;
      });

      this.client.on('offline', () => {
        this.logger.warn('MQTT client offline');
        this.isConnected = false;
      });

      // Handle incoming messages
      this.client.on('message', (topic, message) => {
        this.handleMessage(topic, message);
      });

      // Timeout after 5 seconds
      setTimeout(() => {
        if (!this.isConnected) {
          this.logger.warn('MQTT connection timeout - will retry in background');
          resolve();
        }
      }, 5000);
    });
  }

  /**
   * Handle incoming MQTT messages and route to registered handlers
   */
  private handleMessage(topic: string, message: Buffer): void {
    // @intent Skip broker-internal topics ($SYS/...): their payloads are plain text, not application JSON
    if (topic.startsWith('$')) {
      return;
    }
    try {
      const payload = JSON.parse(message.toString());
      
      // Find matching handler for this topic
      for (const [pattern, handler] of this.messageHandlers.entries()) {
        if (this.topicMatches(pattern, topic)) {
          handler(topic, payload);
        }
      }
    } catch (error) {
      this.logger.error(`Failed to parse message from ${topic}:`, error);
    }
  }

  /**
   * Disconnect from MQTT broker
   */
  private async disconnect(): Promise<void> {
    if (!this.client) {
      return;
    }

    return new Promise((resolve) => {
      this.logger.log('Disconnecting from MQTT broker');
      
      this.client!.end(false, {}, () => {
        this.logger.log('Disconnected from MQTT broker');
        this.client = null;
        this.isConnected = false;
        resolve();
      });

      // Force resolve after 2 seconds
      setTimeout(resolve, 2000);
    });
  }

  /**
   * Publish a message to a topic
   * 
   * @param topic - MQTT topic
   * @param payload - Message payload (will be JSON stringified)
   * @param options - MQTT publish options
   */
  async publish<T = any>(
    topic: string, 
    payload: T, 
    options?: mqtt.IClientPublishOptions
  ): Promise<void> {
    if (!this.client) {
      this.logger.error('Cannot publish: MQTT client not initialized');
      return;
    }

    if (!this.isConnected) {
      this.logger.warn(`Cannot publish to ${topic}: MQTT client not connected`);
      return;
    }

    return new Promise((resolve, reject) => {
      const message = JSON.stringify(payload);
      
      this.client!.publish(topic, message, options || { qos: 0 }, (error) => {
        if (error) {
          this.logger.error(`Failed to publish to ${topic}:`, error);
          reject(error);
        } else {
          this.logger.debug(`Published to ${topic}: ${message}`);
          resolve();
        }
      });
    });
  }

  /**
   * Subscribe to a topic dynamically
   * 
   * @param topic - MQTT topic or pattern (supports wildcards like 'users/#')
   * @param callback - Function called when message received
   */
  async subscribe(
    topic: string, 
    callback: (topic: string, payload: any) => void
  ): Promise<void> {
    if (!this.client) {
      this.logger.error('Cannot subscribe: MQTT client not initialized');
      return;
    }

    // Store handler
    this.messageHandlers.set(topic, callback);

    return new Promise((resolve, reject) => {
      this.client!.subscribe(topic, (error) => {
        if (error) {
          this.logger.error(`Failed to subscribe to ${topic}:`, error);
          reject(error);
        } else {
          this.logger.log(`Subscribed to ${topic}`);
          resolve();
        }
      });
    });
  }

  /**
   * Check if topic matches pattern (supports wildcards)
   */
  private topicMatches(pattern: string, topic: string): boolean {
    // Simple wildcard matching
    // users/# matches users/count, users/status, etc.
    // users/+ matches users/count but not users/count/details
    
    const patternParts = pattern.split('/');
    const topicParts = topic.split('/');

    for (let i = 0; i < patternParts.length; i++) {
      if (patternParts[i] === '#') {
        return true; // Multi-level wildcard
      }
      if (patternParts[i] === '+') {
        continue; // Single-level wildcard
      }
      if (patternParts[i] !== topicParts[i]) {
        return false;
      }
    }

    return patternParts.length === topicParts.length;
  }

  /**
   * Get connection status
   */
  isClientConnected(): boolean {
    return this.isConnected;
  }
}





