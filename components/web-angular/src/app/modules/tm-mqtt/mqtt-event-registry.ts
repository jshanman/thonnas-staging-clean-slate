import { Observable, BehaviorSubject } from 'rxjs';
import { MqttService } from './mqtt.service';
import { MqttMessage, MqttConnectionState } from './models/mqtt.models';

/**
 * Event handler configuration for registering event types
 */
export interface EventHandlerConfig<T> {
  topic: string;
  validator: (payload: any) => boolean;
  processor: (message: MqttMessage<any>) => T;
  cacheKey?: string; // Optional cache key for this event type
}

/**
 * Internal event handler structure
 */
interface EventHandler<T> {
  topic: string;
  validator: (payload: any) => boolean;
  processor: (message: MqttMessage<any>) => T;
  subject: BehaviorSubject<T | null>;
  cacheKey?: string;
}

/**
 * MQTT Event Registry for centralized event management
 * 
 * Allows declarative registration of event types with automatic subscription,
 * validation, processing, and stream management.
 * 
 * Usage:
 * ```typescript
 * const registry = new MqttEventRegistry(mqttService);
 * 
 * registry.register<UserCountPayload>({
 *   topic: 'users/count',
 *   validator: (p) => typeof p.count === 'number',
 *   processor: (msg) => ({ count: msg.payload.count, timestamp: msg.timestamp }),
 *   cacheKey: 'user-count'
 * });
 * 
 * const events$ = registry.getStream<UserCountPayload>('users/count');
 * ```
 */
export class MqttEventRegistry {
  private handlers = new Map<string, EventHandler<any>>();
  private subscriptions: Array<{ unsubscribe: () => void }> = [];
  private subscribedTopics = new Set<string>();
  private isWatchingConnection = false;

  constructor(private mqttService: MqttService) {}

  /**
   * Register an event type with validation and processing
   * @param config Event handler configuration
   * @returns Observable stream for this event type
   */
  register<T>(config: EventHandlerConfig<T>): Observable<T | null> {
    // Create subject for this event type
    const subject = new BehaviorSubject<T | null>(null);
    
    const handler: EventHandler<T> = {
      topic: config.topic,
      validator: config.validator,
      processor: config.processor,
      subject,
      cacheKey: config.cacheKey || config.topic,
    };

    // Store handler
    this.handlers.set(config.topic, handler);

    // @intent Let late-registered handlers attach while MQTT is connected.
    if (this.mqttService.isConnected()) {
      this.subscribeToTopic(config.topic);
    }

    // Return observable stream
    return subject.asObservable();
  }

  /**
   * Get the observable stream for a registered topic
   * @param topic MQTT topic
   * @returns Observable stream or undefined if not registered
   */
  getStream<T>(topic: string): Observable<T | null> | undefined {
    const handler = this.handlers.get(topic);
    return handler ? handler.subject.asObservable() : undefined;
  }

  /**
   * Get current value for a registered topic
   * @param topic MQTT topic
   * @returns Current value or null
   */
  getCurrentValue<T>(topic: string): T | null {
    const handler = this.handlers.get(topic);
    return handler ? handler.subject.value : null;
  }

  /**
   * Subscribe to all registered topics
   * Should be called when MQTT connection is established
   */
  subscribeAll(): void {
    if (this.isWatchingConnection) {
      return;
    }

    // @intent Subscribe registered handlers every time MQTT reports connected.
    const connectionSubscription = this.mqttService.connectionState$.subscribe(state => {
      if (state === MqttConnectionState.CONNECTED) {
        this.handlers.forEach((_, topic) => {
          this.subscribeToTopic(topic);
        });
      }
    });
    this.subscriptions.push(connectionSubscription);
    this.isWatchingConnection = true;

    // If already connected, subscribe immediately
    if (this.mqttService.isConnected()) {
      this.handlers.forEach((_, topic) => {
        this.subscribeToTopic(topic);
      });
    }
  }

  /**
   * Subscribe to a specific topic
   */
  private subscribeToTopic(topic: string): void {
    const handler = this.handlers.get(topic);
    if (!handler) {
      return;
    }

    if (this.subscribedTopics.has(topic)) {
      return;
    }

    const subscription = this.mqttService.subscribe(topic).subscribe(
      (message: MqttMessage<any>) => {
        try {
          // Validate payload
          if (!handler.validator(message.payload)) {
            console.warn(`[MQTT Event Registry] Invalid payload for topic ${topic}:`, message.payload);
            return;
          }

          // Process message
          const processed = handler.processor(message);
          
          // Emit to subject
          handler.subject.next(processed);
        } catch (error) {
          console.error(`[MQTT Event Registry] Error processing message for topic ${topic}:`, error);
        }
      },
      (error) => {
        console.error(`[MQTT Event Registry] Subscription error for topic ${topic}:`, error);
      }
    );

    this.subscriptions.push(subscription);
    this.subscribedTopics.add(topic);
  }

  /**
   * Unsubscribe from all topics
   */
  unsubscribeAll(): void {
    this.subscriptions.forEach(sub => sub.unsubscribe());
    this.subscriptions = [];
    this.subscribedTopics.clear();
    this.isWatchingConnection = false;
  }

  /**
   * Get all registered topics
   */
  getRegisteredTopics(): string[] {
    return Array.from(this.handlers.keys());
  }

  /**
   * Check if a topic is registered
   */
  isRegistered(topic: string): boolean {
    return this.handlers.has(topic);
  }
}



