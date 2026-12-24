import { Injectable, OnDestroy } from '@angular/core';
import { Observable, Subscription } from 'rxjs';
import { MqttService } from './mqtt.service';
import { MqttEventRegistry } from './mqtt-event-registry';
import { MqttMessage, UserCountPayload, MqttConnectionState } from './models/mqtt.models';

/**
 * MQTT Event Service for processing and managing MQTT events
 * 
 * Features:
 * - Event processing and validation
 * - Event caching for offline scenarios
 * - Event logging and monitoring
 * - Type-safe event handling
 * - Event Registry pattern for easy extensibility
 * 
 * Usage:
 * ```typescript
 * constructor(private mqttEventService: MqttEventService) {
 *   this.mqttEventService.userCountEvents$.subscribe(event => {
 *     console.log('User count updated:', event.count);
 *   });
 * }
 * ```
 */
@Injectable({
  providedIn: 'root'
})
export class MqttEventService implements OnDestroy {
  private registry: MqttEventRegistry;
  private subscriptions: Subscription[] = [];
  
  // Event cache for offline scenarios
  private eventCache: Map<string, any> = new Map();
  private readonly CACHE_SIZE_LIMIT = 100;
  
  // Event logging
  private eventLog: Array<{ timestamp: string; topic: string; payload: any; processed: boolean; error?: string }> = [];
  private readonly LOG_SIZE_LIMIT = 1000;

  // Public event streams (registered via registry)
  public userCountEvents$: Observable<UserCountPayload | null>;

  constructor(private mqttService: MqttService) {
    // Initialize registry
    this.registry = new MqttEventRegistry(this.mqttService);
    
    // Register user count event
    this.userCountEvents$ = this.registry.register<UserCountPayload>({
      topic: 'users/count',
      validator: (payload: any) => this.validateUserCountEvent(payload),
      processor: (message: MqttMessage<any>) => this.processUserCountEvent(message),
      cacheKey: 'user-count',
    });

    // Subscribe to registry events for caching and logging
    this.setupEventHandlers();
    
    // Initialize subscriptions
    this.initializeEventSubscriptions();
  }

  /**
   * Setup event handlers for caching and logging
   */
  private setupEventHandlers(): void {
    // Subscribe to user count events for caching and logging
    this.subscriptions.push(
      this.userCountEvents$.subscribe(event => {
        if (event) {
          this.cacheEvent('user-count', event);
          this.logEvent('users/count', event, true);
          
          // Enhanced console log for MQTT message reception verification
          console.log('🔔 MQTT MESSAGE RECEIVED - User Count Update:', {
            topic: 'users/count',
            count: event.count,
            timestamp: event.timestamp,
            receivedAt: new Date().toISOString()
          });
        }
      })
    );
  }

  /**
   * Initialize MQTT event subscriptions
   * Wait for connection before subscribing to topics
   */
  private initializeEventSubscriptions(): void {
    // Registry will handle subscription on connection
    this.registry.subscribeAll();
  }

  /**
   * Process user count event (processor function for registry)
   */
  private processUserCountEvent(message: MqttMessage<any>): UserCountPayload {
    // Log raw MQTT message reception
    console.log('📨 Raw MQTT message received:', {
      topic: message.topic,
      payload: message.payload,
      messageTimestamp: message.timestamp,
      receivedAt: new Date().toISOString()
    });

    // Process the event - support both 'count' and 'user_count' field names
    const payload = message.payload as any;
    const rawCount = payload.count !== undefined ? payload.count : payload.user_count;
    // Convert string to number if needed
    const count = typeof rawCount === 'string' ? parseInt(rawCount, 10) : rawCount;
    
    return {
      count: count,
      timestamp: message.timestamp || new Date().toISOString()
    };
  }

  /**
   * Validate user count event payload
   * Supports both 'count' and 'user_count' field names
   */
  private validateUserCountEvent(payload: any): boolean {
    if (!payload || typeof payload !== 'object') {
      return false;
    }

    // Support both 'count' and 'user_count' field names
    const count = (payload.count !== undefined) ? payload.count : payload.user_count;
    
    // Allow both number and string (might be stringified)
    const numCount = typeof count === 'string' ? parseInt(count, 10) : count;
    
    if (typeof numCount !== 'number' || isNaN(numCount) || numCount < 0) {
      return false;
    }

    return true;
  }

  /**
   * Register a new event type
   * @param config Event handler configuration
   * @returns Observable stream for the registered event
   */
  public registerEvent<T>(config: {
    topic: string;
    validator: (payload: any) => boolean;
    processor: (message: MqttMessage<any>) => T;
    cacheKey?: string;
  }): Observable<T | null> {
    return this.registry.register<T>(config);
  }

  /**
   * Cache an event for offline scenarios
   */
  private cacheEvent(key: string, event: any): void {
    // Implement LRU cache
    if (this.eventCache.size >= this.CACHE_SIZE_LIMIT) {
      const firstKey = this.eventCache.keys().next().value;
      if (firstKey !== undefined) {
        this.eventCache.delete(firstKey);
      }
    }

    this.eventCache.set(key, {
      ...event,
      cachedAt: new Date().toISOString()
    });
  }

  /**
   * Get cached events
   */
  public getCachedEvents(): Map<string, any> {
    return new Map(this.eventCache);
  }

  /**
   * Clear event cache
   */
  public clearEventCache(): void {
    this.eventCache.clear();
  }

  /**
   * Log an event for monitoring
   */
  private logEvent(topic: string, payload: any, processed: boolean, error?: any): void {
    const logEntry = {
      timestamp: new Date().toISOString(),
      topic,
      payload,
      processed,
      error: error ? error.toString() : undefined
    };

    this.eventLog.push(logEntry);

    // Maintain log size limit
    if (this.eventLog.length > this.LOG_SIZE_LIMIT) {
      this.eventLog = this.eventLog.slice(-this.LOG_SIZE_LIMIT);
    }
  }

  /**
   * Get event log for monitoring
   */
  public getEventLog(): Array<{ timestamp: string; topic: string; payload: any; processed: boolean; error?: string }> {
    return [...this.eventLog];
  }

  /**
   * Clear event log
   */
  public clearEventLog(): void {
    this.eventLog = [];
  }

  /**
   * Get current user count
   */
  public getCurrentUserCount(): number | null {
    const currentEvent = this.registry.getCurrentValue<UserCountPayload>('users/count');
    return currentEvent ? currentEvent.count : null;
  }

  /**
   * Get last user count event
   */
  public getLastUserCountEvent(): UserCountPayload | null {
    return this.registry.getCurrentValue<UserCountPayload>('users/count');
  }

  /**
   * Check if service is processing events
   */
  public isProcessingEvents(): boolean {
    return this.subscriptions.length > 0;
  }

  /**
   * Get processing statistics
   */
  public getProcessingStats(): { total: number; processed: number; failed: number } {
    const total = this.eventLog.length;
    const processed = this.eventLog.filter(entry => entry.processed).length;
    const failed = total - processed;

    return { total, processed, failed };
  }

  /**
   * Cleanup on service destruction
   */
  ngOnDestroy(): void {
    this.subscriptions.forEach(sub => sub.unsubscribe());
    this.registry.unsubscribeAll();
  }
}



